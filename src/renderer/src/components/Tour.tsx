import { useCallback, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  BookOpen,
  Brain,
  Check,
  FileText,
  GraduationCap,
  Gauge,
  Mic,
  Network,
  Quote,
  SlidersHorizontal,
  Target
} from 'lucide-react'
import type { Settings, SubjectSummary } from '@shared/types'
import { api, errText } from '../api'
import type { SubjectTab } from './SubjectView'
import { ConnectPanel } from './ConnectModal'
import logo from '../assets/logo.png'

export interface TourContext {
  settings: Settings
  subjects: SubjectSummary[]
  setSettings: (s: Settings) => void
  openSubject: (id: string, tab: SubjectTab) => void
  newSubject: () => void
}

interface Step {
  id: string
  /** data-tour attribute of the element to highlight; omitted = centred card. */
  target?: string
  title: string
  body: ReactNode
  /** Navigation to run when the step opens (e.g. switch tab). */
  enter?: () => void
  /** Hide the default Back/Next buttons (the body has its own). */
  customNav?: boolean
  wide?: boolean
}

const PAD = 6

export function Tour(props: { ctx: TourContext; onFinish: (skipped: boolean) => void }) {
  const { ctx } = props
  const [i, setI] = useState(0)
  const [subjectId, setSubjectId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const finish = useCallback(
    (skipped: boolean) => {
      void api.settings.update({ tourDone: true }).then(ctx.setSettings)
      props.onFinish(skipped)
    },
    [ctx.setSettings, props]
  )

  const useSubject = (id: string) => {
    setSubjectId(id)
    ctx.openSubject(id, 'overview')
    setI((x) => x + 1)
  }

  const addSample = async () => {
    setBusy(true)
    setErr(null)
    try {
      const s = await api.subjects.createSample()
      useSubject(s.id)
    } catch (e) {
      setErr(errText(e))
    }
    setBusy(false)
  }

  const go = (tab: SubjectTab) => () => subjectId && ctx.openSubject(subjectId, tab)
  const existingSample = ctx.subjects.find((x) => x.name === 'Probability (sample)')
  const ownSubject = ctx.subjects.find((x) => x !== existingSample)

  const steps: Step[] = [
    {
      id: 'welcome',
      title: 'Welcome to MyTutor',
      customNav: true,
      body: (
        <>
          <img src={logo} alt="" width={64} height={64} style={{ display: 'block', margin: '0 0 12px -4px' }} />
          <p>
            A private tutor for your own study material. It finds the edge of what you already know, plans the shortest path
            to your goal, and teaches one step at a time from your sources, checking that every step lands.
          </p>
          <p className="muted">Want a two-minute tour? It also gets you connected and set up with a sample subject to explore.</p>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 18 }}>
            <button className="btn ghost" onClick={() => finish(true)}>
              Skip
            </button>
            <button className="btn primary" autoFocus onClick={() => setI(1)}>
              Show me around <ArrowRight size={14} />
            </button>
          </div>
        </>
      )
    },
    {
      id: 'loop',
      title: 'How it works',
      wide: true,
      body: (
        <>
          <div className="tour-loop">
            {[
              [FileText, 'Add material', 'PDFs, notes, photos'],
              [Network, 'Concept map', 'topics and prerequisites'],
              [Target, 'Assess', 'find your edge'],
              [BookOpen, 'Learn', 'step by step'],
              [GraduationCap, 'Practice & exams', 'make it stick'],
              [Gauge, 'Dashboard', 'mastery per topic']
            ].map(([Icon, title, sub], n, arr) => {
              const I = Icon as typeof FileText
              return (
                <div key={n} className="tour-loop-item">
                  <I size={18} />
                  <div style={{ fontWeight: 500, marginTop: 6 }}>{title as string}</div>
                  <div className="hint">{sub as string}</div>
                  {n < arr.length - 1 && <ArrowRight size={12} className="tour-loop-arrow" />}
                </div>
              )
            })}
          </div>
          <p className="muted" style={{ marginBottom: 0 }}>
            Every answer you give updates your mastery, so the dashboard always shows what you actually know, and the tutor
            always teaches from your edge, not from page one.
          </p>
        </>
      )
    },
    {
      id: 'connect',
      title: 'Connect to Claude',
      wide: true,
      body: (
        <>
          <p className="muted" style={{ marginTop: 0 }}>
            The tutor runs on Claude. The easiest way: use the Claude subscription you already have. You can also skip this
            and explore first.
          </p>
          <ConnectPanel settings={ctx.settings} onSettings={ctx.setSettings} />
        </>
      )
    },
    {
      id: 'subject',
      title: 'Your first subject',
      customNav: true,
      body: (
        <>
          <p style={{ marginTop: 0 }}>
            A subject is one course or topic: its material, concept map, sessions and progress. The easiest way to look around
            is the <b>sample subject</b>: a short lecture on probability with its concept map already built. Exploring it costs
            nothing; lessons and quizzes use Claude.
          </p>
          {err && <div className="hint" style={{ color: 'var(--red)' }}>{err}</div>}
          <div className="col" style={{ marginTop: 14 }}>
            {existingSample ? (
              <button className="btn primary" onClick={() => useSubject(existingSample.id)} style={{ justifyContent: 'center' }}>
                Continue the tour with the sample subject
              </button>
            ) : (
              <button className="btn primary" disabled={busy} onClick={addSample} style={{ justifyContent: 'center' }}>
                {busy && <span className="spinner" />} Add the sample subject and continue the tour
              </button>
            )}
            {ctx.subjects.some((x) => x !== existingSample) && (
              <button className="btn" onClick={() => useSubject(ownSubject!.id)} style={{ justifyContent: 'center' }}>
                Continue the tour with “{ownSubject!.name}”
              </button>
            )}
            <button
              className="btn ghost"
              onClick={() => {
                finish(false)
                ctx.newSubject()
              }}
              style={{ justifyContent: 'center' }}
            >
              Skip the rest and create my own subject
            </button>
          </div>
          <div className="row" style={{ marginTop: 14 }}>
            <button className="btn ghost sm" onClick={() => setI(i - 1)}>
              Back
            </button>
          </div>
        </>
      )
    },
    {
      id: 'subjects',
      target: 'subjects',
      title: 'Subjects',
      body: 'Each subject has its own material and progress. The number is your overall mastery; the dot turns from red to green as it grows.'
    },
    {
      id: 'tabs',
      target: 'tabs',
      enter: go('overview'),
      title: 'Five views per subject',
      body: (
        <>
          <b>Overview</b> is your dashboard. <b>Sources</b> holds your material. <b>Concept map</b> shows how the ideas depend
          on each other. <b>Sessions</b> and <b>Exams</b> keep everything you've done.
        </>
      )
    },
    {
      id: 'dashboard',
      target: 'dashboard',
      enter: go('overview'),
      title: 'Your dashboard',
      body: (
        <>
          Overall mastery, broken down into mastered, learning, <i>due for review</i> (known, but fading) and gaps. Below it, every
          topic with its own bar: click one to see its concepts. On the right: what to learn next, what to review, and a day-by-day
          study plan. Set an exam date and the plan fits itself to it.
        </>
      )
    },
    {
      id: 'sources',
      target: 'sources',
      enter: go('sources'),
      title: 'Add your material',
      body: (
        <>
          Drop in PDFs, photos of handwritten notes or slides, or text files. They're copied into MyTutor and stay on your Mac. After
          adding material, press <b>Build concept map</b> (or <b>Rebuild</b>) so the tutor maps the subject from it.
        </>
      )
    },
    {
      id: 'map',
      target: 'map',
      enter: go('map'),
      title: 'The concept map',
      body: (
        <>
          The tutor's picture of the subject: arrows point from a prerequisite to what builds on it, and colours show your mastery.
          Click any concept to see where your sources cover it, or to start a lesson on exactly that.
        </>
      )
    },
    {
      id: 'actions',
      target: 'actions',
      enter: go('overview'),
      title: 'Four ways to study',
      body: (
        <>
          <b>Assess</b>: a quick adaptive quiz that finds where your knowledge ends. Start here. <b>Learn</b>: a lesson toward a
          goal you choose. <b>Practice</b>: problems that make what you learned usable. <b>Mock exam</b>: timed, graded with
          feedback.
        </>
      )
    },
    {
      id: 'settings',
      target: 'settings',
      title: 'Settings',
      body: (
        <>
          Connect or change your Claude account, pick the model, download the free on-device dictation model, and choose a voice for
          read-aloud. You can replay this tour from here too.
        </>
      )
    },
    {
      id: 'lesson',
      title: 'Inside a lesson',
      wide: true,
      customNav: true,
      body: (
        <>
          <div className="tour-tips">
            {[
              [Brain, 'Think out loud', 'Every question has a thinking field. Type or dictate your reasoning, messy is fine. It is the most useful thing you can give the tutor.'],
              [SlidersHorizontal, 'Say how sure you are', 'The confidence slider tells the tutor whether a right answer was solid or a lucky guess.'],
              [Target, 'Predict, then check', 'Before a step the tutor asks you to predict; after it, a check (behind a button, so you read first).'],
              [Quote, 'Citations', 'Yellow tags like S1 p.12 open your own material at that page.'],
              [Mic, 'Dictation', 'Press ⌘D or the mic. Speech is transcribed on your Mac (download the model in Settings first).']
            ].map(([Icon, t, d], n) => {
              const I = Icon as typeof Brain
              return (
                <div key={n} className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
                  <I size={17} style={{ marginTop: 2, flex: 'none', color: 'var(--accent)' }} />
                  <div>
                    <div style={{ fontWeight: 500 }}>{t as string}</div>
                    <div className="hint">{d as string}</div>
                  </div>
                </div>
              )
            })}
          </div>
          <p className="muted">
            Good first move: press <b>Assess</b> (top right) to find out where you stand. It takes a few minutes.
          </p>
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 14 }}>
            <button className="btn ghost" onClick={() => setI(i - 1)}>
              Back
            </button>
            <button className="btn primary" autoFocus onClick={() => finish(false)}>
              Finish
            </button>
          </div>
        </>
      )
    }
  ]

  const step = steps[i]
  useEffect(() => {
    step.enter?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i])

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish(true)
      const typing = (e.target as HTMLElement)?.tagName === 'INPUT'
      if (typing || step.customNav) return
      if (e.key === 'ArrowRight' && i < steps.length - 1) setI(i + 1)
      if (e.key === 'ArrowLeft' && i > 0) setI(i - 1)
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  })

  const rect = useTargetRect(step.target)
  const total = steps.length
  const nav = !step.customNav && (
    <div className="row" style={{ marginTop: 16 }}>
      <span className="hint num grow">
        {i + 1} of {total}
      </span>
      <button className="btn ghost sm" onClick={() => finish(true)}>
        End tour
      </button>
      {i > 0 && (
        <button className="btn sm" onClick={() => setI(i - 1)}>
          Back
        </button>
      )}
      <button className="btn primary sm" autoFocus onClick={() => setI(i + 1)}>
        Next
      </button>
    </div>
  )

  const card = (
    <div className={`tour-card ${step.wide ? 'wide' : ''}`} style={rect ? tooltipPos(rect, step.wide) : undefined}>
      <div className="tour-title">{step.title}</div>
      <div className="tour-body">{step.body}</div>
      {nav}
    </div>
  )

  if (step.target && rect) {
    return (
      <div className="tour-layer">
        <div
          className="tour-spot"
          style={{ left: rect.left - PAD, top: rect.top - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 }}
        />
        {card}
      </div>
    )
  }
  return <div className="tour-layer dim tour-center">{card}</div>
}

