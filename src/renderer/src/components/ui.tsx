import { useEffect, useRef, type ReactNode } from 'react'
import { Mic, Square } from 'lucide-react'
import type { ConceptStatus } from '@shared/mastery'
import { useDictation } from '../speech'

export const STATUS_COLOR: Record<ConceptStatus, string> = {
  mastered: 'var(--green)',
  learning: 'var(--accent)',
  review: 'var(--amber)',
  gap: 'var(--red)',
  unassessed: 'rgba(255,255,255,0.18)'
}
export const STATUS_LABEL: Record<ConceptStatus, string> = {
  mastered: 'Mastered',
  learning: 'Learning',
  review: 'Due for review',
  gap: 'Gap',
  unassessed: 'Not assessed'
}

export function Modal(props: {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [props])
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className={`modal ${props.wide ? 'wide' : ''}`}>
        <div className="modal-head">
          <h2>{props.title}</h2>
        </div>
        <div className="modal-body">{props.children}</div>
        {props.footer && <div className="modal-foot">{props.footer}</div>}
      </div>
    </div>
  )
}

/** Mic toggle that appends transcribed speech to a field. */
export function MicButton({ onText, size = 'sm', title }: { onText: (t: string) => void; size?: 'sm' | 'md'; title?: string }) {
  const d = useDictation(onText)
  return (
    <span className="row" style={{ gap: 6 }}>
      {d.error && (
        <span className="hint" style={{ color: 'var(--red)', maxWidth: 260 }} title={d.error}>
          {d.error.length > 60 ? d.error.slice(0, 60) + '…' : d.error}
        </span>
      )}
      {d.state === 'transcribing' && <span className="spinner" title="Transcribing locally…" />}
      {d.state === 'downloading' && (
        <span className="hint num" title="Downloading the on-device speech model (one time)">
          Getting speech model… {Math.round(d.progress * 100)}%
        </span>
      )}
      <button
        type="button"
        className={`btn ghost icon ${size === 'sm' ? 'sm' : ''}`}
        title={title ?? (d.state === 'recording' ? 'Stop dictation' : 'Dictate (local Whisper)')}
        onClick={d.toggle}
        disabled={d.state === 'transcribing' || d.state === 'downloading'}
        data-mic
      >
        {d.state === 'recording' ? <span className="rec" /> : <Mic size={size === 'sm' ? 14 : 16} />}
      </button>
    </span>
  )
}

/** Textarea that grows with its content. */
export function AutoTextarea(
  props: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { minRows?: number; onValue: (v: string) => void; value: string }
) {
  const { minRows = 2, onValue, ...rest } = props
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight + 2, 320)}px`
  }, [props.value])
  return <textarea ref={ref} rows={minRows} {...rest} onChange={(e) => onValue(e.target.value)} />
}

/** A field with a mic that appends dictated text. */
export function DictateField(props: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  minRows?: number
  autoFocus?: boolean
}) {
  return (
    <div style={{ position: 'relative' }}>
      <AutoTextarea
        className="textarea"
        value={props.value}
        onValue={props.onChange}
        placeholder={props.placeholder}
        minRows={props.minRows ?? 2}
        autoFocus={props.autoFocus}
        style={{ paddingRight: 36 }}
      />
      <div style={{ position: 'absolute', right: 4, top: 4 }}>
        <MicButton onText={(t) => props.onChange(props.value ? `${props.value.trimEnd()} ${t}` : t)} />
      </div>
    </div>
  )
}

export function Bar({ value, color = 'var(--accent)' }: { value: number | null; color?: string }) {
  return (
    <div className="bar">
      <span style={{ width: `${Math.max(0, Math.min(100, value ?? 0))}%`, background: color }} />
    </div>
  )
}

export function pctColor(v: number | null) {
  if (v == null) return 'rgba(255,255,255,0.2)'
  if (v >= 85) return 'var(--green)'
  if (v >= 50) return 'var(--accent)'
  if (v >= 25) return 'var(--amber)'
  return 'var(--red)'
}

export function timeAgo(ts: number) {
  const s = (Date.now() - ts) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  const d = Math.floor(s / 86400)
  if (d < 7) return `${d} d ago`
  return new Date(ts).toLocaleDateString()
}

export function IconStop() {
  return <Square size={11} fill="currentColor" />
}
