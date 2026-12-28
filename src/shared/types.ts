// Domain types shared by the main process and the renderer.

export type EngineId = 'claude-code' | 'api'

export interface Settings {
  engine: EngineId
  /** Shows the Claude Code engine (your own subscription) next to the API key option. Personal testing only. */
  developerMode: boolean
  /** The welcome tour has been finished or skipped. */
  tourDone: boolean
  /** Model used for tutoring, probing, planning and exams. */
  tutorModel: string
  /** Cheaper model for transcribing images and other utility work. */
  utilityModel: string
  /** Claude Code model alias (opus | sonnet | haiku) or a full model id. */
  claudeCodeModel: string
  tutorEffort: 'low' | 'medium' | 'high' | 'xhigh'
  hasApiKey: boolean
  whisperModel: string
  speakReplies: boolean
  voiceName: string | null
  speechRate: number
}

export interface Usage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  /** Estimated USD. For the Claude Code engine this is notional (subscription). */
  costUsd: number
}

export const emptyUsage = (): Usage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0
})

// ---------- Sources ----------

export type SourceKind = 'pdf' | 'image' | 'text'

export interface Source {
  id: string
  /** Short tag used in citations, e.g. "S1". */
  tag: string
  name: string
  kind: SourceKind
  /** Absolute path of the copy stored inside the app's data folder. */
  file: string
  pageCount: number
  charCount: number
  addedAt: number
  status: 'processing' | 'ready' | 'error'
  error?: string
  /** Pages with almost no extractable text (likely scanned). */
  emptyPages?: number
}

export interface SourcePage {
  page: number
  text: string
}

// ---------- Concept map ----------

export interface SourceRef {
  tag: string
  from: number
  to: number
}

export interface Concept {
  id: string
  title: string
  summary: string
  topicId: string
  prereqs: string[]
  refs: SourceRef[]
  /** 1 (introductory) .. 5 (advanced) */
  difficulty: number
}

export interface Topic {
  id: string
  title: string
  summary: string
}

export interface ConceptMap {
  topics: Topic[]
  concepts: Concept[]
  builtAt: number
}

// ---------- Mastery ----------

export interface MasteryState {
  /** Probability the concept is known (Bayesian knowledge tracing). */
  p: number
  attempts: number
  correct: number
  /** Memory stability in days (time until recall drops to 90%). */
  stability: number
  lastPracticed: number | null
  /** Set when the estimate came only from the initial probe. */
  source: 'probe' | 'evidence' | 'none'
}

export type EvidenceKind = 'probe' | 'check' | 'predict' | 'problem' | 'exam' | 'assessment'
export type Verdict = 'correct' | 'partial' | 'incorrect'

export interface Evidence {
  ts: number
  conceptId: string
  kind: EvidenceKind
  verdict: Verdict
  confidence: number | null
  /** Chance of guessing right (1/n for multiple choice). */
  guess: number
  sessionId: string | null
}

// ---------- Subjects ----------

export interface Subject {
  id: string
  name: string
  goal: string
  createdAt: number
  updatedAt: number
  examDate: string | null
  sources: Source[]
  map: ConceptMap | null
  mapStatus: 'none' | 'building' | 'ready' | 'error'
  mapError?: string
  mastery: Record<string, MasteryState>
  usage: Usage
}

export interface SubjectSummary {
  id: string
  name: string
  updatedAt: number
  overall: number | null
}

// ---------- Sessions & transcript ----------

export type SessionKind = 'assess' | 'learn' | 'practice'
export type Phase = 'probe' | 'teach' | 'practice' | 'done'

export interface QuestionSpec {
  role: 'probe' | 'predict' | 'check'
  format: 'mcq' | 'open'
  question: string
  options?: string[]
  correctIndex?: number
  explanation?: string
  modelAnswer?: string
  conceptIds: string[]
}

export interface AnswerRecord {
  choice?: number
  text?: string
  dontKnow?: boolean
  confidence?: number
  thinking?: string
  thinkingWhileReading?: string
  correct?: boolean
  at: number
}

export interface PlanNode {
  id: string
  title: string
  conceptId?: string
}

export interface ProbeStrand {
  conceptId: string
  level: 'solid' | 'fragile' | 'gap' | 'misconception' | 'unknown'
  note: string
}

export type TItem =
  | { kind: 'user'; id: string; text: string; label?: string }
  | { kind: 'assistant'; id: string; text: string; streaming?: boolean }
  | {
      kind: 'question'
      id: string
      qid: string
      spec: QuestionSpec
      answer?: AnswerRecord
      grade?: { verdict: Verdict; feedback: string }
    }
  | { kind: 'choice'; id: string; question: string; options: string[]; answer?: string }
  | { kind: 'plan'; id: string; intro: string; nodes: PlanNode[]; edges: [string, string][] }
  | { kind: 'visual'; id: string; title: string; svg: string; caption?: string }
  | { kind: 'probe'; id: string; summary: string; strands: ProbeStrand[] }
  | {
      kind: 'problem'
      id: string
      pid: string
      statement: string
      solution: string
      conceptIds: string[]
      outcome?: 'solved' | 'solved_with_hints' | 'not_solved' | 'dismissed'
      verdict?: string
    }
  | { kind: 'notice'; id: string; text: string; tone?: 'info' | 'error' }
  | { kind: 'activity'; id: string; text: string }

export interface Session {
  id: string
  subjectId: string
  kind: SessionKind
  title: string
  goal: string
  focusConceptIds: string[]
  phase: Phase
  engine: EngineId
  createdAt: number
  updatedAt: number
  items: TItem[]
  /** Current position in the plan (latest tagged question). */
  planPosition: string | null
  activeProblemId: string | null
  /** Raw Messages API history (API engine only). Append-only. */
  apiMessages: unknown[]
  /** Claude Code session id to resume (Claude Code engine only). */
  ccSessionId: string | null
  usage: Usage
  status: 'idle' | 'running' | 'error'
  counters: { q: number; p: number }
}

export interface SessionSummary {
  id: string
  subjectId: string
  kind: SessionKind
  title: string
  phase: Phase
  updatedAt: number
  questions: number
}

// ---------- Exams ----------

export interface ExamQuestion {
  id: string
  type: 'mcq' | 'short'
  prompt: string
  options?: string[]
  correctIndex?: number
  modelAnswer: string
  points: number
  conceptIds: string[]
}

export interface ExamResult {
  questionId: string
  score: number
  feedback: string
}

export interface Exam {
  id: string
  subjectId: string
  title: string
  createdAt: number
  minutes: number
  questions: ExamQuestion[]
  answers: Record<string, { choice?: number; text?: string }>
  status: 'generating' | 'ready' | 'submitted' | 'graded' | 'error'
  error?: string
  results?: ExamResult[]
  score?: number
  maxScore?: number
  submittedAt?: number
}

// ---------- Events from main to renderer ----------

export type AppEvent =
  | { type: 'session'; session: Session }
  | { type: 'session-delta'; sessionId: string; itemId: string; text: string }
  | { type: 'session-activity'; sessionId: string; label: string | null }
  | { type: 'subject'; subject: Subject }
  | { type: 'exam'; exam: Exam }
  | { type: 'subjects-changed' }
