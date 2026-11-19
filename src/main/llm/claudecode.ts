// Engine backed by the locally installed Claude Code (through the Claude Agent
// SDK). It uses whatever account Claude Code is logged in with, so during
// personal testing it runs on the user's Claude subscription instead of
// API credits.
//
// Isolation: built-in tools are disabled, CLAUDE.md / user settings are not
// loaded, and the only tools are MyTutor's own (served in-process over MCP).

import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { emptyUsage, type Usage } from '@shared/types'
import { getSettings } from '../settings'
import { activityLabel } from './api'
import { priceUsage, type Engine, type StructuredRequest } from './engine'

type SDK = typeof import('@anthropic-ai/claude-agent-sdk')
let sdkPromise: Promise<SDK> | null = null
const sdk = () => (sdkPromise ??= import('@anthropic-ai/claude-agent-sdk'))

const SERVER = 'tutor'

function workDir() {
  // Claude Code stores resumable sessions per working directory, so this
  // must stay the same between turns.
  const dir = path.join(app.getPath('userData'), 'claude-code-workdir')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function childEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v != null) env[k] = v
  // Never let an exported API key silently switch billing away from the subscription.
  delete env.ANTHROPIC_API_KEY
  delete env.ANTHROPIC_AUTH_TOKEN
  env.CLAUDE_CODE_DISABLE_CLAUDE_MDS = '1'
  env.CLAUDE_AGENT_SDK_CLIENT_APP = 'mytutor/0.1'
  // The GUI app's PATH is minimal; make sure common install locations are present.
  env.PATH = [env.PATH, `${process.env.HOME}/.local/bin`, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(':')
  return env
}

function claudePath(): string | undefined {
  const candidates = [`${process.env.HOME}/.local/bin/claude`, '/opt/homebrew/bin/claude', '/usr/local/bin/claude']
  return candidates.find((p) => fs.existsSync(p))
}

function usageFrom(model: string, u: any): Usage {
  if (!u) return emptyUsage()
  return priceUsage(model, {
    inputTokens: u.input_tokens ?? 0,
    outputTokens: u.output_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0
  })
}

function priceKey(alias: string) {
  if (alias.startsWith('claude-')) return alias
  if (alias.includes('haiku')) return 'claude-haiku-5-5'
  if (alias.includes('sonnet')) return 'claude-sonnet-5-5'
  return 'claude-opus-5-5'
}

function baseOptions(signal?: AbortSignal) {
  const abortController = new AbortController()
  signal?.addEventListener('abort', () => abortController.abort(), { once: true })
  return {
    cwd: workDir(),
    env: childEnv(),
    pathToClaudeCodeExecutable: claudePath(),
    settingSources: [] as [],
    tools: [] as string[],
    // Only MyTutor's own tools: no project/user MCP servers, no claude.ai connectors.
    strictMcpConfig: true,
    settings: { disableClaudeAiConnectors: true },
    abortController
  }
}

export interface ClaudeCodeStatus {
  installed: boolean
  path?: string
  version?: string
  loggedIn: boolean
  /** e.g. "pro", "max" for a Claude subscription. */
  plan?: string
  /** "claude.ai" (subscription) or "console" (API billing). */
  authMethod?: string
}

export async function claudeCodeStatus(): Promise<ClaudeCodeStatus> {
  const p = claudePath()
  if (!p) return { installed: false, loggedIn: false }
  const { execFile } = await import('node:child_process')
  const run = (args: string[]) =>
    new Promise<string>((resolve) =>
      execFile(p, args, { timeout: 10_000, env: childEnv() }, (_err, stdout) => resolve(String(stdout ?? '')))
    )
  const [version, auth] = await Promise.all([run(['--version']), run(['auth', 'status'])])
  let info: { loggedIn?: boolean; subscriptionType?: string; authMethod?: string } = {}
  try {
    info = JSON.parse(auth.slice(auth.indexOf('{')))
  } catch {
    /* older CLI without JSON status */
  }
  return {
    installed: true,
    path: p,
    version: version.trim() || undefined,
    loggedIn: !!info.loggedIn,
    plan: info.subscriptionType,
    authMethod: info.authMethod
  }
}

