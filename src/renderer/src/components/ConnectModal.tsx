import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import type { Settings } from '@shared/types'
import { api, errText } from '../api'
import { Modal } from './ui'

const CONSOLE_KEYS = 'https://console.anthropic.com/settings/keys'

/** First-run setup: each person connects their own Anthropic API key. */
export function ConnectModal(props: { onConnected: (s: Settings) => void; onClose: () => void }) {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const connect = async () => {
    setBusy(true)
    setErr(null)
    try {
      const r = await api.settings.connectApiKey(key.trim())
      if (r.ok) props.onConnected(r.settings)
      else setErr(r.error)
    } catch (e) {
      setErr(errText(e))
    }
    setBusy(false)
  }

  const looksLikeKey = /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key.trim())

  return (
    <Modal
      title="Connect MyTutor to Claude"
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>
            Later
          </button>
          <button className="btn primary" disabled={!looksLikeKey || busy} onClick={connect}>
            {busy && <span className="spinner" />} Connect
          </button>
        </>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>
        MyTutor's tutor runs on Claude. You connect your own Anthropic account, so you only pay for what you use and your
        material goes straight from this Mac to Anthropic, never through anyone else.
      </p>
      <ol style={{ paddingLeft: 18, margin: '0 0 16px', lineHeight: 1.7 }}>
        <li>
          Open the Anthropic Console, sign in or create an account, and add some credit under Billing.{' '}
          <a href={CONSOLE_KEYS} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>
            Open Console <ExternalLink size={11} style={{ verticalAlign: -1 }} />
          </a>
        </li>
        <li>
          Click <b>Create Key</b>, name it "MyTutor", and copy it.
        </li>
        <li>Paste it below.</li>
      </ol>
      <div className="field">
        <label>API key</label>
        <input
          className="input mono"
          type="password"
          autoFocus
          placeholder="sk-ant-…"
          value={key}
          onChange={(e) => {
            setKey(e.target.value)
            setErr(null)
          }}
          onKeyDown={(e) => e.key === 'Enter' && looksLikeKey && void connect()}
        />
        {key.trim() && !looksLikeKey && <span className="hint">Anthropic API keys start with "sk-ant-".</span>}
        {err && <span className="hint" style={{ color: 'var(--red)' }}>{err}</span>}
      </div>
      <div className="hint">
        The key is checked with Anthropic (free), then stored encrypted in your macOS keychain. Each session shows an estimated
        cost; you can switch the tutor to a cheaper model in Settings.
      </div>
    </Modal>
  )
}
