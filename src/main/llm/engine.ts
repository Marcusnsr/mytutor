import type { z } from 'zod'
import type { Usage } from '@shared/types'

/** A tool the tutor agent can call. Same definition serves both engines. */
export interface ToolDef {
  name: string
  description: string
  shape: z.ZodRawShape
  /** After this tool runs the agent's turn ends and we wait for the learner. */
  terminating: boolean
  run: (input: any) => Promise<string>
}

export interface TurnCallbacks {
  /** A new text block started (the renderer starts a new message bubble). */
  onTextStart: () => void
  onText: (delta: string) => void
  onActivity: (label: string | null) => void
}

export interface TurnRequest {
  system: string
  tools: ToolDef[]
  userText: string
  signal: AbortSignal
  cb: TurnCallbacks
}

export interface TurnResult {
  usage: Usage
  /** Engine state to persist on the session. */
  apiMessages?: unknown[]
  ccSessionId?: string
  stopNote?: string
}

export interface StructuredRequest<T> {
  system?: string
  prompt: string
  images?: { mediaType: string; base64: string }[]
  schema: z.ZodType<T>
  /** 'tutor' uses the strong model, 'utility' the cheap one. */
  tier: 'tutor' | 'utility'
  effort?: 'low' | 'medium' | 'high' | 'xhigh'
  signal?: AbortSignal
}

export interface Engine {
  id: 'api' | 'claude-code'
  runTurn(
    req: TurnRequest,
    state: { apiMessages: unknown[]; ccSessionId: string | null }
  ): Promise<TurnResult>
  structured<T>(req: StructuredRequest<T>): Promise<{ value: T; usage: Usage }>
  text(req: Omit<StructuredRequest<string>, 'schema'>): Promise<{ value: string; usage: Usage }>
}

// USD per million tokens: input, output, cache read, cache write (5 min).
const PRICES: Record<string, [number, number, number, number]> = {
  'claude-opus-5-5': [4, 20, 0.2, 5],
  'claude-sonnet-5-5': [2, 10, 0.1, 2.5],
  'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125],
  'claude-fable-5-2': [8, 40, 0.2, 10]
}

export function priceUsage(model: string, u: Omit<Usage, 'costUsd'>): Usage {
  const p = PRICES[model] ?? PRICES['claude-opus-5-5']
  const costUsd =
    (u.inputTokens * p[0] + u.outputTokens * p[1] + u.cacheReadTokens * p[2] + u.cacheWriteTokens * p[3]) / 1e6
  return { ...u, costUsd }
}

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    costUsd: a.costUsd + b.costUsd
  }
}
