import { useEffect, useMemo, useState } from 'react'
import { BookOpen, Dumbbell, FileText, GraduationCap, Image as ImageIcon, Network, Plus, RefreshCw, Target, Trash2 } from 'lucide-react'
import type { Concept, Exam, SessionKind, SessionSummary, Subject } from '@shared/types'
import { conceptStatus, dashboard, displayMastery, localDate, studyPlan, type ConceptStatus } from '@shared/mastery'
import { api, errText } from '../api'
import { Graph } from './Graph'
import { Bar, Modal, STATUS_COLOR, STATUS_LABEL, pctColor, timeAgo } from './ui'
import { ExamSetup } from './ExamView'

export type SubjectTab = 'overview' | 'sources' | 'map' | 'sessions' | 'exams'

export function SubjectView(props: {
  subject: Subject
  tab: SubjectTab
  setTab: (t: SubjectTab) => void
  openSession: (id: string) => void
  openExam: (id: string) => void
  onDeleted: () => void
}) {
  const { subject, tab } = props
  const [starter, setStarter] = useState<{ kind: SessionKind; concepts: string[] } | null>(null)
  const [examSetup, setExamSetup] = useState(false)
  const [editing, setEditing] = useState(false)
  const ready = subject.mapStatus === 'ready' && !!subject.map

  const start = (kind: SessionKind, concepts: string[] = []) => setStarter({ kind, concepts })

  return (
    <>
      <div className="titlebar drag">
        <h1>{subject.name}</h1>
        <div className="tabs no-drag" style={{ marginLeft: 12 }} data-tour="tabs">
          {(
            [
              ['overview', 'Overview'],
              ['sources', `Sources${subject.sources.length ? ` (${subject.sources.length})` : ''}`],
              ['map', 'Concept map'],
              ['sessions', 'Sessions'],
              ['exams', 'Exams']
            ] as [SubjectTab, string][]
          ).map(([id, label]) => (
            <button key={id} className={`tab ${tab === id ? 'active' : ''}`} onClick={() => props.setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        <div className="spacer" />
        <div className="row no-drag" data-tour="actions">
          <button className="btn" disabled={!ready} onClick={() => start('assess')} title="Map what you already know">
            <Target size={14} /> Assess
          </button>
          <button className="btn" disabled={!ready} onClick={() => start('practice')}>
            <Dumbbell size={14} /> Practice
          </button>
          <button className="btn" disabled={!ready} onClick={() => setExamSetup(true)}>
            <GraduationCap size={14} /> Mock exam
          </button>
          <button className="btn primary" disabled={!ready} onClick={() => start('learn')}>
            <BookOpen size={14} /> Learn
          </button>
        </div>
      </div>
      <div className="content">
        <div className="page">
          {tab === 'overview' && <Overview subject={subject} start={start} setTab={props.setTab} onEdit={() => setEditing(true)} />}
          {tab === 'sources' && <Sources subject={subject} />}
          {tab === 'map' && <MapTab subject={subject} start={start} />}
          {tab === 'sessions' && <Sessions subject={subject} open={props.openSession} />}
          {tab === 'exams' && <Exams subject={subject} open={props.openExam} create={() => setExamSetup(true)} />}
        </div>
      </div>
      {starter && (
        <StartSession
          subject={subject}
          kind={starter.kind}
          initial={starter.concepts}
          onClose={() => setStarter(null)}
          onStarted={(id) => {
            setStarter(null)
            props.openSession(id)
          }}
        />
      )}
      {examSetup && (
        <ExamSetup
          subject={subject}
          onClose={() => setExamSetup(false)}
          onCreated={(id) => {
            setExamSetup(false)
            props.openExam(id)
          }}
        />
      )}
      {editing && <EditSubject subject={subject} onClose={() => setEditing(false)} onDeleted={props.onDeleted} />}
    </>
  )
}

// ---------------- Overview / dashboard ----------------

function Overview(props: {
  subject: Subject
  start: (k: SessionKind, c?: string[]) => void
  setTab: (t: SubjectTab) => void
  onEdit: () => void
}) {
  const { subject, start } = props
  const d = useMemo(() => dashboard(subject), [subject])
  const plan = useMemo(() => studyPlan(subject), [subject])
  const [openTopic, setOpenTopic] = useState<string | null>(null)
  const now = Date.now()

  if (!subject.map) {
    return <GettingStarted subject={subject} setTab={props.setTab} />
  }
  const total = subject.map.concepts.length
  const order: ConceptStatus[] = ['mastered', 'learning', 'review', 'gap', 'unassessed']
  return (
    <div className="dash" data-tour="dashboard">
      <div className="col" style={{ gap: 20 }}>
        <div className="card card-pad">
          <div className="hero">
            <div>
              <div className="label" style={{ marginBottom: 8 }}>Overall mastery</div>
              {d.overall == null ? (
                <div className="muted" style={{ fontSize: 15, fontWeight: 500 }}>Not assessed yet</div>
              ) : (
                <div className="big">{d.overall}%</div>
              )}
            </div>
            <div className="grow" style={{ paddingBottom: 4 }}>
              <div className="bar" style={{ height: 8, marginBottom: 10 }}>
                {order.map((st) => (
                  <span key={st} style={{ width: `${(100 * d.counts[st]) / total}%`, background: STATUS_COLOR[st] }} />
                ))}
              </div>
              <div className="legend">
                {order.map((st) => (
                  <span key={st}>
                    <span className="dot" style={{ background: STATUS_COLOR[st] }} />
                    {STATUS_LABEL[st]} <span className="num faint">{d.counts[st]}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>
          {d.overall == null && (
            <div className="row" style={{ marginTop: 16, padding: '10px 12px', background: 'var(--bg-sunk)', borderRadius: 8 }}>
              <span className="grow muted">
                Nothing is assessed yet. A short assessment finds where your knowledge ends, so the plan starts in the right place.
              </span>
              <button className="btn primary sm" onClick={() => start('assess')}>
                Assess my knowledge
              </button>
            </div>
          )}
          {subject.goal && (
            <div className="hint" style={{ marginTop: 14 }}>
              Goal: {subject.goal}{' '}
              <button className="btn ghost sm" onClick={props.onEdit}>
                Edit
              </button>
            </div>
          )}
        </div>

        <div className="card">
          <div className="section-title" style={{ padding: '14px 14px 0' }}>Topics</div>
          {d.topics.map((t) => (
            <div key={t.topicId}>
              <div className="topic-row click" onClick={() => setOpenTopic(openTopic === t.topicId ? null : t.topicId)}>
                <div>
                  <div>{t.title}</div>
                  <div className="hint">
                    {t.mastered}/{t.total} mastered · {t.assessed}/{t.total} assessed
                  </div>
                </div>
                <Bar value={t.mastery} color={pctColor(t.mastery)} />
                <div className="num" style={{ textAlign: 'right' }}>
                  {t.mastery == null ? <span className="faint">–</span> : `${t.mastery}%`}
                </div>
              </div>
              {openTopic === t.topicId && (
                <div style={{ padding: '10px 14px 6px', background: 'var(--bg-sunk)', borderBottom: '1px solid var(--line)' }}>
                  {subject.map!.concepts
                    .filter((c) => c.topicId === t.topicId)
                    .map((c) => {
                      const m = displayMastery(subject.mastery[c.id], now)
                      return (
                        <span key={c.id} className="concept-chip" title={c.summary} onClick={() => start('learn', [c.id])}>
                          <span className="dot" style={{ background: STATUS_COLOR[conceptStatus(subject.mastery[c.id], now)] }} />
                          {c.title}
                          <span className="faint num">{m == null ? '' : `${m}%`}</span>
                        </span>
                      )
                    })}
                  <div className="hint" style={{ marginBottom: 6 }}>Click a concept to start a lesson on it.</div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="col" style={{ gap: 20 }}>
        <ConceptList title="Up next" empty="Assess or learn to see what's next." concepts={d.next} subject={subject} action="Learn" onAction={(c) => start('learn', [c.id])} />
        {d.due.length > 0 && (
          <ConceptList title="Due for review" empty="" concepts={d.due} subject={subject} action="Practice" onAction={(c) => start('practice', [c.id])} />
        )}
        <StudyPlan subject={subject} plan={plan} start={start} />
      </div>
    </div>
  )
}

function ConceptList(props: {
  title: string
  empty: string
  concepts: Concept[]
  subject: Subject
  action: string
  onAction: (c: Concept) => void
}) {
  const now = Date.now()
  return (
    <div className="card">
      <div className="section-title" style={{ padding: '14px 14px 4px' }}>{props.title}</div>
      {props.concepts.length === 0 && <div className="hint" style={{ padding: '0 14px 14px' }}>{props.empty}</div>}
      {props.concepts.map((c) => {
        const m = displayMastery(props.subject.mastery[c.id], now)
        return (
          <div key={c.id} className="list-row" style={{ padding: '8px 14px' }}>
            <span className="dot" style={{ background: STATUS_COLOR[conceptStatus(props.subject.mastery[c.id], now)] }} />
            <div className="grow">
              <div style={{ fontSize: 12.5 }}>{c.title}</div>
              <div className="hint num">{m == null ? 'Not assessed' : `${m}% mastery`}</div>
            </div>
            <button className="btn sm" onClick={() => props.onAction(c)}>
              {props.action}
            </button>
          </div>
        )
      })}
    </div>
  )
}

function StudyPlan({ subject, plan, start }: { subject: Subject; plan: ReturnType<typeof studyPlan>; start: (k: SessionKind, c?: string[]) => void }) {
  const [date, setDate] = useState(subject.examDate ?? '')
  useEffect(() => setDate(subject.examDate ?? ''), [subject.examDate])
  const today = localDate(new Date())
  const fmt = (d: string) =>
    d === today ? 'Today' : new Date(d + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
  return (
    <div className="card">
      <div className="section-title" style={{ padding: '14px 14px 4px' }}>Study plan</div>
      <div className="row" style={{ padding: '0 14px 10px' }}>
        <span className="hint grow">Exam date</span>
        <input
          type="date"
          className="input"
          style={{ width: 150, height: 26, padding: '2px 8px' }}
          value={date}
          onChange={(e) => {
            setDate(e.target.value)
            void api.subjects.update(subject.id, { examDate: e.target.value || null })
          }}
        />
      </div>
      {plan.length === 0 && <div className="hint" style={{ padding: '0 14px 14px' }}>Everything is mastered. Keep it fresh with practice.</div>}
      {plan.slice(0, 7).map((day) => (
        <div key={day.date} className="list-row" style={{ alignItems: 'flex-start', padding: '9px 14px' }}>
          <div style={{ width: 82, flex: 'none' }} className={day.date === today ? '' : 'muted'}>
            {fmt(day.date)}
          </div>
          <div className="grow" style={{ fontSize: 12.5 }}>
            {day.learn.length > 0 && (
              <div>
                <span className="faint">Learn </span>
                {day.learn.map((c) => c.title).join(', ')}
              </div>
            )}
            {day.review.length > 0 && (
              <div className="muted">
                <span className="faint">Review </span>
                {day.review.map((c) => c.title).join(', ')}
              </div>
            )}
          </div>
          {day.date === today && day.learn.length > 0 && (
            <button className="btn sm" onClick={() => start('learn', day.learn.map((c) => c.id))}>
              Start
            </button>
          )}
        </div>
      ))}
      {plan.length > 7 && <div className="hint" style={{ padding: '8px 14px 12px' }}>+ {plan.length - 7} more days</div>}
    </div>
  )
}

function GettingStarted({ subject, setTab }: { subject: Subject; setTab: (t: SubjectTab) => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const hasSources = subject.sources.some((s) => s.status === 'ready')
  const processing = subject.sources.some((s) => s.status === 'processing')
  const build = async () => {
    setBusy(true)
    setErr(null)
    try {
      await api.buildMap(subject.id)
    } catch (e) {
      setErr(errText(e))
    }
    setBusy(false)
  }
  const building = busy || subject.mapStatus === 'building'
  return (
    <div style={{ maxWidth: 560, margin: '40px auto' }} data-tour="dashboard">
      <h2 style={{ fontSize: 20, fontWeight: 600, margin: '0 0 6px' }}>Set up {subject.name}</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        MyTutor teaches from your own material. Add it, let the tutor map out the subject, then find out where you stand.
      </p>
      <div className="card" style={{ marginTop: 20 }}>
        <Step n={1} done={hasSources} title="Add your material" text="PDFs, photos of notes or slides, or text files. Optional: you can also learn from the goal alone.">
          <button className="btn" onClick={() => setTab('sources')}>
            {subject.sources.length ? 'Manage sources' : 'Add sources'}
          </button>
        </Step>
        <Step n={2} done={!!subject.map} title="Build the concept map" text="The tutor reads everything and lays out the topics, concepts and prerequisites.">
          <button className="btn primary" disabled={building || processing} onClick={build}>
            {building ? (
              <>
                <span className="spinner" /> Building…
              </>
            ) : (
              <>
                <Network size={14} /> Build map
              </>
            )}
          </button>
        </Step>
        <Step n={3} done={false} title="Assess, then learn" text="A short adaptive quiz finds the edge of what you know. Your dashboard and study plan start from there." />
      </div>
      {processing && <div className="hint" style={{ marginTop: 10 }}>Reading your sources…</div>}
      {building && <div className="hint" style={{ marginTop: 10 }}>This takes a minute or two for a full textbook.</div>}
      {(err || subject.mapError) && <div className="notice error" style={{ marginTop: 12, textAlign: 'left' }}>{err || subject.mapError}</div>}
    </div>
  )
}

function Step(props: { n: number; done: boolean; title: string; text: string; children?: React.ReactNode }) {
  return (
    <div className="list-row" style={{ padding: '14px 16px', alignItems: 'flex-start' }}>
      <div
        style={{
          width: 22,
          height: 22,
          borderRadius: 11,
          display: 'grid',
          placeItems: 'center',
          fontSize: 12,
          fontWeight: 600,
          background: props.done ? 'var(--green-dim)' : 'rgba(255,255,255,0.07)',
          color: props.done ? 'var(--green)' : 'var(--text-2)',
          flex: 'none'
        }}
      >
        {props.done ? '✓' : props.n}
      </div>
      <div className="grow">
        <div style={{ fontWeight: 500 }}>{props.title}</div>
        <div className="hint">{props.text}</div>
      </div>
      {props.children}
    </div>
  )
}

// ---------------- Sources ----------------

function Sources({ subject }: { subject: Subject }) {
  const [over, setOver] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const add = async (files: string[]) => {
    if (!files.length) return
    setErr(null)
    try {
      await api.sources.add(subject.id, files)
    } catch (e) {
      setErr(errText(e))
    }
  }
  const processing = subject.sources.some((s) => s.status === 'processing')
  const stale = subject.map && subject.sources.some((s) => s.status === 'ready' && s.addedAt > subject.map!.builtAt)
  return (
    <div className="col" style={{ gap: 18 }}>
      <div
        data-tour="sources"
        className={`dropzone ${over ? 'over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          void add([...e.dataTransfer.files].map((f) => api.sources.pathFor(f)).filter(Boolean))
        }}
      >
        <div style={{ fontWeight: 500, color: 'var(--text)', marginBottom: 4 }}>Drop files here</div>
        <div className="hint" style={{ marginBottom: 12 }}>
          PDF, PNG/JPG (notes, slides, handwriting), Markdown or text. Files are copied into MyTutor and stay on this Mac.
        </div>
        <button className="btn" onClick={async () => add(await api.sources.pick())}>
          <Plus size={14} /> Choose files…
        </button>
      </div>
      {err && <div className="notice error">{err}</div>}
      {subject.sources.length > 0 && (
        <div className="card">
          {subject.sources.map((s) => (
            <div key={s.id} className="list-row">
              <span className="badge mono" style={{ width: 34, justifyContent: 'center' }}>{s.tag}</span>
              {s.kind === 'image' ? <ImageIcon size={15} className="faint" /> : <FileText size={15} className="faint" />}
              <div className="grow">
                <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</div>
                <div className="hint">
                  {s.status === 'processing' && 'Reading…'}
                  {s.status === 'ready' &&
                    `${s.pageCount} page${s.pageCount === 1 ? '' : 's'} · ${Math.round(s.charCount / 1000)}k characters` +
                      (s.emptyPages ? ` · ${s.emptyPages} page${s.emptyPages === 1 ? '' : 's'} without text` : '')}
                  {s.error && <span style={{ color: s.status === 'error' ? 'var(--red)' : 'var(--amber)' }}> {s.error}</span>}
                </div>
              </div>
              {s.status === 'processing' && <span className="spinner" />}
              <button className="btn ghost sm" onClick={() => void api.sources.open(subject.id, s.tag, 1)}>
                Open
              </button>
              <button className="btn ghost sm icon" title="Remove" onClick={() => void api.sources.remove(subject.id, s.id)}>
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="row">
        <span className="grow hint">
          {subject.mapStatus === 'building'
            ? 'Building the concept map…'
            : stale
              ? 'You added sources after the map was built. Rebuild to include them (mastery for unchanged concepts is kept).'
              : subject.map
                ? `Concept map built ${timeAgo(subject.map.builtAt)}.`
                : 'When your material is in, build the concept map.'}
        </span>
        <button
          className={`btn ${subject.map ? '' : 'primary'}`}
          disabled={processing || subject.mapStatus === 'building'}
          onClick={() => void api.buildMap(subject.id)}
        >
          {subject.mapStatus === 'building' ? <span className="spinner" /> : <RefreshCw size={14} />}
          {subject.map ? 'Rebuild map' : 'Build concept map'}
        </button>
      </div>
      {subject.mapError && <div className="notice error">{subject.mapError}</div>}
    </div>
  )
}

// ---------------- Concept map ----------------

function MapTab({ subject, start }: { subject: Subject; start: (k: SessionKind, c?: string[]) => void }) {
  const [sel, setSel] = useState<string | null>(null)
  const [topic, setTopic] = useState<string>('all')
  const map = subject.map
  if (!map)
    return (
      <div className="empty" data-tour="map">
        <h3>No concept map yet</h3>Add sources and build the map first.
      </div>
    )
  const now = Date.now()
  const concepts = map.concepts.filter((c) => topic === 'all' || c.topicId === topic)
  const ids = new Set(concepts.map((c) => c.id))
  const nodes = concepts.map((c) => {
    const m = displayMastery(subject.mastery[c.id], now)
    return { id: c.id, label: c.title, color: STATUS_COLOR[conceptStatus(subject.mastery[c.id], now)], sub: m == null ? undefined : `${m}%` }
  })
  const edges = concepts.flatMap((c) => c.prereqs.filter((p) => ids.has(p)).map((p) => [p, c.id] as [string, string]))
  const selected = map.concepts.find((c) => c.id === sel)
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row">
        <select className="select" style={{ width: 260 }} value={topic} onChange={(e) => setTopic(e.target.value)}>
          <option value="all">All topics ({map.concepts.length} concepts)</option>
          {map.topics.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title}
            </option>
          ))}
        </select>
        <span className="hint grow">Arrows point from a prerequisite to what builds on it. Click a concept for details.</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: selected ? 'minmax(0,1fr) 300px' : '1fr', gap: 16 }}>
        <div className="graph-wrap" style={{ height: 'calc(100vh - 200px)' }} data-tour="map">
          <Graph nodes={nodes} edges={edges} selected={sel} onSelect={setSel} />
        </div>
        {selected && (
          <div className="card card-pad" style={{ alignSelf: 'start' }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>{selected.title}</div>
            <div className="hint" style={{ margin: '2px 0 10px' }}>
              {map.topics.find((t) => t.id === selected.topicId)?.title} · difficulty {selected.difficulty}/5
            </div>
            <div className="muted" style={{ marginBottom: 12 }}>{selected.summary}</div>
            <div className="row" style={{ marginBottom: 12 }}>
              <span className="dot" style={{ background: STATUS_COLOR[conceptStatus(subject.mastery[selected.id], now)] }} />
              <span>{STATUS_LABEL[conceptStatus(subject.mastery[selected.id], now)]}</span>
              <span className="grow" />
              <span className="num">{displayMastery(subject.mastery[selected.id], now) ?? '–'}%</span>
            </div>
            {selected.prereqs.length > 0 && (
              <div className="hint" style={{ marginBottom: 10 }}>
                Needs: {selected.prereqs.map((p) => map.concepts.find((c) => c.id === p)?.title ?? p).join(', ')}
              </div>
            )}
            {selected.refs.length > 0 && (
              <div className="row wrap" style={{ marginBottom: 12, gap: 4 }}>
                {selected.refs.map((r, i) => (
                  <a key={i} className="cite" onClick={() => void api.sources.open(subject.id, r.tag, r.from)}>
                    {r.tag} p.{r.from}
                    {r.to > r.from ? `–${r.to}` : ''}
                  </a>
                ))}
              </div>
            )}
            <div className="row">
              <button className="btn primary sm" onClick={() => start('learn', [selected.id])}>
                Learn this
              </button>
              <button className="btn sm" onClick={() => start('practice', [selected.id])}>
                Practice
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ---------------- Sessions & exams lists ----------------

function Sessions({ subject, open }: { subject: Subject; open: (id: string) => void }) {
  const [list, setList] = useState<SessionSummary[] | null>(null)
  useEffect(() => {
    let alive = true
    const load = () => api.sessions.list(subject.id).then((l) => alive && setList(l))
    void load()
    const off = api.onEvent((ev) => ev.type === 'session' && ev.session.subjectId === subject.id && void load())
    return () => {
      alive = false
      off()
    }
  }, [subject.id])
  if (!list) return null
  if (!list.length) return <div className="empty"><h3>No sessions yet</h3>Start with Assess, Learn or Practice above.</div>
  const label = { learn: 'Lesson', assess: 'Assessment', practice: 'Practice' }
  return (
    <div className="card">
      {list.map((s) => (
        <div key={s.id} className="list-row click" onClick={() => open(s.id)}>
          <span className="badge" style={{ width: 82, justifyContent: 'center' }}>{label[s.kind]}</span>
          <div className="grow">
            <div>{s.title}</div>
            <div className="hint">
              {timeAgo(s.updatedAt)} · {s.questions} answered
            </div>
          </div>
          <button
            className="btn ghost sm icon"
            title="Delete session (mastery it produced is kept)"
            onClick={(e) => {
              e.stopPropagation()
              void api.sessions.delete(subject.id, s.id).then(() => setList(list.filter((x) => x.id !== s.id)))
            }}
          >
            <Trash2 size={13} />
          </button>
        </div>
      ))}
    </div>
  )
}

function Exams({ subject, open, create }: { subject: Subject; open: (id: string) => void; create: () => void }) {
  const [list, setList] = useState<Exam[] | null>(null)
  useEffect(() => {
    let alive = true
    const load = () => api.exams.list(subject.id).then((l) => alive && setList(l))
    void load()
    const off = api.onEvent((ev) => ev.type === 'exam' && ev.exam.subjectId === subject.id && void load())
    return () => {
      alive = false
      off()
    }
  }, [subject.id])
  if (!list) return null
  if (!list.length)
    return (
      <div className="empty">
        <h3>No mock exams yet</h3>
        <p>A timed exam across the topics you choose, graded with feedback. Results feed your mastery.</p>
        <button className="btn primary" disabled={!subject.map} onClick={create}>
          Create a mock exam
        </button>
      </div>
    )
  return (
    <div className="card">
      {list.map((e) => (
        <div key={e.id} className="list-row click" onClick={() => open(e.id)}>
          <GraduationCap size={16} className="faint" />
          <div className="grow">
            <div>{e.title}</div>
            <div className="hint">
              {timeAgo(e.createdAt)} · {e.questions.length} questions · {e.minutes} min
            </div>
          </div>
          {e.status === 'graded' && (
            <span className={`badge ${(e.score ?? 0) / (e.maxScore || 1) >= 0.7 ? 'green' : (e.score ?? 0) / (e.maxScore || 1) >= 0.4 ? 'amber' : 'red'}`}>
              {e.score}/{e.maxScore}
            </span>
          )}
          {e.status !== 'graded' && <span className="badge">{e.status}</span>}
        </div>
      ))}
    </div>
  )
}

// ---------------- Start session dialog ----------------

function StartSession(props: {
  subject: Subject
  kind: SessionKind
  initial: string[]
  onClose: () => void
  onStarted: (id: string) => void
}) {
  const { subject, kind } = props
  const [goal, setGoal] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set(props.initial))
  const [skipProbe, setSkipProbe] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const map = subject.map!
  const now = Date.now()
  const titles = { learn: 'Start a lesson', assess: 'Assess your knowledge', practice: 'Start practice' }
  const toggle = (id: string) => {
    const n = new Set(picked)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    setPicked(n)
  }
  const go = async () => {
    setBusy(true)
    setErr(null)
    try {
      const s = await api.sessions.start(subject.id, { kind, goal: goal.trim(), focusConceptIds: [...picked], skipProbe })
      props.onStarted(s.id)
    } catch (e) {
      setErr(errText(e))
      setBusy(false)
    }
  }
  const canGo = kind !== 'learn' || goal.trim() || picked.size > 0
  return (
    <Modal
      title={titles[kind]}
      onClose={props.onClose}
      wide
      footer={
        <>
          {err && <span className="hint grow" style={{ color: 'var(--red)' }}>{err}</span>}
          <button className="btn" onClick={props.onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!canGo || busy} onClick={go}>
            {busy ? <span className="spinner" /> : null} Start
          </button>
        </>
      }
    >
      {kind === 'assess' && (
        <p className="muted" style={{ marginTop: 0 }}>
          An adaptive quiz that binary-searches the edge of your knowledge across the subject, roughly 2-4 questions per topic.
          Pick topics to narrow it, or leave everything unselected to cover the whole map.
        </p>
      )}
      {kind !== 'assess' && (
        <div className="field">
          <label>{kind === 'learn' ? 'What do you want to understand?' : 'Anything specific? (optional)'}</label>
          <textarea
            className="textarea"
            rows={2}
            autoFocus
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder={
              kind === 'learn'
                ? 'e.g. Why the determinant measures volume, and how to use it in change of variables'
                : 'e.g. Exam-style problems, or a problem from my assignment'
            }
          />
        </div>
      )}
      <div className="label" style={{ marginBottom: 6 }}>
        {kind === 'assess' ? 'Topics' : kind === 'learn' ? 'Focus concepts (optional)' : 'Targets (optional; weakest are chosen otherwise)'}
      </div>
      <div style={{ maxHeight: 300, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px' }}>
        {map.topics.map((t) => {
          const cs = map.concepts.filter((c) => c.topicId === t.id)
          if (kind === 'assess') {
            const all = cs.every((c) => picked.has(c.id))
            return (
              <label key={t.id} className="row" style={{ padding: '4px 0' }}>
                <input
                  type="checkbox"
                  checked={all}
                  onChange={() => {
                    const n = new Set(picked)
                    cs.forEach((c) => (all ? n.delete(c.id) : n.add(c.id)))
                    setPicked(n)
                  }}
                />
                {t.title} <span className="faint">({cs.length})</span>
              </label>
            )
          }
          return (
            <div key={t.id} style={{ marginBottom: 8 }}>
              <div className="hint" style={{ marginBottom: 4 }}>{t.title}</div>
              {cs.map((c) => (
                <span
                  key={c.id}
                  className="concept-chip"
                  style={picked.has(c.id) ? { borderColor: 'var(--accent)', background: 'var(--accent-dim)' } : undefined}
                  onClick={() => toggle(c.id)}
                >
                  <span className="dot" style={{ background: STATUS_COLOR[conceptStatus(subject.mastery[c.id], now)] }} />
                  {c.title}
                </span>
              ))}
            </div>
          )
        })}
      </div>
      {kind === 'learn' && (
        <label className="row" style={{ marginTop: 12 }}>
          <input type="checkbox" checked={skipProbe} onChange={(e) => setSkipProbe(e.target.checked)} />
          <span>Skip the probe and plan from my current mastery</span>
        </label>
      )}
    </Modal>
  )
}

function EditSubject({ subject, onClose, onDeleted }: { subject: Subject; onClose: () => void; onDeleted: () => void }) {
  const [name, setName] = useState(subject.name)
  const [goal, setGoal] = useState(subject.goal)
  const [confirm, setConfirm] = useState(false)
  return (
    <Modal
      title="Subject settings"
      onClose={onClose}
      footer={
        <>
          <button
            className="btn danger"
            style={{ marginRight: 'auto' }}
            onClick={async () => {
              if (!confirm) return setConfirm(true)
              await api.subjects.delete(subject.id)
              onDeleted()
            }}
          >
            {confirm ? 'Click again to delete everything' : 'Delete subject'}
          </button>
          <button className="btn" onClick={() => void api.subjects.resetMastery(subject.id).then(onClose)}>
            Reset mastery
          </button>
          <button
            className="btn primary"
            onClick={async () => {
              await api.subjects.update(subject.id, { name, goal })
              onClose()
            }}
          >
            Save
          </button>
        </>
      }
    >
      <div className="field">
        <label>Name</label>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label>Goal</label>
        <textarea className="textarea" rows={3} value={goal} onChange={(e) => setGoal(e.target.value)} />
      </div>
    </Modal>
  )
}
