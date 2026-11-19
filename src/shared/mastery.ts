// Mastery model. The model grades answers; this code turns grades into numbers.
//
// Knowledge: Bayesian knowledge tracing gives p = P(concept is known).
// Memory: a stability value (days) decays recall between practice, so a
// concept that was mastered weeks ago and never reviewed shows as due.

import type {
  Concept,
  ConceptMap,
  Evidence,
  MasteryState,
  ProbeStrand,
  Subject,
  Verdict
} from './types'

const DAY = 86_400_000
const SLIP = 0.1
const LEARN_RATE: Record<string, number> = {
  check: 0.12,
  problem: 0.1,
  exam: 0,
  probe: 0,
  assessment: 0,
  predict: 0
}
/** How much each kind of evidence moves the estimate. Predictions are about
 * untaught material, so they barely count. */
const WEIGHT: Record<string, number> = {
  check: 1,
  probe: 1,
  problem: 1,
  exam: 1,
  assessment: 1,
  predict: 0.15
}

export const PROBE_PRIOR: Record<ProbeStrand['level'], number> = {
  solid: 0.85,
  fragile: 0.5,
  gap: 0.12,
  misconception: 0.06,
  unknown: 0.25
}

export function freshState(): MasteryState {
  return { p: 0.2, attempts: 0, correct: 0, stability: 0, lastPracticed: null, source: 'none' }
}

function posterior(p: number, correct: boolean, guess: number): number {
  if (correct) return (p * (1 - SLIP)) / (p * (1 - SLIP) + (1 - p) * guess)
  return (p * SLIP) / (p * SLIP + (1 - p) * (1 - guess))
}

export function applyEvidence(prev: MasteryState | undefined, ev: Evidence): MasteryState {
  const s: MasteryState = { ...(prev ?? freshState()) }
  const guess = Math.min(0.5, Math.max(0.02, ev.guess))
  let target: number
  if (ev.verdict === 'partial') {
    target = (posterior(s.p, true, guess) + posterior(s.p, false, guess)) / 2
  } else {
    target = posterior(s.p, ev.verdict === 'correct', guess)
  }

  let w = WEIGHT[ev.kind] ?? 1
  const c = ev.confidence
  if (c != null) {
    // A right answer the learner didn't trust is weaker evidence; a confident
    // wrong answer is a misconception and should pull harder.
    if (ev.verdict === 'correct' && c < 40) w *= 0.6
    if (ev.verdict === 'incorrect' && c >= 75) w = Math.min(1, w * 1.2)
  }
  let p = s.p + w * (target - s.p)
  p = p + (1 - p) * (LEARN_RATE[ev.kind] ?? 0) * (ev.verdict === 'incorrect' ? 0.5 : 1)
  s.p = clamp(p, 0.01, 0.995)

  if (ev.kind !== 'predict') {
    s.attempts += 1
    if (ev.verdict === 'correct') s.correct += 1
    // Memory stability: grows with spaced successes, shrinks on failure.
    const elapsedDays = s.lastPracticed ? (ev.ts - s.lastPracticed) / DAY : 0
    if (ev.verdict === 'correct') {
      if (s.stability === 0) s.stability = 1
      else if (elapsedDays >= s.stability * 0.5) s.stability = Math.min(365, s.stability * 2.5)
      else s.stability = Math.min(365, s.stability * 1.15)
    } else if (ev.verdict === 'partial') {
      s.stability = Math.max(0.5, s.stability * 0.8 || 0.5)
    } else {
      s.stability = Math.max(0.3, s.stability * 0.4)
    }
    s.lastPracticed = ev.ts
    s.source = 'evidence'
  }
  return s
}

export function applyProbe(prev: MasteryState | undefined, level: ProbeStrand['level'], now: number): MasteryState {
  const s: MasteryState = { ...(prev ?? freshState()) }
  const prior = PROBE_PRIOR[level]
  // If there is already real evidence, the probe nudges rather than overwrites.
  s.p = s.source === 'evidence' ? (s.p + prior) / 2 : prior
  if (level === 'solid' && s.stability < 2) s.stability = 2
  if (s.lastPracticed == null) s.lastPracticed = now
  if (s.source === 'none') s.source = 'probe'
  return s
}

/** Probability of recall right now (1.0 just after practice). */
export function retention(s: MasteryState, now: number): number {
  if (!s.lastPracticed || s.stability <= 0) return 1
  const days = (now - s.lastPracticed) / DAY
  return Math.exp((Math.log(0.9) * days) / s.stability)
}

/** The number shown to the learner, 0..100. */
export function displayMastery(s: MasteryState | undefined, now: number): number | null {
  if (!s || s.source === 'none') return null
  const r = retention(s, now)
  return Math.round(100 * s.p * (0.6 + 0.4 * r))
}

export type ConceptStatus = 'unassessed' | 'gap' | 'learning' | 'review' | 'mastered'

export function conceptStatus(s: MasteryState | undefined, now: number): ConceptStatus {
  if (!s || s.source === 'none') return 'unassessed'
  const r = retention(s, now)
  if (s.p >= 0.9 && r >= 0.8) return 'mastered'
  if (s.p >= 0.6 && r < 0.8) return 'review'
  if (s.p < 0.3) return 'gap'
  return 'learning'
}

export interface TopicStat {
  topicId: string
  title: string
  mastery: number | null
  assessed: number
  total: number
  mastered: number
}

