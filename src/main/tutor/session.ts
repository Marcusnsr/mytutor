// Session orchestration: create sessions, run agent turns, and turn learner
// actions (answers, replies, working) into the next turn's message.

import { nanoid } from 'nanoid'
import type { AnswerRecord, Session, SessionKind, Subject, TItem } from '@shared/types'
import { emptyUsage } from '@shared/types'
import { displayMastery } from '@shared/mastery'
import { addUsage } from '../llm/engine'
import { engineFor } from '../llm'
import { getSettings } from '../settings'
import { getSession, getSubject, saveSession, updateSubject } from '../store'
import { mapForPrompt } from '../ingest'
import { emit } from '../events'
import { buildTools, recordEvidence } from './tools'
import shared from './prompts/shared.md?raw'
import probe from './prompts/probe.md?raw'
import teach from './prompts/teach.md?raw'
import practice from './prompts/practice.md?raw'
import assess from './prompts/assess.md?raw'

const SYSTEM: Record<SessionKind, string> = {
  learn: [shared, probe, teach].join('\n\n'),
  assess: [shared, probe, assess].join('\n\n'),
  practice: [shared, practice].join('\n\n')
}

/** Sessions currently running a turn, so they can be stopped. */
const running = new Map<string, AbortController>()
/** Live session objects while a turn runs (tools mutate them). */
const live = new Map<string, Session>()

function load(subjectId: string, id: string): Session {
  return live.get(id) ?? getSession(subjectId, id)
}

function commit(s: Session) {
  saveSession(s)
  emit({ type: 'session', session: s })
}

export interface StartOptions {
  kind: SessionKind
  goal: string
  focusConceptIds: string[]
  skipProbe?: boolean
}

export function createSession(subjectId: string, opts: StartOptions): Session {
  const subject = getSubject(subjectId)
  const titles: Record<SessionKind, string> = {
    assess: 'Knowledge assessment',
    learn: opts.goal || 'Lesson',
    practice: opts.goal ? `Practice: ${opts.goal}` : 'Practice'
  }
  const focusTitles = opts.focusConceptIds
    .map((id) => subject.map?.concepts.find((c) => c.id === id)?.title)
    .filter(Boolean)
  const s: Session = {
    id: nanoid(12),
    subjectId,
    kind: opts.kind,
    title: (opts.goal || (focusTitles.length ? focusTitles.join(', ') : titles[opts.kind])).slice(0, 80) || titles[opts.kind],
    goal: opts.goal,
    focusConceptIds: opts.focusConceptIds,
    phase: opts.kind === 'practice' ? 'practice' : opts.skipProbe ? 'teach' : 'probe',
    engine: getSettings().engine,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    items: [],
    planPosition: null,
    activeProblemId: null,
    apiMessages: [],
    ccSessionId: null,
    usage: emptyUsage(),
    status: 'idle',
    counters: { q: 0, p: 0 }
  }
  if (s.kind === 'assess') s.title = 'Knowledge assessment'
  saveSession(s)
  void runTurn(s, contextMessage(subject, s, !!opts.skipProbe))
  return s
}

function masteryLine(subject: Subject) {
  return (id: string) => {
    const m = subject.mastery[id]
    const d = displayMastery(m, Date.now())
    if (d == null || !m) return 'not assessed'
    if (m.source === 'probe') return `${d}%, from probe only`
    return `${d}%, ${m.attempts} answer${m.attempts === 1 ? '' : 's'}`
  }
}

function contextMessage(subject: Subject, s: Session, skipProbe: boolean): string {
  const focus = s.focusConceptIds
    .map((id) => subject.map?.concepts.find((c) => c.id === id))
    .filter(Boolean)
    .map((c) => `${c!.id} (${c!.title})`)
  const sources = subject.sources.filter((x) => x.status === 'ready')
  const lines = [
    '# Session context',
    `Subject: ${subject.name}`,
    `Learner's overall goal for this subject: ${subject.goal || '(not stated)'}`,
    subject.examDate ? `Exam date: ${subject.examDate} (today is ${new Date().toDateString()})` : '',
    '',
    '## Sources',
    sources.length
      ? sources.map((x) => `- ${x.tag}: ${x.name} (${x.pageCount} page${x.pageCount === 1 ? '' : 's'})`).join('\n')
      : '(none; teach from your own knowledge)',
    '',
    '## Concept map (id: title [current mastery] (needs: prerequisites) {where the sources cover it})',
    mapForPrompt(subject, masteryLine(subject)),
    '',
    '## This session'
  ]
  if (s.kind === 'assess') {
    lines.push(
      'Type: knowledge assessment across the subject' + (focus.length ? `, focused on: ${focus.join('; ')}` : '') + '.',
      'Begin with your first probe question now.'
    )
  } else if (s.kind === 'learn') {
    lines.push(
      `Type: lesson. The learner wants to learn: ${s.goal || '(see focus concepts)'}`,
      focus.length ? `Focus concepts: ${focus.join('; ')}` : '',
      skipProbe
        ? 'The learner chose to skip the probe. Use the mastery estimates above as your picture of what they hold, and go straight to planning: read the relevant pages, set_plan, then ask_choice to confirm.'
        : 'Begin the probe now (make the goal concrete only if it is vague).'
    )
  } else {
    lines.push(
      `Type: practice. ${s.goal ? `The learner asked for: ${s.goal}` : ''}`,
      focus.length ? `Targets: ${focus.join('; ')}` : 'Choose targets from the concept map: the weakest assessed concepts the learner has started learning.',
      'Pose the first problem now.'
    )
  }
  return lines.filter((l) => l !== '').join('\n')
}