/** Open Terminal with a script that installs Claude Code (if missing) and starts
 * the browser sign-in. The user sees every step; MyTutor never touches their
 * credentials, it only reads `claude auth status` afterwards. */
export async function openClaudeSetup(): Promise<void> {
  const os = await import('node:os')
  const { shell } = await import('electron')
  const script = path.join(os.tmpdir(), 'mytutor-claude-setup.command')
  fs.writeFileSync(
    script,
    `#!/bin/bash
clear
echo "MyTutor: setting up Claude Code"
echo "--------------------------------"
CLAUDE="$HOME/.local/bin/claude"
if ! command -v claude >/dev/null 2>&1 && [ ! -x "$CLAUDE" ]; then
  echo "Installing Claude Code (official installer from claude.ai)..."
  curl -fsSL https://claude.ai/install.sh | bash || { echo; echo "Install failed. Check your internet connection and try again."; read -n 1; exit 1; }
fi
command -v claude >/dev/null 2>&1 && CLAUDE="$(command -v claude)"
echo
echo "Signing in with your Claude account. Your browser will open:"
echo "log in and approve, then come back here."
echo
"$CLAUDE" auth login --claudeai
echo
echo "Done. You can close this window and go back to MyTutor."
`,
    { mode: 0o755 }
  )
  const err = await shell.openPath(script)
  if (err) throw new Error(`Could not open Terminal: ${err}`)
}

