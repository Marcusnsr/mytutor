// Engine backed by the Anthropic Messages API with the user's own key.

import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { emptyUsage, type Usage } from '@shared/types'
import { getApiKey, getSettings } from '../settings'
import { addUsage, priceUsage, type Engine, type StructuredRequest, type ToolDef } from './engine'

type Msg = Anthropic.Beta.BetaMessageParam

function client() {
  const key = getApiKey()
  if (!key) throw new Error("No API key saved. Open Settings → Claude connection and either connect a key or switch to your Claude subscription.")
  return new Anthropic({ apiKey: key })
}

/** Server-side refusal fallback is available on these models. */
const supportsFallback = (model: string) => /^claude-(opus|sonnet)-5-5/.test(model)

function usageOf(model: string, u: Anthropic.Beta.BetaUsage | undefined): Usage {
  if (!u) return emptyUsage()
  return priceUsage(model, {
    inputTokens: u.input_tokens ?? 0,
    outputTokens: u.output_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0
  })
}

/** Check a key without spending anything: listing models is free. */
export async function verifyApiKey(key: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const c = new Anthropic({ apiKey: key.trim(), maxRetries: 0, timeout: 15_000 })
    await c.models.list({ limit: 1 })
    return { ok: true }
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, error: 'That key was rejected. Check that you copied all of it.' }
    if (e instanceof Anthropic.PermissionDeniedError) return { ok: false, error: 'That key has no access to the API. Check your Anthropic Console account.' }
    if (e instanceof Anthropic.APIConnectionError) return { ok: false, error: 'Could not reach Anthropic. Check your internet connection.' }
    return { ok: false, error: String((e as Error).message ?? e) }
  }
}

export function toolSchema(shape: z.ZodRawShape): Anthropic.Beta.BetaTool.InputSchema {
  const js = z.toJSONSchema(z.object(shape)) as Record<string, unknown>
  delete js.$schema
  return js as Anthropic.Beta.BetaTool.InputSchema
}

function apiTools(tools: ToolDef[]): Anthropic.Beta.BetaTool[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: toolSchema(t.shape),
    eager_input_streaming: true
  }))
}

