import { useCallback, useEffect, useState } from 'react'
import { Plus, Settings as Gear } from 'lucide-react'
import type { Exam, Session, Settings, Subject, SubjectSummary } from '@shared/types'
import { api, errText } from './api'
import { configureVoice } from './speech'
import { SubjectView, type SubjectTab } from './components/SubjectView'
import { SessionView } from './components/SessionView'
import { ExamView } from './components/ExamView'
import { SettingsModal } from './components/SettingsModal'
import { ConnectModal, isConnected, useClaudeCodeStatus } from './components/ConnectModal'
import { Tour } from './components/Tour'
import logo from './assets/logo.png'
import { Modal, pctColor } from './components/ui'

type Route =
  | { view: 'home' }
  | { view: 'subject'; subjectId: string; tab: SubjectTab }
  | { view: 'session'; subjectId: string; sessionId: string }
  | { view: 'exam'; subjectId: string; examId: string }

export function App() {
  const [subjects, setSubjects] = useState<SubjectSummary[]>([])
  const [route, setRoute] = useState<Route>({ view: 'home' })
  const [subject, setSubject] = useState<Subject | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [exam, setExam] = useState<Exam | null>(null)
  const [activity, setActivity] = useState<Record<string, string | null>>({})
  const [settings, setSettings] = useState<Settings | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [showNew, setShowNew] = useState(false)
  const [showConnect, setShowConnect] = useState(false)
  const [showTour, setShowTour] = useState(false)
  const cc = useClaudeCodeStatus(showConnect || showTour)
  const connected = isConnected(settings, cc.status)
  const ccKnown = settings?.engine !== 'claude-code' || cc.status != null

  const subjectId = route.view === 'home' ? null : route.subjectId
  const loadSubjects = useCallback(() => void api.subjects.list().then(setSubjects), [])

  useEffect(() => {
    loadSubjects()
    void api.settings.get().then((s) => {
      setSettings(s)
      configureVoice(s.voiceName, s.speechRate)
      // First launch: the welcome tour (which includes connecting).
      if (!s.tourDone) setShowTour(true)
    })
  }, [loadSubjects])

  useEffect(() => {
    if (!subjectId) return setSubject(null)
    void api.subjects.get(subjectId).then(setSubject).catch(() => setRoute({ view: 'home' }))
  }, [subjectId])

  useEffect(() => {
    if (route.view !== 'session') return setSession(null)
    void api.sessions.get(route.subjectId, route.sessionId).then(setSession)
  }, [route])

  useEffect(() => {
    if (route.view !== 'exam') return setExam(null)
    void api.exams.list(route.subjectId).then((l) => setExam(l.find((e) => e.id === route.examId) ?? null))
  }, [route])

  // Live updates from the main process.
  useEffect(
    () =>
      api.onEvent((ev) => {
        if (ev.type === 'subjects-changed') loadSubjects()
        if (ev.type === 'subject') {
          setSubject((cur) => (cur && cur.id === ev.subject.id ? ev.subject : cur))
          loadSubjects()
        }
        if (ev.type === 'session') setSession((cur) => (cur && cur.id === ev.session.id ? ev.session : cur))
        if (ev.type === 'session-delta')
          setSession((cur) => {
            if (!cur || cur.id !== ev.sessionId) return cur
            return {
              ...cur,
              items: cur.items.map((i) => (i.id === ev.itemId && i.kind === 'assistant' ? { ...i, text: i.text + ev.text } : i))
            }
          })
        if (ev.type === 'session-activity') setActivity((a) => ({ ...a, [ev.sessionId]: ev.label }))
        if (ev.type === 'exam') setExam((cur) => (cur && cur.id === ev.exam.id ? ev.exam : cur))
      }),
    [loadSubjects]
  )

  const openSubject = (id: string, tab: SubjectTab = 'overview') => setRoute({ view: 'subject', subjectId: id, tab })

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-top drag" />
        <div className="sidebar-label">
          Subjects
          <button className="btn ghost sm icon no-drag" title="New subject" onClick={() => setShowNew(true)}>
            <Plus size={14} />
          </button>
        </div>
        <div className="sidebar-scroll" data-tour="subjects">
          {subjects.map((s) => (
            <button key={s.id} className={`side-item ${subjectId === s.id ? 'active' : ''}`} onClick={() => openSubject(s.id)}>
              <span className="dot" style={{ background: pctColor(s.overall) }} />
              <span className="grow">{s.name}</span>
              <span className="meta">{s.overall == null ? '' : `${s.overall}%`}</span>
            </button>
          ))}
          {subjects.length === 0 && <div className="hint" style={{ padding: '6px 10px' }}>No subjects yet.</div>}
        </div>
        <button className="side-item" data-tour="settings" onClick={() => setShowSettings(true)}>
          <Gear size={14} className="faint" />
          <span className="grow">Settings</span>
          {settings && ccKnown && <span className="meta">{!connected ? 'Not connected' : settings.engine === 'claude-code' ? 'Subscription' : 'API key'}</span>}
        </button>
      </aside>

      <main className="main">
        {settings && ccKnown && !connected && !showTour && (
          <div className="row" style={{ padding: '8px 20px', background: 'var(--amber-dim)', borderBottom: '1px solid var(--line)' }}>
            <span className="grow" style={{ color: 'var(--amber)' }}>
              {settings.engine === 'claude-code'
              ? 'Sign in with your Claude subscription to start learning. Until then the tutor can’t read your material or teach.'
              : 'Connect your Anthropic API key to start learning. Until then the tutor can’t read your material or teach.'}
            </span>
            <button className="btn sm" onClick={() => setShowConnect(true)}>
              Connect…
            </button>
          </div>
        )}
        {route.view === 'home' && <Home onNew={() => setShowNew(true)} hasSubjects={subjects.length > 0} />}
        {route.view === 'subject' && subject && (
          <SubjectView
            subject={subject}
            tab={route.tab}
            setTab={(tab) => setRoute({ ...route, tab })}
            openSession={(id) => setRoute({ view: 'session', subjectId: subject.id, sessionId: id })}
            openExam={(id) => setRoute({ view: 'exam', subjectId: subject.id, examId: id })}
            onDeleted={() => {
              setRoute({ view: 'home' })
              loadSubjects()
            }}
          />
        )}
        {route.view === 'session' && subject && session && settings && (
          <SessionView
            subject={subject}
            session={session}
            activity={activity[session.id] ?? null}
            settings={settings}
            onBack={() => openSubject(subject.id, 'overview')}
          />
        )}
        {route.view === 'exam' && subject && exam && (
          <ExamView subject={subject} exam={exam} onBack={() => openSubject(subject.id, 'exams')} />
        )}
      </main>

      {showSettings && settings && (
        <SettingsModal
          settings={settings}
          onChange={setSettings}
          onClose={() => setShowSettings(false)}
          onConnect={() => {
            setShowSettings(false)
            setShowConnect(true)
          }}
          onTour={() => {
            setShowSettings(false)
            setShowTour(true)
          }}
        />
      )}
      {showTour && settings && (
        <Tour
          ctx={{
            settings,
            subjects,
            setSettings,
            openSubject: (id, tab) => openSubject(id, tab),
            newSubject: () => setShowNew(true)
          }}
          onFinish={(skipped) => {
            setShowTour(false)
            void cc.refresh()
            if (skipped && !connected) setShowConnect(true)
          }}
        />
      )}
      {showConnect && settings && (
        <ConnectModal
          settings={settings!}
          onSettings={setSettings}
          onClose={() => {
            setShowConnect(false)
            void cc.refresh()
          }}
        />
      )}
      {showNew && (
        <NewSubject
          onClose={() => setShowNew(false)}
          onCreated={(s) => {
            setShowNew(false)
            loadSubjects()
            openSubject(s.id, 'sources')
          }}
        />
      )}
    </div>
  )
}