export const claudeCodeEngine: Engine = {
  id: 'claude-code',

  async runTurn(req, state) {
    const { query, tool, createSdkMcpServer } = await sdk()
    const settings = getSettings()
    const model = settings.claudeCodeModel || 'opus'
    let usage = emptyUsage()
    let sessionId = state.ccSessionId ?? undefined
    let stopNote: string | undefined
    // Set once a question/problem is on screen: the turn is then over, and we
    // interrupt as soon as the model starts another response.
    let posed = false
    let interrupted = false

    const server = createSdkMcpServer({
      name: SERVER,
      version: '0.1.0',
      alwaysLoad: true,
      timeout: 600_000,
      tools: req.tools.map((t) =>
        tool(t.name, t.description, t.shape, async (args: unknown) => {
          const parsed = z.object(t.shape).safeParse(args)
          if (!parsed.success) {
            return { content: [{ type: 'text' as const, text: `Invalid input: ${parsed.error.message}` }], isError: true }
          }
          try {
            req.cb.onActivity(activityLabel(t.name))
            const text = await t.run(parsed.data)
            if (t.terminating) posed = true
            return { content: [{ type: 'text' as const, text }] }
          } catch (e) {
            return { content: [{ type: 'text' as const, text: String((e as Error).message) }], isError: true }
          }
        })
      )
    })
    const allowed = req.tools.map((t) => `mcp__${SERVER}__${t.name}`)

    const q = query({
      prompt: req.userText,
      options: {
        ...baseOptions(req.signal),
        systemPrompt: req.system,
        model,
        effort: settings.tutorEffort,
        mcpServers: { [SERVER]: server },
        allowedTools: allowed,
        canUseTool: async (name: string) =>
          allowed.includes(name)
            ? { behavior: 'allow' as const }
            : { behavior: 'deny' as const, message: 'Only MyTutor tools are available.' },
        includePartialMessages: true,
        maxTurns: 40,
        ...(sessionId ? { resume: sessionId } : {})
      }
    })

    req.cb.onActivity('Thinking…')
    try {
    for await (const msg of q) {
      if ('session_id' in msg && msg.session_id) sessionId = msg.session_id
      if (msg.type === 'stream_event') {
        if (msg.parent_tool_use_id) continue
        const ev = msg.event
        if (ev.type === 'message_start' && posed && !interrupted) {
          interrupted = true
          void q.interrupt().catch(() => undefined)
          continue
        }
        if (ev.type === 'content_block_start') {
          if (ev.content_block.type === 'text') {
            req.cb.onActivity(null)
            req.cb.onTextStart()
          } else if (ev.content_block.type === 'tool_use' || ev.content_block.type === 'mcp_tool_use') {
            const name = String((ev.content_block as { name?: string }).name ?? '').replace(`mcp__${SERVER}__`, '')
            req.cb.onActivity(activityLabel(name))
          }
        } else if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
          req.cb.onText(ev.delta.text)
        }
      } else if (msg.type === 'result') {
        usage = usageFrom(priceKey(model), msg.usage)
        if (interrupted) continue
        if (msg.subtype !== 'success') stopNote = `Claude Code stopped: ${msg.subtype}`
        else if (msg.is_error) stopNote = msg.result || 'Claude Code reported an error.'
      }
    }
    } catch (e) {
      // Our own interrupt (after a question was posed) ends the stream with an
      // error; that is the expected end of the turn, not a failure.
      if (!interrupted) throw e
    }
    req.cb.onActivity(null)
    return { usage, ccSessionId: sessionId, stopNote }
  },

  async structured<T>(req: StructuredRequest<T>) {
    const { query } = await sdk()
    const settings = getSettings()
    const model = req.tier === 'tutor' ? settings.claudeCodeModel || 'opus' : 'haiku'
    const schema = z.toJSONSchema(req.schema as z.ZodType) as Record<string, unknown>
    delete schema.$schema
    let out: unknown = undefined
    let usage = emptyUsage()
    let error: string | undefined
    const q = query({
      prompt: promptWithImages(req.prompt, req.images),
      options: {
        ...baseOptions(req.signal),
        ...(req.system ? { systemPrompt: req.system } : { systemPrompt: 'You are a precise assistant inside a study app.' }),
        model,
        effort: req.effort ?? 'medium',
        outputFormat: { type: 'json_schema', schema },
        maxTurns: 6,
        persistSession: false
      }
    })
    for await (const msg of q) {
      if (msg.type === 'result') {
        usage = usageFrom(priceKey(model), msg.usage)
        if (msg.subtype === 'success') out = msg.structured_output ?? safeJson(msg.result)
        else error = msg.subtype
      }
    }
    if (out === undefined) throw new Error(`Claude Code returned no structured output${error ? ` (${error})` : ''}`)
    return { value: req.schema.parse(out), usage }
  },

  async text(req) {
    const { query } = await sdk()
    const settings = getSettings()
    const model = req.tier === 'tutor' ? settings.claudeCodeModel || 'opus' : 'haiku'
    let value = ''
    let usage = emptyUsage()
    const q = query({
      prompt: promptWithImages(req.prompt, req.images),
      options: {
        ...baseOptions(req.signal),
        systemPrompt: req.system ?? 'You are a precise assistant inside a study app.',
        model,
        effort: req.effort ?? 'low',
        maxTurns: 2,
        persistSession: false
      }
    })
    for await (const msg of q) {
      if (msg.type === 'result') {
        usage = usageFrom(priceKey(model), msg.usage)
        if (msg.subtype === 'success') value = msg.result
      }
    }
    return { value, usage }
  }
}

function safeJson(s: string): unknown {
  try {
    const m = s.match(/\{[\s\S]*\}/)
    return m ? JSON.parse(m[0]) : undefined
  } catch {
    return undefined
  }
}

function promptWithImages(text: string, images?: { mediaType: string; base64: string }[]) {
  if (!images?.length) return text
  async function* gen() {
    yield {
      type: 'user' as const,
      parent_tool_use_id: null,
      message: {
        role: 'user' as const,
        content: [
          ...images!.map((im) => ({
            type: 'image' as const,
            source: { type: 'base64' as const, media_type: im.mediaType as 'image/png', data: im.base64 }
          })),
          { type: 'text' as const, text }
        ]
      }
    }
  }
  return gen()
}
