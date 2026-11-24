// The tutor's tools. Each one mutates the session transcript (what the
// learner sees) and, where it carries evidence, the subject's mastery.

import { nanoid } from 'nanoid'
import { z } from 'zod'
import type { Evidence, EvidenceKind, Session, Subject, TItem, Verdict } from '@shared/types'
import { applyEvidence, applyProbe, verdictFromOutcome } from '@shared/mastery'
import type { ToolDef } from '../llm/engine'
import { readSourcePages, searchSources } from '../ingest'
import { appendEvidence, getSubject, updateSubject } from '../store'
import { emit } from '../events'
import { shuffleOptions } from '@shared/shuffle'

export interface ToolCtx {
  session: Session
  /** Persist + broadcast the session after a change. */
  commit: () => void
}

const END_TURN =
  'Your turn is over: end it now with at most a few words (they are not shown). Do not ask anything else; the answer will arrive as the next message.'

function openQuestion(s: Session): string | null {
  for (const i of s.items) {
    if (i.kind === 'question' && !i.answer) return i.qid
    if (i.kind === 'choice' && !i.answer) return 'a choice'
  }
  return null
}

export function recordEvidence(
  session: Session,
  conceptIds: string[],
  kind: EvidenceKind,
  verdict: Verdict,
  confidence: number | null,
  guess: number
) {
  const subject = getSubject(session.subjectId)
  const valid = conceptIds.filter((id) => subject.map?.concepts.some((c) => c.id === id))
  if (!valid.length) return
  const now = Date.now()
  const evs: Evidence[] = valid.map((conceptId) => ({
    ts: now,
    conceptId,
    kind,
    verdict,
    confidence,
    guess,
    sessionId: session.id
  }))
  appendEvidence(session.subjectId, evs)
  const updated = updateSubject(session.subjectId, (s) => {
    for (const ev of evs) s.mastery[ev.conceptId] = applyEvidence(s.mastery[ev.conceptId], ev)
  })
  emit({ type: 'subject', subject: updated })
}

function validConcepts(subject: Subject, ids: string[]) {
  const known = new Set(subject.map?.concepts.map((c) => c.id) ?? [])
  return { ok: ids.filter((i) => known.has(i)), bad: ids.filter((i) => !known.has(i)) }
}

function push(ctx: ToolCtx, item: TItem) {
  ctx.session.items.push(item)
  ctx.commit()
}

const conceptIdsField = z
  .array(z.string())
  .describe('Concept ids from the concept map that this tests. Required for graded questions.')