export interface Dashboard {
  overall: number | null
  assessedShare: number
  topics: TopicStat[]
  counts: Record<ConceptStatus, number>
  next: Concept[]
  due: Concept[]
}

export function dashboard(subject: Subject, now = Date.now()): Dashboard {
  const map = subject.map
  const counts: Record<ConceptStatus, number> = {
    unassessed: 0,
    gap: 0,
    learning: 0,
    review: 0,
    mastered: 0
  }
  if (!map || map.concepts.length === 0) {
    return { overall: null, assessedShare: 0, topics: [], counts, next: [], due: [] }
  }
  const val = (c: Concept) => {
    const d = displayMastery(subject.mastery[c.id], now)
    return d
  }
  const topics: TopicStat[] = map.topics.map((t) => {
    const cs = map.concepts.filter((c) => c.topicId === t.id)
    const vals = cs.map(val)
    const assessed = vals.filter((v) => v != null) as number[]
    return {
      topicId: t.id,
      title: t.title,
      // Unassessed concepts count as 0 so the bar reflects the whole topic.
      mastery: assessed.length ? Math.round(vals.reduce<number>((a, v) => a + (v ?? 0), 0) / cs.length) : null,
      assessed: assessed.length,
      total: cs.length,
      mastered: cs.filter((c) => conceptStatus(subject.mastery[c.id], now) === 'mastered').length
    }
  })
  for (const c of map.concepts) counts[conceptStatus(subject.mastery[c.id], now)]++
  const all = map.concepts.map(val)
  const assessedCount = all.filter((v) => v != null).length
  const overall = assessedCount
    ? Math.round(all.reduce<number>((a, v) => a + (v ?? 0), 0) / map.concepts.length)
    : null

  const order = topoOrder(map)
  const known = (id: string) => (displayMastery(subject.mastery[id], now) ?? 0) >= 60
  const next = order.filter((c) => {
    const st = conceptStatus(subject.mastery[c.id], now)
    return st !== 'mastered' && st !== 'review' && c.prereqs.every(known)
  })
  const due = order.filter((c) => conceptStatus(subject.mastery[c.id], now) === 'review')
  return {
    overall,
    assessedShare: assessedCount / map.concepts.length,
    topics,
    counts,
    next: next.slice(0, 6),
    due: due.slice(0, 6)
  }
}

/** Concepts ordered so prerequisites come first (stable within topics). */
export function topoOrder(map: ConceptMap): Concept[] {
  const byId = new Map(map.concepts.map((c) => [c.id, c]))
  const seen = new Set<string>()
  const out: Concept[] = []
  const visit = (c: Concept, stack: Set<string>) => {
    if (seen.has(c.id) || stack.has(c.id)) return
    stack.add(c.id)
    for (const p of c.prereqs) {
      const pc = byId.get(p)
      if (pc) visit(pc, stack)
    }
    stack.delete(c.id)
    seen.add(c.id)
    out.push(c)
  }
  const topicIndex = new Map(map.topics.map((t, i) => [t.id, i]))
  const sorted = [...map.concepts].sort(
    (a, b) => (topicIndex.get(a.topicId) ?? 0) - (topicIndex.get(b.topicId) ?? 0) || a.difficulty - b.difficulty
  )
  for (const c of sorted) visit(c, new Set())
  return out
}

/** YYYY-MM-DD in local time (toISOString would use UTC and shift the day). */
export function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export interface PlanDay {
  date: string
  learn: Concept[]
  review: Concept[]
}

/** A day-by-day plan from today to the exam date (or two weeks if none). */
export function studyPlan(subject: Subject, now = Date.now()): PlanDay[] {
  const map = subject.map
  if (!map) return []
  const remaining = topoOrder(map).filter((c) => {
    const st = conceptStatus(subject.mastery[c.id], now)
    return st !== 'mastered'
  })
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  let days = 14
  if (subject.examDate) {
    const end = new Date(subject.examDate + 'T00:00:00')
    days = Math.max(1, Math.round((end.getTime() - start.getTime()) / DAY))
  }
  // Keep the final day (or final 15%) for review only.
  const reviewTail = Math.max(1, Math.round(days * 0.15))
  const learnDays = Math.max(1, days - reviewTail)
  const perDay = Math.max(1, Math.ceil(remaining.length / learnDays))
  const plan: PlanDay[] = []
  const learned: Concept[] = []
  for (let d = 0; d < days; d++) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + d)
    const learn = d < learnDays ? remaining.slice(d * perDay, (d + 1) * perDay) : []
    // Spaced review: things learned 1, 3 and 7 days earlier.
    const review = [1, 3, 7]
      .map((gap) => d - gap)
      .filter((i) => i >= 0)
      .flatMap((i) => remaining.slice(i * perDay, (i + 1) * perDay))
      .filter((c, i, arr) => arr.indexOf(c) === i)
    const tail = d >= learnDays ? learned.slice(0, 8) : []
    learned.push(...learn)
    if (learn.length || review.length || tail.length) {
      plan.push({ date: localDate(date), learn, review: [...review, ...tail].slice(0, 8) })
    }
  }
  return plan
}

export function verdictFromOutcome(outcome: string): Verdict {
  if (outcome === 'solved') return 'correct'
  if (outcome === 'solved_with_hints') return 'partial'
  return 'incorrect'
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v))
}