/** Track the on-screen rectangle of a [data-tour] element (it may appear after a tab switch). */
function useTargetRect(target?: string) {
  const [rect, setRect] = useState<DOMRect | null>(null)
  useLayoutEffect(() => {
    setRect(null)
    if (!target) return
    let raf = 0
    const measure = () => {
      const el = document.querySelector(`[data-tour="${target}"]`)
      const r = el?.getBoundingClientRect() ?? null
      setRect((prev) =>
        r && (!prev || prev.top !== r.top || prev.left !== r.left || prev.width !== r.width || prev.height !== r.height) ? r : prev
      )
    }
    const tick = () => {
      measure()
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [target])
  return rect
}

function tooltipPos(r: DOMRect, wide?: boolean): React.CSSProperties {
  const w = wide ? 660 : 340
  const vw = window.innerWidth
  const vh = window.innerHeight
  // Tall, narrow targets on the left (the sidebar): put the card to the right.
  if (r.left < 260 && r.width < 300) {
    return { position: 'fixed', left: r.right + 20, top: Math.min(Math.max(16, r.top), vh - 260), width: w }
  }
  const left = Math.min(Math.max(16, r.left + r.width / 2 - w / 2), vw - w - 16)
  if (r.bottom + 240 < vh) return { position: 'fixed', left, top: r.bottom + 16, width: w }
  if (r.top - 240 > 0) return { position: 'fixed', left, bottom: vh - r.top + 16, width: w }
  // Huge targets (e.g. the whole dashboard): float inside, bottom-right.
  return { position: 'fixed', left: Math.max(16, r.left + 24), bottom: 32, width: w }
}
