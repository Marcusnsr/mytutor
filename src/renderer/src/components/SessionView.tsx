import { useEffect, useMemo, useRef, useState } from 'react'
import DOMPurify from 'dompurify'
import { ArrowLeft, ArrowUp, ChevronRight, Eye, Volume2 } from 'lucide-react'
import type { Session, Settings, Subject, TItem } from '@shared/types'
import { conceptStatus, displayMastery } from '@shared/mastery'
import { api, errText } from '../api'
import { speak, stopSpeaking } from '../speech'
import { Markdown } from './Markdown'
import { Graph } from './Graph'
import { AutoTextarea, DictateField, IconStop, MicButton, STATUS_COLOR, timeAgo } from './ui'

type QItem = Extract<TItem, { kind: 'question' }>
type ChoiceItem = Extract<TItem, { kind: 'choice' }>
type ProblemItem = Extract<TItem, { kind: 'problem' }>

const KIND_LABEL = { learn: 'Lesson', assess: 'Assessment', practice: 'Practice' }
const PHASE_LABEL = { probe: 'Finding your level', teach: 'Teaching', practice: 'Practising', done: 'Done' }

export function SessionView(props: {
  subject: Subject
  session: Session
  activity: string | null
  settings: Settings
  onBack: () => void
}) {
  const { subject, session: s, activity } = props
  const cite = (tag: string, page: number) => void api.sources.open(subject.id, tag, page)
  const streamRef = useRef<HTMLDivElement>(null)
  const [stick, setStick] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const running = s.status === 'running'

  // Keep scrolled to the bottom while new content arrives, unless the user scrolled up.
  useEffect(() => {
    const el = streamRef.current
    if (el && stick) el.scrollTop = el.scrollHeight
  })
  const onScroll = () => {
    const el = streamRef.current
    if (el) setStick(el.scrollHeight - el.scrollTop - el.clientHeight < 80)
  }

  // Read new tutor messages aloud when enabled.
  const spokenRef = useRef(new Set<string>(s.items.map((i) => i.id)))
  useEffect(() => {
    if (!props.settings.speakReplies || running) return
    const fresh = s.items.filter((i) => i.kind === 'assistant' && !spokenRef.current.has(i.id))
    fresh.forEach((i) => spokenRef.current.add(i.id))
    const text = fresh.map((i) => (i.kind === 'assistant' ? i.text : '')).join('\n\n')
    if (text) speak(text)
  }, [s.items, running, props.settings.speakReplies])
  useEffect(() => () => stopSpeaking(), [])

  const act = async (fn: () => Promise<unknown>) => {
    setError(null)
    setStick(true)
    try {
      await fn()
    } catch (e) {
      setError(errText(e))
    }
  }

  const plan = [...s.items].reverse().find((i) => i.kind === 'plan') as Extract<TItem, { kind: 'plan' }> | undefined
  const activeProblem = s.items.find((i) => i.kind === 'problem' && i.pid === s.activeProblemId) as ProblemItem | undefined
  const lastProblem = [...s.items].reverse().find((i) => i.kind === 'problem') as ProblemItem | undefined
  const openQuestion = s.items.some((i) => (i.kind === 'question' && !i.answer) || (i.kind === 'choice' && !i.answer))

  return (
    <>
      <div className="titlebar drag">
        <button className="btn ghost icon no-drag" onClick={props.onBack} title="Back to subject">
          <ArrowLeft size={15} />
        </button>
        <h1>{s.title}</h1>
        <span className="badge">{KIND_LABEL[s.kind]}</span>
        {s.kind !== 'practice' && (
          <span className={`badge ${s.phase === 'probe' ? 'violet' : s.phase === 'teach' ? 'blue' : ''}`}>{PHASE_LABEL[s.phase]}</span>
        )}
        <div className="spacer" />
        <span className="faint num no-drag" title={s.engine === 'claude-code' ? 'Notional cost; billed to your Claude subscription' : 'Estimated API cost'}>
          {s.engine === 'claude-code' ? 'Subscription' : `$${s.usage.costUsd.toFixed(3)}`}
        </span>
        {running && (
          <button className="btn sm no-drag" onClick={() => void api.sessions.stop(s.id)}>
            <IconStop /> Stop
          </button>
        )}
      </div>
      <div className="session">
        <div className="transcript">
          <div className="stream" ref={streamRef} onScroll={onScroll}>
            <div className="stream-inner">
              {s.items.map((item) => (
                <Item key={item.id} item={item} subject={subject} session={s} onCite={cite} act={act} disabled={running} />
              ))}
              {running && (
                <div className="activity">
                  <span className="spinner" /> {activity ?? 'Thinking…'}
                </div>
              )}
              {error && <div className="notice error">{error}</div>}
            </div>
          </div>
          <Composer
            session={s}
            running={running}
            openQuestion={openQuestion}
            activeProblem={activeProblem}
            lastProblem={lastProblem}
            act={act}
          />
        </div>
        <Rail subject={subject} session={s} plan={plan} />
      </div>
    </>
  )
}