function Home({ onNew, hasSubjects }: { onNew: () => void; hasSubjects: boolean }) {
  return (
    <>
      <div className="titlebar drag" />
      <div className="content" style={{ display: 'grid', placeItems: 'center' }}>
        <div style={{ maxWidth: 440, textAlign: 'center', padding: 24 }}>
          <img src={logo} alt="" width={88} height={88} style={{ display: 'block', margin: '0 auto 12px' }} />
          <div style={{ fontSize: 22, fontWeight: 600, marginBottom: 8 }}>MyTutor</div>
          <p className="muted" style={{ marginTop: 0, lineHeight: 1.6 }}>
            A private tutor for your own material. It finds the edge of what you know, plans the shortest path to your goal,
            teaches one step at a time from your sources, and keeps testing until it sticks.
          </p>
          {!hasSubjects ? (
            <button className="btn primary" onClick={onNew} style={{ marginTop: 8 }}>
              <Plus size={14} /> Create your first subject
            </button>
          ) : (
            <p className="hint">Pick a subject in the sidebar, or create a new one.</p>
          )}
        </div>
      </div>
    </>
  )
}

function NewSubject({ onClose, onCreated }: { onClose: () => void; onCreated: (s: Subject) => void }) {
  const [name, setName] = useState('')
  const [goal, setGoal] = useState('')
  const [examDate, setExamDate] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const create = async () => {
    try {
      onCreated(await api.subjects.create({ name, goal, examDate: examDate || null }))
    } catch (e) {
      setErr(errText(e))
    }
  }
  return (
    <Modal
      title="New subject"
      onClose={onClose}
      footer={
        <>
          {err && <span className="hint grow" style={{ color: 'var(--red)' }}>{err}</span>}
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!name.trim()} onClick={create}>
            Create
          </button>
        </>
      }
    >
      <div className="field">
        <label>Subject</label>
        <input
          className="input"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && name.trim() && void create()}
          placeholder="e.g. Linear Algebra, Organic Chemistry, Microeconomics"
        />
      </div>
      <div className="field">
        <label>What do you want to achieve?</label>
        <textarea
          className="textarea"
          rows={3}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder="e.g. Pass the final exam in January, with a real understanding of proofs rather than memorised steps."
        />
        <span className="hint">The tutor uses this to decide what matters. Without sources, it builds the subject from this alone.</span>
      </div>
      <div className="field">
        <label>Exam date (optional)</label>
        <input className="input" type="date" style={{ width: 180 }} value={examDate} onChange={(e) => setExamDate(e.target.value)} />
      </div>
    </Modal>
  )
}