export async function runTurn(sessionOrId: Session, userText: string) {
  const s = sessionOrId
  if (running.has(s.id)) throw new Error('This session is already working on a reply.')
  const ac = new AbortController()
  running.set(s.id, ac)
  live.set(s.id, s)
  s.status = 'running'
  commit(s)
  const engine = engineFor(s.engine)
  let current: Extract<TItem, { kind: 'assistant' }> | null = null
  let pendingDelta = ''
  let flushTimer: NodeJS.Timeout | null = null
  const flush = () => {
    flushTimer = null
    if (current && pendingDelta) {
      emit({ type: 'session-delta', sessionId: s.id, itemId: current.id, text: pendingDelta })
      pendingDelta = ''
    }
  }
  const ctx = { session: s, commit: () => commit(s) }
  // Once a question or problem is on screen the turn is over; any text the
  // model adds afterwards ("I've put the question on screen…") is dropped.
  let posed = false
  const tools = buildTools(ctx).map((t) =>
    t.terminating
      ? {
          ...t,
          run: async (input: unknown) => {
            const out = await t.run(input)
            posed = true
            return out
          }
        }
      : t
  )
  try {
    const result = await engine.runTurn(
      {
        system: SYSTEM[s.kind],
        tools,
        userText,
        signal: ac.signal,
        cb: {
          onTextStart: () => {
            if (posed) return
            flush()
            if (current) current.streaming = false
            current = { kind: 'assistant', id: nanoid(8), text: '', streaming: true }
            s.items.push(current)
            emit({ type: 'session', session: s })
          },
          onText: (d) => {
            if (!current || posed) return
            current.text += d
            pendingDelta += d
            if (!flushTimer) flushTimer = setTimeout(flush, 40)
          },
          onActivity: (label) => emit({ type: 'session-activity', sessionId: s.id, label })
        }
      },
      { apiMessages: s.apiMessages, ccSessionId: s.ccSessionId }
    )
    if (result.apiMessages) s.apiMessages = result.apiMessages
    if (result.ccSessionId) s.ccSessionId = result.ccSessionId
    s.usage = addUsage(s.usage, result.usage)
    updateSubject(s.subjectId, (x) => (x.usage = addUsage(x.usage, result.usage)))
    if (result.stopNote) s.items.push({ kind: 'notice', id: nanoid(8), text: result.stopNote, tone: 'error' })
  } catch (e) {
    const msg = ac.signal.aborted ? 'Stopped.' : friendlyError(e)
    s.items.push({ kind: 'notice', id: nanoid(8), text: msg, tone: ac.signal.aborted ? 'info' : 'error' })
  } finally {
    if (flushTimer) clearTimeout(flushTimer)
    flush()
    // Drop empty assistant bubbles (e.g. a text block that only held whitespace).
    s.items = s.items.filter((i) => !(i.kind === 'assistant' && !i.text.trim()))
    for (const i of s.items) if (i.kind === 'assistant') i.streaming = false
    s.status = 'idle'
    running.delete(s.id)
    live.delete(s.id)
    emit({ type: 'session-activity', sessionId: s.id, label: null })
    commit(s)
  }
}

function friendlyError(e: unknown): string {
  const m = String((e as Error)?.message ?? e)
  if (/401|authentication|invalid x-api-key/i.test(m)) return 'Authentication failed. Check the API key in Settings.'
  if (/not logged in|please run \/login|login/i.test(m) && /claude/i.test(m))
    return 'Claude Code is not logged in. Run `claude` in a terminal and log in, then try again.'
  if (/ENOENT|spawn/i.test(m)) return 'Could not start Claude Code. Is it installed? See Settings.'
  if (/rate|429|overloaded|529/i.test(m)) return 'The model is busy or rate-limited. Wait a moment and send "continue".'
  return `Something went wrong: ${m.slice(0, 400)}`
}

