// Plain JSON files under the app's data folder. Everything stays on this Mac.
//
//   <userData>/data/subjects/<id>/subject.json
//   <userData>/data/subjects/<id>/sources/<sourceId>/<file>, pages.json
//   <userData>/data/subjects/<id>/sessions/<sessionId>.json
//   <userData>/data/subjects/<id>/exams/<examId>.json
//   <userData>/data/subjects/<id>/evidence.jsonl

import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { Evidence, Exam, Session, SessionSummary, Subject, SourcePage } from '@shared/types'

export const dataDir = () => path.join(app.getPath('userData'), 'data')
export const subjectDir = (id: string) => path.join(dataDir(), 'subjects', safe(id))
export const sourceDir = (subjectId: string, sourceId: string) =>
  path.join(subjectDir(subjectId), 'sources', safe(sourceId))

function safe(id: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`Invalid id: ${id}`)
  return id
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T
  } catch {
    return null
  }
}

/** Write via a temp file and rename so a crash never leaves half a file. */
function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(value))
  fs.renameSync(tmp, file)
}

// ---------- subjects ----------

export function listSubjects(): Subject[] {
  const root = path.join(dataDir(), 'subjects')
  if (!fs.existsSync(root)) return []
  return fs
    .readdirSync(root)
    .map((id) => readJson<Subject>(path.join(root, id, 'subject.json')))
    .filter((s): s is Subject => !!s)
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

export function getSubject(id: string): Subject {
  const s = readJson<Subject>(path.join(subjectDir(id), 'subject.json'))
  if (!s) throw new Error('Subject not found')
  return s
}

export function saveSubject(s: Subject) {
  s.updatedAt = Date.now()
  writeJson(path.join(subjectDir(s.id), 'subject.json'), s)
}

/** Read-modify-write helper so concurrent updates don't clobber each other. */
export function updateSubject(id: string, fn: (s: Subject) => void): Subject {
  const s = getSubject(id)
  fn(s)
  saveSubject(s)
  return s
}

export function deleteSubject(id: string) {
  fs.rmSync(subjectDir(id), { recursive: true, force: true })
}

// ---------- source pages ----------

export function savePages(subjectId: string, sourceId: string, pages: SourcePage[]) {
  writeJson(path.join(sourceDir(subjectId, sourceId), 'pages.json'), pages)
}

const pageCache = new Map<string, SourcePage[]>()
export function getPages(subjectId: string, sourceId: string): SourcePage[] {
  const key = `${subjectId}/${sourceId}`
  const hit = pageCache.get(key)
  if (hit) return hit
  const pages = readJson<SourcePage[]>(path.join(sourceDir(subjectId, sourceId), 'pages.json')) ?? []
  pageCache.set(key, pages)
  return pages
}
export function forgetPages(subjectId: string, sourceId: string) {
  pageCache.delete(`${subjectId}/${sourceId}`)
}

// ---------- sessions ----------

const sessionFile = (subjectId: string, id: string) =>
  path.join(subjectDir(subjectId), 'sessions', `${safe(id)}.json`)

export function getSession(subjectId: string, id: string): Session {
  const s = readJson<Session>(sessionFile(subjectId, id))
  if (!s) throw new Error('Session not found')
  return s
}

export function saveSession(s: Session) {
  s.updatedAt = Date.now()
  writeJson(sessionFile(s.subjectId, s.id), s)
}

export function listSessions(subjectId: string): SessionSummary[] {
  const dir = path.join(subjectDir(subjectId), 'sessions')
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJson<Session>(path.join(dir, f)))
    .filter((s): s is Session => !!s)
    .map((s) => ({
      id: s.id,
      subjectId: s.subjectId,
      kind: s.kind,
      title: s.title,
      phase: s.phase,
      updatedAt: s.updatedAt,
      questions: s.items.filter((i) => i.kind === 'question' && i.answer).length
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

export function deleteSession(subjectId: string, id: string) {
  fs.rmSync(sessionFile(subjectId, id), { force: true })
}

// ---------- exams ----------

const examFile = (subjectId: string, id: string) => path.join(subjectDir(subjectId), 'exams', `${safe(id)}.json`)

export function getExam(subjectId: string, id: string): Exam {
  const e = readJson<Exam>(examFile(subjectId, id))
  if (!e) throw new Error('Exam not found')
  return e
}
export function saveExam(e: Exam) {
  writeJson(examFile(e.subjectId, e.id), e)
}
export function listExams(subjectId: string): Exam[] {
  const dir = path.join(subjectDir(subjectId), 'exams')
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJson<Exam>(path.join(dir, f)))
    .filter((e): e is Exam => !!e)
    .sort((a, b) => b.createdAt - a.createdAt)
}

// ---------- evidence log ----------

export function appendEvidence(subjectId: string, evs: Evidence[]) {
  if (!evs.length) return
  const file = path.join(subjectDir(subjectId), 'evidence.jsonl')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.appendFileSync(file, evs.map((e) => JSON.stringify(e)).join('\n') + '\n')
}

export function readEvidence(subjectId: string): Evidence[] {
  const file = path.join(subjectDir(subjectId), 'evidence.jsonl')
  if (!fs.existsSync(file)) return []
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l) as Evidence
      } catch {
        return null
      }
    })
    .filter((e): e is Evidence => !!e)
}