function Item(props: {
  item: TItem
  subject: Subject
  session: Session
  onCite: (tag: string, page: number) => void
  act: (fn: () => Promise<unknown>) => void
  disabled: boolean
}) {
  const { item, onCite } = props
  switch (item.kind) {
    case 'user':
      return <div className={`msg-user selectable ${item.label === 'action' ? 'action' : ''}`}>{item.text}</div>
    case 'assistant':
      return (
        <div className="msg-assistant">
          <Markdown text={item.text} onCite={onCite} />
          {!item.streaming && (
            <div className="msg-tools">
              <button className="btn ghost sm icon" title="Read aloud" onClick={() => speak(item.text)}>
                <Volume2 size={13} />
              </button>
            </div>
          )}
        </div>
      )
    case 'question':
      return <QuestionCard {...props} item={item} />
    case 'choice':
      return <ChoiceCard {...props} item={item} />
    case 'plan':
      return (
        <div className="card card-pad">
          <div className="section-title">Plan</div>
          <Markdown text={item.intro} onCite={onCite} />
          <div className="graph-wrap" style={{ marginTop: 12, maxHeight: 360 }}>
            <Graph compact nodes={item.nodes.map((n) => ({ id: n.id, label: n.title }))} edges={item.edges} />
          </div>
        </div>
      )
    case 'visual':
      return (
        <figure className="visual" style={{ margin: 0 }}>
          <div className="section-title" style={{ marginBottom: 8 }}>{item.title}</div>
          <div
            dangerouslySetInnerHTML={{
              __html: DOMPurify.sanitize(item.svg, { USE_PROFILES: { svg: true, svgFilters: true } })
            }}
          />
          {item.caption && (
            <figcaption className="muted" style={{ marginTop: 8, fontSize: 12.5 }}>
              <Markdown text={item.caption} onCite={onCite} />
            </figcaption>
          )}
        </figure>
      )
    case 'probe':
      return <ProbeCard item={item} subject={props.subject} />
    case 'problem':
      return <ProblemCard item={item} onCite={onCite} />
    case 'notice':
      return <div className={`notice ${item.tone === 'error' ? 'error' : ''}`}>{item.text}</div>
    default:
      return null
  }
}

const ROLE_BADGE = {
  probe: { label: 'Probe', cls: 'violet' },
  predict: { label: 'Predict', cls: 'amber' },
  check: { label: 'Check', cls: 'blue' }
} as const

