import type {
  AnswerRecord,
  AppEvent,
  Exam,
  Session,
  SessionKind,
  SessionSummary,
  Settings,
  Subject,
  SubjectSummary
} from '@shared/types'
import type { Api } from '../../preload'

declare global {
  interface Window {
    api: Api
  }
}

const w = () => window.api

export interface ClaudeCodeStatus {
  installed: boolean
  path?: string
  version?: string
  loggedIn: boolean
  plan?: string
  authMethod?: string
}

export interface Status {
  claudeCode: ClaudeCodeStatus
  whisper: { binary: string | null; models: { file: string; label: string; installed: boolean }[]; selected: string }
  dataDir: string
}

export const api = {
  subjects: {
    list: () => w().subjects.list() as Promise<SubjectSummary[]>,
    get: (id: string) => w().subjects.get(id) as Promise<Subject>,
    create: (input: { name: string; goal: string; examDate: string | null }) =>
      w().subjects.create(input) as Promise<Subject>,
    createSample: () => w().subjects.createSample() as Promise<Subject>,
    update: (id: string, patch: Partial<Pick<Subject, 'name' | 'goal' | 'examDate'>>) =>
      w().subjects.update(id, patch) as Promise<Subject>,
    delete: (id: string) => w().subjects.delete(id) as Promise<void>,
    resetMastery: (id: string) => w().subjects.resetMastery(id) as Promise<Subject>
  },
  sources: {
    pick: () => w().sources.pick() as Promise<string[]>,
    add: (subjectId: string, files: string[]) => w().sources.add(subjectId, files) as Promise<Subject>,
    remove: (subjectId: string, sourceId: string) => w().sources.remove(subjectId, sourceId) as Promise<Subject>,
    open: (subjectId: string, tag: string, page: number) => w().sources.open(subjectId, tag, page) as Promise<void>,
    pathFor: (f: File) => w().sources.pathFor(f)
  },
  buildMap: (subjectId: string) => w().map.build(subjectId) as Promise<Subject>,
  sessions: {
    list: (subjectId: string) => w().sessions.list(subjectId) as Promise<SessionSummary[]>,
    get: (subjectId: string, id: string) => w().sessions.get(subjectId, id) as Promise<Session>,
    start: (
      subjectId: string,
      opts: { kind: SessionKind; goal: string; focusConceptIds: string[]; skipProbe?: boolean }
    ) => w().sessions.start(subjectId, opts) as Promise<Session>,
    send: (subjectId: string, id: string, text: string) => w().sessions.send(subjectId, id, text) as Promise<void>,
    answer: (subjectId: string, id: string, itemId: string, answer: Omit<AnswerRecord, 'at' | 'correct'>) =>
      w().sessions.answer(subjectId, id, itemId, answer) as Promise<void>,
    choice: (subjectId: string, id: string, itemId: string, reply: string) =>
      w().sessions.choice(subjectId, id, itemId, reply) as Promise<void>,
    next: (subjectId: string, id: string) => w().sessions.next(subjectId, id) as Promise<void>,
    giveUp: (subjectId: string, id: string) => w().sessions.giveUp(subjectId, id) as Promise<void>,
    stop: (id: string) => w().sessions.stop(id) as Promise<void>,
    delete: (subjectId: string, id: string) => w().sessions.delete(subjectId, id) as Promise<void>
  },
  exams: {
    list: (subjectId: string) => w().exams.list(subjectId) as Promise<Exam[]>,
    create: (subjectId: string, opts: { topicIds: string[]; questions: number; minutes: number }) =>
      w().exams.create(subjectId, opts) as Promise<Exam>,
    save: (subjectId: string, examId: string, answers: Exam['answers']) =>
      w().exams.save(subjectId, examId, answers) as Promise<Exam>,
    submit: (subjectId: string, examId: string, answers: Exam['answers']) =>
      w().exams.submit(subjectId, examId, answers) as Promise<Exam>,
    delete: (subjectId: string, examId: string) => w().exams.delete(subjectId, examId) as Promise<void>
  },
  settings: {
    get: () => w().settings.get() as Promise<Settings>,
    update: (patch: Partial<Settings>) => w().settings.update(patch) as Promise<Settings>,
    setApiKey: (key: string | null) => w().settings.setApiKey(key) as Promise<Settings>,
    connectApiKey: (key: string) =>
      w().settings.connectApiKey(key) as Promise<{ ok: true; settings: Settings } | { ok: false; error: string }>,
    status: () => w().settings.status() as Promise<Status>,
    testEngine: () => w().settings.testEngine() as Promise<{ ok: boolean; greeting: string; ms: number }>
  },
  whisper: {
    download: (file: string) => w().whisper.download(file) as Promise<Status['whisper']>,
    transcribe: (wav: Uint8Array) => w().whisper.transcribe(wav) as Promise<string>,
    ready: () => w().whisper.ready() as Promise<{ binary: boolean; model: string; modelInstalled: boolean }>,
    onProgress: (cb: (p: { file: string; frac: number }) => void) => w().whisper.onProgress(cb)
  },
  claudeCode: {
    status: () => w().claudeCode.status() as Promise<ClaudeCodeStatus>,
    setup: () => w().claudeCode.setup() as Promise<void>
  },
  openData: () => w().openData() as Promise<void>,
  onEvent: (cb: (ev: AppEvent) => void) => w().onEvent(cb)
}

/** Strip the "Error invoking remote method 'x': Error:" prefix Electron adds. */
export function errText(e: unknown): string {
  return String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}
