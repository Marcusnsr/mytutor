import { useCallback, useEffect, useState } from 'react'
import { Check, ExternalLink, Terminal } from 'lucide-react'
import type { Settings } from '@shared/types'
import { api, errText, type ClaudeCodeStatus } from '../api'
import { Modal } from './ui'

const CONSOLE_KEYS = 'https://console.anthropic.com/settings/keys'

/** Is the app ready to talk to Claude with the current settings? */
export function isConnected(settings: Settings | null, cc: ClaudeCodeStatus | null) {
  if (!settings) return false
  return settings.engine === 'claude-code' ? !!cc?.loggedIn : settings.hasApiKey
}

/** Poll Claude Code's install/login state (used while the user is setting it up). */
export function useClaudeCodeStatus(poll: boolean) {
  const [status, setStatus] = useState<ClaudeCodeStatus | null>(null)
  const refresh = useCallback(() => api.claudeCode.status().then(setStatus).catch(() => undefined), [])
  useEffect(() => {
    void refresh()
    if (!poll) return
    const t = setInterval(() => void refresh(), 2500)
    return () => clearInterval(t)
  }, [poll, refresh])
  return { status, refresh }
}

const planName = (p?: string) => (p ? p[0].toUpperCase() + p.slice(1) : 'Claude')

/** Connect with an Anthropic API key. Developer mode also offers the locally installed Claude Code. */
export function ConnectPanel(props: { settings: Settings; onSettings: (s: Settings) => void }) {
  const { settings } = props
  const showSubscription = settings.developerMode
  const [mode, setMode] = useState<'subscription' | 'api'>(showSubscription && settings.engine === 'claude-code' ? 'subscription' : 'api')
  const { status, refresh } = useClaudeCodeStatus(mode === 'subscription')
  const [err, setErr] = useState<string | null>(null)
  const [opened, setOpened] = useState(false)

  // Once Claude Code is signed in, make it the engine.
  useEffect(() => {
    if (mode === 'subscription' && status?.loggedIn && settings.engine !== 'claude-code') {
      void api.settings.update({ engine: 'claude-code' }).then(props.onSettings)
    }
  }, [mode, status?.loggedIn, settings.engine, props])

  const setup = async () => {
    setErr(null)
    try {
      await api.claudeCode.setup()
      setOpened(true)
    } catch (e) {
      setErr(errText(e))
    }
  }

  return (
    <div>
      {showSubscription && (
        <div className="tabs" style={{ display: 'inline-flex', marginBottom: 14 }}>
          <button className={`tab ${mode === 'subscription' ? 'active' : ''}`} onClick={() => setMode('subscription')}>
            Claude subscription
          </button>
          <button className={`tab ${mode === 'api' ? 'active' : ''}`} onClick={() => setMode('api')}>
            API key
          </button>
        </div>
      )}

      {mode === 'subscription' ? (
        <div>
          <p className="muted" style={{ marginTop: 0 }}>
            Use the Claude plan you already pay for (Pro, Max, Team…). MyTutor runs through Claude Code on this Mac, signed in
            to <i>your</i> account, and counts toward your plan's usage limits. No extra cost. (The free Claude plan doesn't
            include Claude Code.)
          </p>
          <div className="card" style={{ padding: '12px 14px', background: 'var(--bg-sunk)' }}>
            {!status ? (
              <div className="row">
                <span className="spinner" /> Checking this Mac…
              </div>
            ) : status.loggedIn ? (
              <div className="row">
                <span className="badge green">
                  <Check size={12} />
                </span>
                <span className="grow">
                  Connected to your Claude {planName(status.plan)} plan
                  {status.authMethod && status.authMethod !== 'claude.ai' ? ' (Console account)' : ''}.
                </span>
              </div>
            ) : (
              <div className="col">
                <div className="row">
                  <span className="dot" style={{ background: 'var(--amber)' }} />
                  <span className="grow">
                    {status.installed ? 'Claude Code is installed, but not signed in.' : 'Claude Code is not installed yet.'}
                  </span>
                </div>
                <div className="row">
                  <button className="btn primary" onClick={setup}>
                    <Terminal size={14} /> {status.installed ? 'Sign in to Claude' : 'Install and sign in'}
                  </button>
                  <button className="btn ghost" onClick={() => void refresh()}>
                    Check again
                  </button>
                </div>
                <div className="hint">
                  {opened
                    ? 'A Terminal window opened. Follow it: your browser opens to sign in. This screen turns green by itself once you are signed in.'
                    : status.installed
                      ? 'Opens Terminal and your browser to sign in to your Claude account.'
                      : 'Opens Terminal, installs Claude Code with the official installer from claude.ai, then opens your browser to sign in.'}
                </div>
              </div>
            )}
          </div>
          {err && <div className="hint" style={{ marginTop: 8, color: 'var(--red)' }}>{err}</div>}
        </div>
      ) : (
        <ApiKeyForm
          onConnected={(s) => {
            void api.settings.update({ engine: 'api' }).then(props.onSettings)
            props.onSettings({ ...s, engine: 'api' })
          }}
        />
      )}
    </div>
  )
}

/** Paste-and-verify form for an Anthropic API key (pay-as-you-go). */
export function ApiKeyForm({ onConnected }: { onConnected: (s: Settings) => void }) {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const looksLikeKey = /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key.trim())

  const connect = async () => {
    setBusy(true)
    setErr(null)
    try {
      const r = await api.settings.connectApiKey(key.trim())
      if (r.ok) onConnected(r.settings)
      else setErr(r.error)
    } catch (e) {
      setErr(errText(e))
    }
    setBusy(false)
  }

  return (
    <div>
      <p className="muted" style={{ marginTop: 0 }}>
        MyTutor uses your own Anthropic API key, and you pay per use. Each session shows an estimated cost.
      </p>
      <ol style={{ paddingLeft: 18, margin: '0 0 14px', lineHeight: 1.7 }}>
        <li>
          Open the Anthropic Console, sign in, and add some credit under Billing.{' '}
          <a href={CONSOLE_KEYS} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>
            Open Console <ExternalLink size={11} style={{ verticalAlign: -1 }} />
          </a>
        </li>
        <li>
          Click <b>Create Key</b>, name it "MyTutor", copy it, and paste it here.
        </li>
      </ol>
      <div className="row">
        <input
          className="input mono"
          type="password"
          placeholder="sk-ant-…"
          value={key}
          onChange={(e) => {
            setKey(e.target.value)
            setErr(null)
          }}
          onKeyDown={(e) => e.key === 'Enter' && looksLikeKey && void connect()}
        />
        <button className="btn primary" disabled={!looksLikeKey || busy} onClick={connect}>
          {busy && <span className="spinner" />} Connect
        </button>
      </div>
      {key.trim() && !looksLikeKey && <div className="hint" style={{ marginTop: 6 }}>Anthropic API keys start with "sk-ant-".</div>}
      {err && <div className="hint" style={{ marginTop: 6, color: 'var(--red)' }}>{err}</div>}
      <div className="hint" style={{ marginTop: 10 }}>The key is checked with Anthropic (free), then stored encrypted in your macOS keychain.</div>
    </div>
  )
}

export function ConnectModal(props: { settings: Settings; onSettings: (s: Settings) => void; onClose: () => void }) {
  return (
    <Modal
      title="Connect MyTutor to Claude"
      onClose={props.onClose}
      footer={
        <button className="btn" onClick={props.onClose}>
          Done
        </button>
      }
    >
      <ConnectPanel settings={props.settings} onSettings={props.onSettings} />
    </Modal>
  )
}