export const apiEngine: Engine = {
  id: 'api',

  async runTurn(req, state) {
    const settings = getSettings()
    const model = settings.tutorModel
    const c = client()
    const messages = [...(state.apiMessages as Msg[])]
    messages.push({ role: 'user', content: req.userText })
    const tools = apiTools(req.tools)
    const byName = new Map(req.tools.map((t) => [t.name, t]))
    let usage = emptyUsage()
    let jsonRetries = 0
    let stopNote: string | undefined

    for (let iteration = 0; iteration < 40; iteration++) {
      req.cb.onActivity('Thinking…')
      const stream = c.beta.messages.stream(
        {
          model,
          max_tokens: 64000,
          system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
          tools,
          messages,
          thinking: { type: 'adaptive' },
          output_config: { effort: settings.tutorEffort },
          cache_control: { type: 'ephemeral' },
          ...(supportsFallback(model)
            ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
            : {})
        },
        { signal: req.signal }
      )
      stream.on('streamEvent', (ev) => {
        if (ev.type === 'content_block_start') {
          if (ev.content_block.type === 'text') {
            req.cb.onActivity(null)
            req.cb.onTextStart()
          } else if (ev.content_block.type === 'tool_use') {
            req.cb.onActivity(activityLabel(ev.content_block.name))
          }
        } else if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
          req.cb.onText(ev.delta.text)
        }
      })

      let message: Anthropic.Beta.BetaMessage
      try {
        message = await stream.finalMessage()
        jsonRetries = 0
      } catch (err) {
        if (err instanceof Anthropic.APIError || req.signal.aborted || jsonRetries++ >= 2) throw err
        continue // unparseable tool input or a dropped connection: re-issue the turn
      }
      usage = addUsage(usage, usageOf(message.model || model, message.usage))

      if (message.stop_reason === 'refusal') {
        stopNote = 'The model declined to continue this turn.'
        break
      }
      if (message.stop_reason === 'pause_turn') {
        messages.push({ role: 'assistant', content: message.content as Anthropic.Beta.BetaMessageContentParam })
        continue
      }
      const toolUses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use')
      if (message.stop_reason === 'max_tokens' && toolUses.length) {
        throw new Error('The response was cut off mid tool call (max_tokens).')
      }
      messages.push({ role: 'assistant', content: message.content as Anthropic.Beta.BetaMessageContentParam })
      if (toolUses.length === 0) break

      const results: Anthropic.Beta.BetaToolResultBlockParam[] = []
      let terminated = false
      for (const tu of toolUses) {
        const def = byName.get(tu.name)
        if (!def) {
          results.push({ type: 'tool_result', tool_use_id: tu.id, is_error: true, content: `Unknown tool ${tu.name}` })
          continue
        }
        const parsed = z.object(def.shape).safeParse(tu.input)
        if (!parsed.success) {
          results.push({
            type: 'tool_result',
            tool_use_id: tu.id,
            is_error: true,
            content: `Invalid input: ${parsed.error.message}`
          })
          continue
        }
        try {
          req.cb.onActivity(activityLabel(tu.name))
          const out = await def.run(parsed.data)
          results.push({ type: 'tool_result', tool_use_id: tu.id, content: out })
          if (def.terminating) terminated = true
        } catch (e) {
          results.push({ type: 'tool_result', tool_use_id: tu.id, is_error: true, content: String((e as Error).message) })
        }
      }
      messages.push({ role: 'user', content: results })
      // A question or problem is now on screen: the learner's reply comes next.
      if (terminated) break
    }
    req.cb.onActivity(null)
    return { usage, apiMessages: messages, stopNote }
  },

  async structured<T>(req: StructuredRequest<T>) {
    const settings = getSettings()
    const model = req.tier === 'tutor' ? settings.tutorModel : settings.utilityModel
    const content: Anthropic.Beta.BetaContentBlockParam[] = [
      ...(req.images ?? []).map(
        (im) =>
          ({
            type: 'image',
            source: { type: 'base64', media_type: im.mediaType as 'image/png', data: im.base64 }
          }) as const
      ),
      { type: 'text', text: req.prompt }
    ]
    const stream = client().beta.messages.stream(
      {
        model,
        max_tokens: 64000,
        ...(req.system ? { system: req.system } : {}),
        messages: [{ role: 'user', content }],
        output_config: { format: zodOutputFormat(req.schema as z.ZodType), effort: req.effort ?? 'medium' }
      },
      { signal: req.signal }
    )
    const msg = await stream.finalMessage()
    const text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
    const value = req.schema.parse(JSON.parse(text))
    return { value, usage: usageOf(model, msg.usage) }
  },

  async text(req) {
    const settings = getSettings()
    const model = req.tier === 'tutor' ? settings.tutorModel : settings.utilityModel
    const content: Anthropic.Beta.BetaContentBlockParam[] = [
      ...(req.images ?? []).map(
        (im) =>
          ({
            type: 'image',
            source: { type: 'base64', media_type: im.mediaType as 'image/png', data: im.base64 }
          }) as const
      ),
      { type: 'text', text: req.prompt }
    ]
    const stream = client().beta.messages.stream(
      {
        model,
        max_tokens: 32000,
        ...(req.system ? { system: req.system } : {}),
        messages: [{ role: 'user', content }],
        output_config: { effort: req.effort ?? 'low' }
      },
      { signal: req.signal }
    )
    const msg = await stream.finalMessage()
    const value = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
    return { value, usage: usageOf(model, msg.usage) }
  }
}

export function activityLabel(tool: string): string {
  switch (tool) {
    case 'read_source':
      return 'Reading your sources…'
    case 'search_sources':
      return 'Searching your sources…'
    case 'ask_question':
    case 'ask_choice':
      return 'Writing a question…'
    case 'show_visual':
      return 'Drawing a visual…'
    case 'set_plan':
      return 'Drawing the plan…'
    case 'probe_done':
      return 'Summarising what you know…'
    case 'pose_problem':
      return 'Writing a problem…'
    case 'grade_answer':
    case 'conclude_problem':
      return 'Grading…'
    default:
      return 'Working…'
  }
}