export function buildTools(ctx: ToolCtx): ToolDef[] {
  const s = ctx.session
  const subject = () => getSubject(s.subjectId)

  const readSource: ToolDef = {
    name: 'read_source',
    description:
      "Read pages from one of the learner's sources. Returns the page text with page markers. Max ~25 pages per call; read only what you need.",
    shape: {
      source: z.string().describe('Source tag, e.g. "S1"'),
      from_page: z.number().int().describe('First page (1-based)'),
      to_page: z.number().int().describe('Last page, inclusive')
    },
    terminating: false,
    run: async (i) => readSourcePages(subject(), i.source, i.from_page, i.to_page)
  }

  const search: ToolDef = {
    name: 'search_sources',
    description:
      "Keyword search across the learner's sources. Returns the best-matching pages with snippets, as [tag p.N]. Use it to locate material, then read_source the pages.",
    shape: {
      query: z.string().describe('A few distinctive keywords'),
      source: z.string().optional().describe('Restrict to one source tag')
    },
    terminating: false,
    run: async (i) => searchSources(subject(), i.query, i.source)
  }

  const visual: ToolDef = {
    name: 'show_visual',
    description:
      'Show an SVG figure in the lesson (diagram, graph, construction, labelled structure). Follow the SVG rules in your instructions: viewBox, light strokes on a dark card, no scripts.',
    shape: {
      title: z.string(),
      svg: z.string().describe('A complete <svg ...>...</svg> document'),
      caption: z.string().optional()
    },
    terminating: false,
    run: async (i) => {
      const svg = String(i.svg).trim()
      if (!/^<svg[\s>]/i.test(svg) || !/<\/svg>\s*$/i.test(svg)) {
        throw new Error('svg must be a single complete <svg>…</svg> element.')
      }
      if (/<script|on\w+\s*=|foreignObject/i.test(svg)) throw new Error('No scripts, event handlers or foreignObject.')
      push(ctx, { kind: 'visual', id: nanoid(8), title: i.title, svg, caption: i.caption })
      return 'Shown.'
    }
  }

  const askQuestion: ToolDef = {
    name: 'ask_question',
    description:
      'Ask one question that has a correct answer. format "mcq": provide options, explanation (written first), correct_index (0-based). ' +
      'format "open": provide model_answer; grade the reply with grade_answer when it arrives. ' +
      'role: "probe" during the probe, "predict" before teaching a step, "check" after teaching it. ' +
      'Ends your turn: ' +
      END_TURN,
    shape: {
      role: z.enum(['probe', 'predict', 'check']),
      format: z.enum(['mcq', 'open']),
      question: z.string().describe('Markdown + LaTeX'),
      options: z.array(z.string()).optional().describe('mcq only: 3-5 bare claims'),
      explanation: z.string().optional().describe('mcq only: why the correct option is correct, reasoned before committing. Refer to options by content, not letter (the app shuffles them)'),
      correct_index: z.number().int().optional().describe('mcq only: 0-based index of the correct option'),
      model_answer: z.string().optional().describe('open only: the committed answer with its reasoning'),
      concept_ids: conceptIdsField,
      plan_node: z.string().optional().describe('The plan node this question is about (teaching phase)')
    },
    terminating: true,
    run: async (i) => {
      const pending = openQuestion(s)
      if (pending) throw new Error(`${pending} is still waiting for the learner's answer. Do not ask again; end your turn.`)
      const sub = subject()
      const { ok, bad } = validConcepts(sub, i.concept_ids)
      if (sub.map && !ok.length) {
        throw new Error(`concept_ids must come from the concept map. Unknown: ${bad.join(', ') || '(none given)'}`)
      }
      if (i.format === 'mcq') {
        if (!i.options || i.options.length < 2) throw new Error('mcq needs at least 2 options.')
        if (i.correct_index == null || i.correct_index < 0 || i.correct_index >= i.options.length) {
          throw new Error('mcq needs a valid correct_index.')
        }
      } else if (!i.model_answer) {
        throw new Error('open questions need a model_answer.')
      }
      const mcq = i.format === 'mcq' ? shuffleOptions(i.options!, i.correct_index!) : null
      const qid = `q${++s.counters.q}`
      if (i.plan_node) s.planPosition = i.plan_node
      push(ctx, {
        kind: 'question',
        id: nanoid(8),
        qid,
        spec: {
          role: i.role,
          format: i.format,
          question: i.question,
          options: mcq?.options ?? i.options,
          correctIndex: mcq?.correctIndex ?? i.correct_index,
          explanation: i.explanation,
          modelAnswer: i.model_answer,
          conceptIds: ok
        }
      })
      const shown = mcq
        ? ` Options were shuffled; on screen: ${mcq.options.map((o, k) => `${String.fromCharCode(65 + k)}) ${o}`).join(' | ')}.`
        : ''
      return `Question ${qid} is on screen.${shown}${bad.length ? ` (Ignored unknown concept ids: ${bad.join(', ')}.)` : ''} ${END_TURN}`
    }
  }

  const askChoice: ToolDef = {
    name: 'ask_choice',
    description:
      'Ask a question with no right answer (goal, preference, plan approval, what next). The learner picks an option or types their own reply. Ends your turn: ' +
      END_TURN,
    shape: {
      question: z.string(),
      options: z.array(z.string()).describe('2-5 short options; put a recommended one first')
    },
    terminating: true,
    run: async (i) => {
      const pending = openQuestion(s)
      if (pending) throw new Error(`${pending} is still waiting for the learner's answer. Do not ask again; end your turn.`)
      push(ctx, { kind: 'choice', id: nanoid(8), question: i.question, options: i.options.slice(0, 6) })
      return `Shown. ${END_TURN}`
    }
  }

  const gradeAnswer: ToolDef = {
    name: 'grade_answer',
    description:
      'Grade the learner\'s answer to an open (free-recall) question, strictly against your committed model_answer. Call this first when an open answer arrives. The feedback is shown under their answer.',
    shape: {
      question_id: z.string().describe('e.g. "q4"'),
      verdict: z.enum(['correct', 'partial', 'incorrect']),
      feedback: z.string().describe('1-3 lines: what they got, what they missed')
    },
    terminating: false,
    run: async (i) => {
      const item = s.items.find((x) => x.kind === 'question' && x.qid === i.question_id)
      if (!item || item.kind !== 'question') throw new Error(`No question ${i.question_id}.`)
      if (item.spec.format !== 'open') return 'That was multiple choice; the app already graded it.'
      if (!item.answer) throw new Error('That question has not been answered yet.')
      if (item.grade) return 'Already graded.'
      item.grade = { verdict: i.verdict, feedback: i.feedback }
      ctx.commit()
      if (!item.answer.dontKnow) {
        recordEvidence(s, item.spec.conceptIds, item.spec.role, i.verdict, item.answer.confidence ?? null, 0.05)
      }
      return 'Recorded.'
    }
  }

  const probeDone: ToolDef = {
    name: 'probe_done',
    description:
      'Conclude the probe. Call once, when every strand is bracketed and the goal is concrete. ' +
      'concepts: one entry per concept you have evidence on; this sets the starting mastery shown on the dashboard.',
    shape: {
      summary: z.string().describe('2-4 sentences: where the learner stands relative to the goal'),
      concepts: z.array(
        z.object({
          concept_id: z.string(),
          level: z.enum(['solid', 'fragile', 'gap', 'misconception', 'unknown']),
          note: z.string()
        })
      )
    },
    terminating: false,
    run: async (i) => {
      if (s.phase !== 'probe') return 'The probe is already concluded.'
      const open = s.items.some((x) => (x.kind === 'question' || x.kind === 'choice') && !x.answer)
      if (open) throw new Error('A question is still open; let the learner answer it first.')
      const sub = subject()
      const known = new Set(sub.map?.concepts.map((c) => c.id) ?? [])
      const strands = (i.concepts as { concept_id: string; level: any; note: string }[])
        .filter((c) => known.has(c.concept_id))
        .map((c) => ({ conceptId: c.concept_id, level: c.level, note: c.note }))
      const now = Date.now()
      const updated = updateSubject(s.subjectId, (x) => {
        for (const st of strands) x.mastery[st.conceptId] = applyProbe(x.mastery[st.conceptId], st.level, now)
      })
      emit({ type: 'subject', subject: updated })
      push(ctx, { kind: 'probe', id: nanoid(8), summary: i.summary, strands })
      if (s.kind === 'assess') {
        s.phase = 'done'
        ctx.commit()
        return 'Recorded; the dashboard is updated. Write your short closing (overall picture, what to study first). No more questions.'
      }
      s.phase = 'teach'
      ctx.commit()
      return (
        'Probe recorded. The probe phase is over: you are now in the teaching phase. ' +
        'Plan the lesson (read the relevant source pages first), call set_plan, then ask_choice to confirm the plan, and end your turn.'
      )
    }
  }

  const setPlan: ToolDef = {
    name: 'set_plan',
    description:
      'Draw (or redraw) the lesson plan the learner sees beside the lesson: a dependency map from foundations to the goal. edges: from must be understood before to.',
    shape: {
      intro: z.string().describe('The approach in a few sentences: what, in what order, and why'),
      nodes: z.array(
        z.object({
          id: z.string().describe('permanent lowercase slug'),
          title: z.string().describe('short label'),
          concept_id: z.string().optional()
        })
      ),
      edges: z.array(z.object({ from: z.string(), to: z.string() }))
    },
    terminating: false,
    run: async (i) => {
      const ids = new Set(i.nodes.map((n: { id: string }) => n.id))
      const edges = (i.edges as { from: string; to: string }[])
        .filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to)
        .map((e) => [e.from, e.to] as [string, string])
      push(ctx, {
        kind: 'plan',
        id: nanoid(8),
        intro: i.intro,
        nodes: i.nodes.map((n: { id: string; title: string; concept_id?: string }) => ({
          id: n.id,
          title: n.title,
          conceptId: n.concept_id
        })),
        edges
      })
      return 'Plan shown.'
    }
  }

  const poseProblem: ToolDef = {
    name: 'pose_problem',
    description:
      'Pose one practice problem. Solve it yourself first: model_solution is your committed worked solution, hidden until you conclude. Only one active problem at a time. Ends your turn.',
    shape: {
      statement: z.string().describe('What the learner sees. Markdown + LaTeX. Never announces the target.'),
      model_solution: z.string().describe('Full worked solution, revealed on conclude'),
      concept_ids: conceptIdsField,
      mode: z.enum(['recall', 'discrimination', 'composition'])
    },
    terminating: true,
    run: async (i) => {
      if (s.activeProblemId) throw new Error('A problem is already active; conclude it first.')
      const { ok } = validConcepts(subject(), i.concept_ids)
      const pid = `p${++s.counters.p}`
      s.activeProblemId = pid
      push(ctx, {
        kind: 'problem',
        id: nanoid(8),
        pid,
        statement: i.statement,
        solution: i.model_solution,
        conceptIds: ok
      })
      return `Problem ${pid} is on screen. End your turn now; the learner's working will arrive as messages.`
    }
  }

  const concludeProblem: ToolDef = {
    name: 'conclude_problem',
    description:
      'End the active problem and reveal your model solution. outcome: solved (unaided or R0-R1 hints), solved_with_hints (R2+), not_solved.',
    shape: {
      outcome: z.enum(['solved', 'solved_with_hints', 'not_solved']),
      verdict: z.string().describe('One or two lines on their work')
    },
    terminating: false,
    run: async (i) => {
      const item = s.items.find((x) => x.kind === 'problem' && x.pid === s.activeProblemId)
      if (!item || item.kind !== 'problem') return 'No active problem.'
      item.outcome = i.outcome
      item.verdict = i.verdict
      s.activeProblemId = null
      ctx.commit()
      recordEvidence(s, item.conceptIds, 'problem', verdictFromOutcome(i.outcome), null, 0.05)
      return 'Concluded; the solution is visible. Say your closing words and end your turn. Pose the next problem only when the learner asks.'
    }
  }

  if (s.kind === 'practice') return [readSource, search, visual, poseProblem, concludeProblem, askChoice]
  const tools = [readSource, search, visual, askQuestion, askChoice, gradeAnswer, probeDone]
  if (s.kind === 'learn') tools.push(setPlan)
  return tools
}