function QuestionCard(props: {
  item: QItem
  session: Session
  onCite: (tag: string, page: number) => void
  act: (fn: () => Promise<unknown>) => void
  disabled: boolean
}) {
  const { item, onCite, session } = props
  const { spec, answer } = item
  const [open, setOpen] = useState(spec.role !== 'check' || !!answer)
  const [choice, setChoice] = useState<number | null>(null)
  const [text, setText] = useState('')
  const [thinking, setThinking] = useState('')
  const [reading, setReading] = useState('')
  const [confidence, setConfidence] = useState(60)
  const [showModel, setShowModel] = useState(false)
  const badge = ROLE_BADGE[spec.role]

  if (!open) {
    return (
      <button className="reveal-btn" onClick={() => setOpen(true)}>
        <Eye size={15} /> Check your understanding
        <span className="grow" />
        <ChevronRight size={15} />
      </button>
    )
  }

  const submit = (dontKnow = false) =>
    props.act(() =>
      api.sessions.answer(session.subjectId, session.id, item.id, {
        choice: spec.format === 'mcq' && !dontKnow ? (choice ?? undefined) : undefined,
        text: spec.format === 'open' && !dontKnow ? text : undefined,
        dontKnow,
        confidence: dontKnow ? undefined : confidence,
        thinking,
        thinkingWhileReading: spec.role === 'check' ? reading : undefined
      })
    )
  const canSubmit = spec.format === 'mcq' ? choice != null : text.trim().length > 0

  return (
    <div className="qcard">
      <div className="qcard-head">
        <span className={`badge ${badge.cls}`}>{badge.label}</span>
        <span className="faint mono">{item.qid}</span>
        <span className="grow" />
        {answer && spec.format === 'mcq' && (
          <span className={`badge ${answer.correct ? 'green' : 'red'}`}>{answer.dontKnow ? "Didn't know" : answer.correct ? 'Correct' : 'Incorrect'}</span>
        )}
        {answer && spec.format === 'open' && item.grade && (
          <span className={`badge ${item.grade.verdict === 'correct' ? 'green' : item.grade.verdict === 'partial' ? 'amber' : 'red'}`}>
            {item.grade.verdict[0].toUpperCase() + item.grade.verdict.slice(1)}
          </span>
        )}
      </div>
      <div className="qcard-body">
        <Markdown text={spec.question} onCite={onCite} />

        {spec.format === 'mcq' &&
          spec.options?.map((opt, i) => {
            let cls = ''
            if (answer) {
              if (i === spec.correctIndex) cls = 'correct'
              else if (i === answer.choice) cls = 'wrong'
            } else if (choice === i) cls = 'selected'
            return (
              <button key={i} className={`option ${cls}`} disabled={!!answer} onClick={() => setChoice(i)}>
                <span className="key">{String.fromCharCode(65 + i)}</span>
                <Markdown text={opt} className="grow" />
              </button>
            )
          })}

        {!answer && (
          <div style={{ marginTop: 14 }} className="col">
            {spec.format === 'open' && (
              <DictateField value={text} onChange={setText} placeholder="Your answer…" minRows={3} />
            )}
            {spec.role === 'check' && (
              <DictateField
                value={reading}
                onChange={setReading}
                placeholder="Thinking while reading (optional): questions or reactions you had while reading the teaching"
                minRows={1}
              />
            )}
            <DictateField
              value={thinking}
              onChange={setThinking}
              placeholder="Think out loud (optional, but it's the most useful thing you can give the tutor)"
              minRows={2}
            />
            <div className="row" style={{ marginTop: 2 }}>
              <span className="label" style={{ width: 80 }}>Confidence</span>
              <input
                type="range"
                className="slider grow"
                min={0}
                max={100}
                step={5}
                value={confidence}
                onChange={(e) => setConfidence(Number(e.target.value))}
              />
              <span className="num muted" style={{ width: 38, textAlign: 'right' }}>
                {confidence}%
              </span>
            </div>
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
              <button className="btn ghost" disabled={props.disabled} onClick={() => submit(true)}>
                I don't know
              </button>
              <button className="btn primary" disabled={!canSubmit || props.disabled} onClick={() => submit(false)}>
                Submit
              </button>
            </div>
          </div>
        )}

        {answer && (
          <>
            {spec.format === 'open' && !answer.dontKnow && (
              <div className="feedback selectable" style={{ borderLeftColor: 'var(--line-2)' }}>
                <div className="label">Your answer</div>
                <div style={{ whiteSpace: 'pre-wrap' }}>{answer.text}</div>
              </div>
            )}
            {(answer.thinking || answer.confidence != null) && (
              <div className="hint" style={{ marginTop: 8 }}>
                {answer.confidence != null && <>Confidence {answer.confidence}%</>}
                {answer.thinking && <> · Thinking: “{answer.thinking.slice(0, 220)}{answer.thinking.length > 220 ? '…' : ''}”</>}
              </div>
            )}
            {spec.format === 'mcq' && spec.explanation && (
              <div className={`feedback ${answer.correct ? 'good' : 'bad'}`}>
                <Markdown text={spec.explanation} onCite={onCite} />
              </div>
            )}
            {spec.format === 'open' && item.grade && (
              <div className={`feedback ${item.grade.verdict === 'correct' ? 'good' : item.grade.verdict === 'partial' ? 'partial' : 'bad'}`}>
                <Markdown text={item.grade.feedback} onCite={onCite} />
                {spec.modelAnswer && (
                  <div style={{ marginTop: 8 }}>
                    <button className="btn ghost sm" onClick={() => setShowModel(!showModel)}>
                      {showModel ? 'Hide' : 'Show'} model answer
                    </button>
                    {showModel && (
                      <div style={{ marginTop: 6 }}>
                        <Markdown text={spec.modelAnswer} onCite={onCite} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function ChoiceCard(props: {
  item: ChoiceItem
  session: Session
  onCite: (tag: string, page: number) => void
  act: (fn: () => Promise<unknown>) => void
  disabled: boolean
}) {
  const { item, session } = props
  const [other, setOther] = useState('')
  const reply = (r: string) => props.act(() => api.sessions.choice(session.subjectId, session.id, item.id, r))
  return (
    <div className="qcard">
      <div className="qcard-body" style={{ paddingTop: 14 }}>
        <Markdown text={item.question} onCite={props.onCite} />
        {item.answer ? (
          <div className="hint" style={{ marginTop: 8 }}>
            You replied: <span className="muted">{item.answer}</span>
          </div>
        ) : (
          <>
            <div className="col" style={{ gap: 0, marginTop: 4 }}>
              {item.options.map((o, i) => (
                <button key={i} className="option" disabled={props.disabled} onClick={() => reply(o)}>
                  <span className="key">{i + 1}</span>
                  <Markdown text={o} className="grow" />
                </button>
              ))}
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <div className="grow">
                <DictateField value={other} onChange={setOther} placeholder="Or say it in your own words…" minRows={1} />
              </div>
              <button className="btn" disabled={!other.trim() || props.disabled} onClick={() => reply(other.trim())}>
                Send
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function ProbeCard({ item, subject }: { item: Extract<TItem, { kind: 'probe' }>; subject: Subject }) {
  const title = (id: string) => subject.map?.concepts.find((c) => c.id === id)?.title ?? id
  const color = { solid: 'green', fragile: 'amber', gap: 'red', misconception: 'red', unknown: '' } as const
  return (
    <div className="card card-pad">
      <div className="section-title">Where you stand</div>
      <Markdown text={item.summary} />
      <div style={{ marginTop: 10 }}>
        {item.strands.map((st) => (
          <div key={st.conceptId} className="row" style={{ alignItems: 'flex-start', padding: '5px 0', borderTop: '1px solid var(--line)' }}>
            <span className={`badge ${color[st.level]}`} style={{ width: 92, justifyContent: 'center' }}>
              {st.level}
            </span>
            <div className="grow">
              <div>{title(st.conceptId)}</div>
              <div className="hint">{st.note}</div>
            </div>
          </div>
        ))}
      </div>
      <div className="hint" style={{ marginTop: 8 }}>Your dashboard has been updated with these starting levels.</div>
    </div>
  )
}

function ProblemCard({ item, onCite }: { item: ProblemItem; onCite: (t: string, p: number) => void }) {
  const done = !!item.outcome
  const outcome = {
    solved: ['green', 'Solved'],
    solved_with_hints: ['amber', 'Solved with hints'],
    not_solved: ['red', 'Not solved'],
    dismissed: ['', 'Dismissed']
  } as const
  return (
    <div className="qcard" style={!done ? { borderColor: 'rgba(91,157,255,0.35)' } : undefined}>
      <div className="qcard-head">
        <span className="badge blue">Problem</span>
        <span className="faint mono">{item.pid}</span>
        <span className="grow" />
        {item.outcome && <span className={`badge ${outcome[item.outcome][0]}`}>{outcome[item.outcome][1]}</span>}
      </div>
      <div className="qcard-body">
        <Markdown text={item.statement} onCite={onCite} />
        {done && (
          <div className="feedback">
            <div className="label" style={{ marginBottom: 4 }}>Model solution</div>
            <Markdown text={item.solution} onCite={onCite} />
          </div>
        )}
        {!done && <div className="hint" style={{ marginTop: 10 }}>Work below. Send your thinking in chunks; ask for a hint whenever you're stuck.</div>}
      </div>
    </div>
  )
}

function Composer(props: {
  session: Session
  running: boolean
  openQuestion: boolean
  activeProblem?: ProblemItem
  lastProblem?: ProblemItem
  act: (fn: () => Promise<unknown>) => void
}) {
  const { session: s, running } = props
  const [text, setText] = useState('')
  const send = () => {
    const t = text.trim()
    if (!t || running) return
    setText('')
    props.act(() => api.sessions.send(s.subjectId, s.id, t))
  }
  // ⌘D toggles dictation into the composer.
  const micWrap = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.metaKey && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        micWrap.current?.querySelector<HTMLButtonElement>('[data-mic]')?.click()
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  const practice = s.kind === 'practice'
  const placeholder = practice
    ? props.activeProblem
      ? 'Your working… (think out loud; ask for a hint any time)'
      : 'Ask about the last problem, or press Next problem'
    : props.openQuestion
      ? 'Answer the question above, or ask something here'
      : 'Ask a question or reply to the tutor'

  return (
    <div className="composer">
      <div className="composer-inner">
        {practice && !running && (
          <div className="row" style={{ marginBottom: 8, justifyContent: 'flex-end' }}>
            {props.activeProblem ? (
              <>
                <button className="btn sm" onClick={() => props.act(() => api.sessions.send(s.subjectId, s.id, 'I need a hint.'))}>
                  Hint
                </button>
                <button className="btn sm ghost" onClick={() => props.act(() => api.sessions.giveUp(s.subjectId, s.id))}>
                  Show solution
                </button>
              </>
            ) : (
              props.lastProblem?.outcome && (
                <button className="btn sm primary" onClick={() => props.act(() => api.sessions.next(s.subjectId, s.id))}>
                  Next problem
                </button>
              )
            )}
          </div>
        )}
        <div className="composer-box">
          <AutoTextarea
            value={text}
            onValue={setText}
            minRows={1}
            placeholder={placeholder}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send()
              }
            }}
          />
          <span ref={micWrap}>
            <MicButton size="md" onText={(t) => setText((v) => (v ? `${v.trimEnd()} ${t}` : t))} title="Dictate (⌘D)" />
          </span>
          <button className="btn primary icon" disabled={!text.trim() || running} onClick={send} title="Send (Enter)">
            <ArrowUp size={15} />
          </button>
        </div>
        <div className="hint" style={{ marginTop: 6, textAlign: 'center' }}>
          Enter to send · Shift+Enter for a new line · <span className="kbd">⌘D</span> dictate
        </div>
      </div>
    </div>
  )
}

function Rail({ subject, session, plan }: { subject: Subject; session: Session; plan?: Extract<TItem, { kind: 'plan' }> }) {
  const now = Date.now()
  const concepts = useMemo(() => {
    const ids = new Set<string>(session.focusConceptIds)
    for (const i of session.items) {
      if (i.kind === 'question' || i.kind === 'problem') for (const c of i.kind === 'question' ? i.spec.conceptIds : i.conceptIds) ids.add(c)
    }
    return [...ids].map((id) => subject.map?.concepts.find((c) => c.id === id)).filter(Boolean) as NonNullable<Subject['map']>['concepts']
  }, [session, subject])
  const answered = session.items.filter((i) => i.kind === 'question' && i.answer) as QItem[]
  const correct = answered.filter((q) => (q.spec.format === 'mcq' ? q.answer?.correct : q.grade?.verdict === 'correct')).length

  return (
    <div className="rail">
      {plan && (
        <>
          <div className="section-title">Lesson map</div>
          <div className="graph-wrap" style={{ marginBottom: 18 }}>
            <Graph
              compact
              nodes={plan.nodes.map((n) => ({
                id: n.id,
                label: n.title,
                emphasis: n.id === session.planPosition,
                color: n.conceptId ? STATUS_COLOR[conceptStatus(subject.mastery[n.conceptId], now)] : undefined
              }))}
              edges={plan.edges}
            />
          </div>
        </>
      )}
      <div className="section-title">This session</div>
      <div className="hint" style={{ marginBottom: 14 }}>
        {answered.length} question{answered.length === 1 ? '' : 's'} answered{answered.length ? ` · ${correct} fully correct` : ''}
        <br />
        Started {timeAgo(session.createdAt)}
      </div>
      {concepts.length > 0 && (
        <>
          <div className="section-title">Concepts touched</div>
          <div className="col" style={{ gap: 10 }}>
            {concepts.map((c) => {
              const m = displayMastery(subject.mastery[c.id], now)
              return (
                <div key={c.id}>
                  <div className="row" style={{ marginBottom: 4 }}>
                    <span className="dot" style={{ background: STATUS_COLOR[conceptStatus(subject.mastery[c.id], now)] }} />
                    <span className="grow" style={{ fontSize: 12.5 }}>{c.title}</span>
                    <span className="num faint" style={{ fontSize: 12 }}>{m == null ? '–' : `${m}%`}</span>
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