export function stopSession(id: string) {
  running.get(id)?.abort()
}

function ensureIdle(s: Session) {
  if (running.has(s.id)) throw new Error('The tutor is still replying.')
}

// ---------- learner actions ----------

export function sendMessage(subjectId: string, id: string, text: string) {
  const s = load(subjectId, id)
  ensureIdle(s)
  const clean = text.trim()
  if (!clean) return
  s.items.push({ kind: 'user', id: nanoid(8), text: clean })
  // Any choice left unanswered is implicitly answered by this message.
  for (const i of s.items) if (i.kind === 'choice' && !i.answer) i.answer = clean
  const prefix = s.kind === 'practice' && s.activeProblemId ? `My working on problem ${s.activeProblemId}:\n` : ''
  void runTurn(s, prefix + clean)
}

export function answerQuestion(subjectId: string, id: string, itemId: string, answer: Omit<AnswerRecord, 'at' | 'correct'>) {
  const s = load(subjectId, id)
  ensureIdle(s)
  const item = s.items.find((i) => i.id === itemId)
  if (!item || item.kind !== 'question' || item.answer) return
  const spec = item.spec
  const rec: AnswerRecord = { ...answer, at: Date.now() }
  const conf = rec.dontKnow ? null : (rec.confidence ?? null)
  const parts: string[] = []
  if (spec.format === 'mcq' && spec.options) {
    const letter = (n: number) => String.fromCharCode(65 + n)
    if (rec.dontKnow || rec.choice == null) {
      rec.correct = false
      parts.push(`Answer to ${item.qid} (multiple choice): "I don't know".`)
    } else {
      rec.correct = rec.choice === spec.correctIndex
      parts.push(
        `Answer to ${item.qid} (multiple choice): ${letter(rec.choice)}) ${spec.options[rec.choice]}`,
        rec.correct
          ? 'Verdict (graded by the app): correct.'
          : `Verdict (graded by the app): incorrect. Correct was ${letter(spec.correctIndex!)}).`
      )
    }
    const guess = 1 / spec.options.length
    recordEvidence(s, spec.conceptIds, spec.role, rec.correct ? 'correct' : 'incorrect', conf, rec.dontKnow ? 0.02 : guess)
  } else {
    parts.push(
      rec.dontKnow
        ? `Answer to ${item.qid} (open): "I don't know".`
        : `Answer to ${item.qid} (open): ${rec.text?.trim() || '(empty)'}\nGrade it with grade_answer first.`
    )
    if (rec.dontKnow) recordEvidence(s, spec.conceptIds, spec.role, 'incorrect', null, 0.02)
  }
  if (conf != null) parts.push(`Confidence: ${conf}%`)
  if (rec.thinking?.trim()) parts.push(`Thinking: ${rec.thinking.trim()}`)
  if (rec.thinkingWhileReading?.trim()) parts.push(`Thinking while reading the teaching: ${rec.thinkingWhileReading.trim()}`)
  item.answer = rec
  if (rec.dontKnow && spec.format === 'open') item.grade = { verdict: 'incorrect', feedback: "You said you don't know." }
  void runTurn(s, parts.join('\n'))
}

export function answerChoice(subjectId: string, id: string, itemId: string, reply: string) {
  const s = load(subjectId, id)
  ensureIdle(s)
  const item = s.items.find((i) => i.id === itemId)
  if (!item || item.kind !== 'choice' || item.answer) return
  item.answer = reply
  void runTurn(s, `Reply: ${reply}`)
}

export function nextProblem(subjectId: string, id: string) {
  const s = load(subjectId, id)
  ensureIdle(s)
  s.items.push({ kind: 'user', id: nanoid(8), text: 'Next problem', label: 'action' })
  void runTurn(s, 'Next problem.')
}

export function giveUpProblem(subjectId: string, id: string) {
  const s = load(subjectId, id)
  ensureIdle(s)
  if (!s.activeProblemId) return
  s.items.push({ kind: 'user', id: nanoid(8), text: 'Show me the solution', label: 'action' })
  void runTurn(
    s,
    `I want to stop working on problem ${s.activeProblemId}. Conclude it as not_solved and walk me through the key move I missed.`
  )
}

export function deleteSessionData(subjectId: string, id: string) {
  stopSession(id)
  return { subjectId, id }
}
