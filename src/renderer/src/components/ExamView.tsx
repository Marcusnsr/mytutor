import { useEffect, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { Exam, Subject } from '@shared/types'
import { api, errText } from '../api'
import { Markdown } from './Markdown'
import { DictateField, Modal } from './ui'

export function ExamSetup(props: { subject: Subject; onClose: () => void; onCreated: (id: string) => void }) {
  const map = props.subject.map!
  const [topics, setTopics] = useState<Set<string>>(new Set(map.topics.map((t) => t.id)))
  const [count, setCount] = useState(12)
  const [minutes, setMinutes] = useState(45)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  return (
    <Modal
      title="Mock exam"
      onClose={props.onClose}
      footer={
        <>
          {err && <span className="hint grow" style={{ color: 'var(--red)' }}>{err}</span>}
          <button className="btn" onClick={props.onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={!topics.size || busy}
            onClick={async () => {
              setBusy(true)
              try {
                const e = await api.exams.create(props.subject.id, { topicIds: [...topics], questions: count, minutes })
                props.onCreated(e.id)
              } catch (e) {
                setErr(errText(e))
                setBusy(false)
              }
            }}
          >
            Create exam
          </button>
        </>
      }
    >
      <div className="row" style={{ gap: 16, marginBottom: 14 }}>
        <div className="field grow" style={{ marginBottom: 0 }}>
          <label>Questions</label>
          <input className="input" type="number" min={4} max={40} value={count} onChange={(e) => setCount(Number(e.target.value))} />
        </div>
        <div className="field grow" style={{ marginBottom: 0 }}>
          <label>Time limit (minutes)</label>
          <input className="input" type="number" min={5} max={240} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
        </div>
      </div>
      <div className="label" style={{ marginBottom: 6 }}>Topics</div>
      {map.topics.map((t) => (
        <label key={t.id} className="row" style={{ padding: '3px 0' }}>
          <input
            type="checkbox"
            checked={topics.has(t.id)}
            onChange={() => {
              const n = new Set(topics)
              if (n.has(t.id)) n.delete(t.id)
              else n.add(t.id)
              setTopics(n)
            }}
          />
          {t.title}
        </label>
      ))}
    </Modal>
  )
}

export function ExamView(props: { subject: Subject; exam: Exam; onBack: () => void }) {
  const { exam, subject } = props
  const [answers, setAnswers] = useState<Exam['answers']>(exam.answers ?? {})
  const [now, setNow] = useState(Date.now())
  const [err, setErr] = useState<string | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cite = (tag: string, page: number) => void api.sources.open(subject.id, tag, page)

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  useEffect(() => setAnswers(exam.answers ?? {}), [exam.id])

  const update = (id: string, v: { choice?: number; text?: string }) => {
    const next = { ...answers, [id]: { ...answers[id], ...v } }
    setAnswers(next)
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => void api.exams.save(subject.id, exam.id, next), 600)
  }

  const graded = exam.status === 'graded'
  const startedAt = exam.createdAt
  const left = Math.max(0, exam.minutes * 60 - Math.floor((now - startedAt) / 1000))
  const answeredCount = exam.questions.filter((q) => answers[q.id]?.choice != null || answers[q.id]?.text?.trim()).length

  return (
    <>
      <div className="titlebar drag">
        <button className="btn ghost icon no-drag" onClick={props.onBack}>
          <ArrowLeft size={15} />
        </button>
        <h1>{exam.title}</h1>
        <div className="spacer" />
        {exam.status === 'ready' && (
          <>
            <span className="muted num">
              {answeredCount}/{exam.questions.length} answered
            </span>
            <span className="badge num" style={left < 300 ? { color: 'var(--red)' } : undefined}>
              {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
            </span>
            <button
              className="btn primary no-drag"
              onClick={() => {
                setErr(null)
                api.exams.submit(subject.id, exam.id, answers).catch((e) => setErr(errText(e)))
              }}
            >
              Submit
            </button>
          </>
        )}
        {graded && (
          <span className="badge green num" style={{ height: 22, fontSize: 12 }}>
            {exam.score}/{exam.maxScore} · {Math.round((100 * (exam.score ?? 0)) / (exam.maxScore || 1))}%
          </span>
        )}
      </div>
      <div className="content">
        <div className="page" style={{ maxWidth: 780 }}>
          {exam.status === 'generating' && (
            <div className="empty">
              <span className="spinner" style={{ display: 'inline-block' }} />
              <h3 style={{ marginTop: 12 }}>Writing your exam…</h3>
              The examiner is reading your material and writing questions. Usually under a minute.
            </div>
          )}
          {exam.status === 'submitted' && (
            <div className="empty">
              <span className="spinner" style={{ display: 'inline-block' }} />
              <h3 style={{ marginTop: 12 }}>Grading…</h3>
            </div>
          )}
          {exam.status === 'error' && <div className="notice error">{exam.error}</div>}
          {err && <div className="notice error">{err}</div>}
          {(exam.status === 'ready' || graded) && (
            <div className="col" style={{ gap: 16 }}>
              {graded && (
                <div className="hint">Your results were added to your mastery estimates. Review the feedback below.</div>
              )}
              {exam.questions.map((q, i) => {
                const r = exam.results?.find((x) => x.questionId === q.id)
                const a = answers[q.id]
                return (
                  <div key={q.id} className="qcard">
                    <div className="qcard-head">
                      <span className="faint num">Question {i + 1}</span>
                      <span className="grow" />
                      {r ? (
                        <span className={`badge ${r.score >= q.points ? 'green' : r.score > 0 ? 'amber' : 'red'}`}>
                          {r.score}/{q.points}
                        </span>
                      ) : (
                        <span className="faint">{q.points} pt{q.points === 1 ? '' : 's'}</span>
                      )}
                    </div>
                    <div className="qcard-body">
                      <Markdown text={q.prompt} onCite={cite} />
                      {q.type === 'mcq' &&
                        q.options?.map((o, oi) => {
                          let cls = a?.choice === oi ? 'selected' : ''
                          if (graded) cls = oi === q.correctIndex ? 'correct' : a?.choice === oi ? 'wrong' : ''
                          return (
                            <button key={oi} className={`option ${cls}`} disabled={graded} onClick={() => update(q.id, { choice: oi })}>
                              <span className="key">{String.fromCharCode(65 + oi)}</span>
                              <Markdown text={o} className="grow" />
                            </button>
                          )
                        })}
                      {q.type === 'short' && !graded && (
                        <div style={{ marginTop: 10 }}>
                          <DictateField value={a?.text ?? ''} onChange={(t) => update(q.id, { text: t })} placeholder="Your answer…" minRows={4} />
                        </div>
                      )}
                      {q.type === 'short' && graded && (
                        <div className="feedback selectable">
                          <div className="label">Your answer</div>
                          <div style={{ whiteSpace: 'pre-wrap' }}>{a?.text || <span className="faint">(blank)</span>}</div>
                        </div>
                      )}
                      {r && (
                        <div className={`feedback ${r.score >= q.points ? 'good' : r.score > 0 ? 'partial' : 'bad'}`}>
                          <Markdown text={r.feedback} onCite={cite} />
                          <details style={{ marginTop: 6 }}>
                            <summary className="hint">Model answer</summary>
                            <Markdown text={q.modelAnswer} onCite={cite} />
                          </details>
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </>
  )
}
