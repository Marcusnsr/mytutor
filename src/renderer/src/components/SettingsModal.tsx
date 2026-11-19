import { useEffect, useState } from 'react'
import type { Settings } from '@shared/types'
import { api, errText, type Status } from '../api'
import { configureVoice, englishVoices, speak } from '../speech'
import { Modal } from './ui'

export function SettingsModal(props: {
  settings: Settings
  onChange: (s: Settings) => void
  onClose: () => void
  onConnect: () => void
}) {
  const { settings: s } = props
  const [status, setStatus] = useState<Status | null>(null)
  const [test, setTest] = useState<{ busy: boolean; msg?: string; ok?: boolean }>({ busy: false })
  const [dl, setDl] = useState<Record<string, number>>({})
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(englishVoices())

  useEffect(() => {
    void api.settings.status().then(setStatus)
    const off = api.whisper.onProgress((p) => setDl((d) => ({ ...d, [p.file]: p.frac })))
    const v = () => setVoices(englishVoices())
    speechSynthesis.addEventListener('voiceschanged', v)
    return () => {
      off()
      speechSynthesis.removeEventListener('voiceschanged', v)
    }
  }, [])

  const set = async (patch: Partial<Settings>) => {
    const next = await api.settings.update(patch)
    props.onChange(next)
    configureVoice(next.voiceName, next.speechRate)
  }

  return (
    <Modal title="Settings" onClose={props.onClose} wide footer={<button className="btn primary" onClick={props.onClose}>Done</button>}>
      <div className="section-title">Claude connection</div>
      {s.engine === 'claude-code' ? (
        <div className="hint" style={{ marginBottom: 4 }}>
          Using your local Claude Code (developer mode). Switch back under Developer options below.
        </div>
      ) : (
        <div className="col">
          <div className="row">
            <span className="dot" style={{ background: s.hasApiKey ? 'var(--green)' : 'var(--red)' }} />
            <span className="grow">{s.hasApiKey ? 'Connected with your Anthropic API key' : 'Not connected'}</span>
            <button className="btn" onClick={props.onConnect}>
              {s.hasApiKey ? 'Replace key…' : 'Connect…'}
            </button>
            {s.hasApiKey && (
              <button className="btn ghost" onClick={async () => props.onChange(await api.settings.setApiKey(null))}>
                Disconnect
              </button>
            )}
          </div>
          <div className="row">
            <span className="label" style={{ width: 90 }}>Tutor model</span>
            <select className="select" value={s.tutorModel} onChange={(e) => void set({ tutorModel: e.target.value })}>
              <option value="claude-opus-5-5">Claude Opus 5.5 (best teaching)</option>
              <option value="claude-sonnet-5-5">Claude Sonnet 5.5 (cheaper)</option>
              <option value="claude-haiku-5-5">Claude Haiku 5.5 (cheapest)</option>
            </select>
          </div>
          <div className="row">
            <span className="label" style={{ width: 90 }}>Utility model</span>
            <select className="select" value={s.utilityModel} onChange={(e) => void set({ utilityModel: e.target.value })}>
              <option value="claude-haiku-5-5">Claude Haiku 5.5</option>
              <option value="claude-sonnet-5-5">Claude Sonnet 5.5</option>
            </select>
          </div>
          <div className="hint">The utility model transcribes images and outlines very large sources.</div>
        </div>
      )}
      <div className="row" style={{ marginTop: 12 }}>
        <span className="label" style={{ width: 90 }}>Tutor effort</span>
        <select className="select" style={{ width: 200 }} value={s.tutorEffort} onChange={(e) => void set({ tutorEffort: e.target.value as Settings['tutorEffort'] })}>
          <option value="low">Low (fastest)</option>
          <option value="medium">Medium</option>
          <option value="high">High (deeper planning)</option>
          <option value="xhigh">Extra high</option>
        </select>
        <span className="grow" />
        <button
          className="btn"
          disabled={test.busy}
          onClick={async () => {
            setTest({ busy: true })
            try {
              const r = await api.settings.testEngine()
              setTest({ busy: false, ok: true, msg: `Connected in ${(r.ms / 1000).toFixed(1)} s: “${r.greeting}”` })
            } catch (e) {
              setTest({ busy: false, ok: false, msg: errText(e) })
            }
          }}
        >
          {test.busy && <span className="spinner" />} Test connection
        </button>
      </div>
      {test.msg && (
        <div className="hint" style={{ marginTop: 6, color: test.ok ? 'var(--green)' : 'var(--red)' }}>
          {test.msg}
        </div>
      )}

      <div className="divider" style={{ margin: '20px 0 16px' }} />
      <div className="section-title">Dictation (local Whisper)</div>
      {status && (
        <>
          <div className="hint" style={{ marginBottom: 8 }}>
            {status.whisper.binary ? (
              <>Speech is transcribed on this Mac with whisper.cpp; audio never leaves the computer.</>
            ) : (
              <span style={{ color: 'var(--red)' }}>whisper.cpp not found. Install it with `brew install whisper-cpp`.</span>
            )}
          </div>
          {status.whisper.models.map((m) => (
            <div key={m.file} className="row" style={{ padding: '4px 0' }}>
              <input
                type="radio"
                disabled={!m.installed}
                checked={s.whisperModel === m.file}
                onChange={() => void set({ whisperModel: m.file })}
              />
              <span className="grow">{m.label}</span>
              {m.installed ? (
                <span className="hint">Installed</span>
              ) : dl[m.file] != null ? (
                <span className="hint num">{Math.round(dl[m.file] * 100)}%</span>
              ) : (
                <button
                  className="btn sm"
                  onClick={async () => {
                    setDl((d) => ({ ...d, [m.file]: 0 }))
                    try {
                      const w = await api.whisper.download(m.file)
                      setStatus((st) => (st ? { ...st, whisper: w } : st))
                    } catch (e) {
                      alert(errText(e))
                    }
                  }}
                >
                  Download
                </button>
              )}
            </div>
          ))}
        </>
      )}

      <div className="divider" style={{ margin: '20px 0 16px' }} />
      <div className="section-title">Read aloud</div>
      <label className="row" style={{ marginBottom: 10 }}>
        <input type="checkbox" checked={s.speakReplies} onChange={(e) => void set({ speakReplies: e.target.checked })} />
        Read the tutor's replies aloud automatically
      </label>
      <div className="row">
        <span className="label" style={{ width: 90 }}>Voice</span>
        <select className="select" value={s.voiceName ?? ''} onChange={(e) => void set({ voiceName: e.target.value || null })}>
          <option value="">System default</option>
          {voices.map((v) => (
            <option key={v.name} value={v.name}>
              {v.name} ({v.lang})
            </option>
          ))}
        </select>
        <button className="btn" onClick={() => speak('This is how your tutor sounds. The derivative measures how fast a function changes.')}>
          Preview
        </button>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <span className="label" style={{ width: 90 }}>Speed</span>
        <input
          type="range"
          className="slider"
          min={0.7}
          max={1.6}
          step={0.05}
          value={s.speechRate}
          onChange={(e) => void set({ speechRate: Number(e.target.value) })}
          style={{ width: 200 }}
        />
        <span className="num muted">{s.speechRate.toFixed(2)}×</span>
      </div>
      <div className="hint" style={{ marginTop: 6 }}>Tip: macOS has better "Enhanced" and "Premium" voices under System Settings → Accessibility → Spoken Content.</div>

      <div className="divider" style={{ margin: '20px 0 16px' }} />
      <div className="section-title">Developer options</div>
      <label className="row">
        <input
          type="checkbox"
          checked={s.developerMode}
          onChange={(e) => void set(e.target.checked ? { developerMode: true } : { developerMode: false, engine: 'api' })}
        />
        Show developer options
      </label>
      {s.developerMode && (
        <div className="card card-pad" style={{ marginTop: 10, background: 'var(--bg-sunk)' }}>
          <div className="label" style={{ marginBottom: 6 }}>Engine</div>
          <label className="row" style={{ padding: '3px 0' }}>
            <input type="radio" checked={s.engine === 'api'} onChange={() => void set({ engine: 'api' })} />
            Anthropic API key
          </label>
          <label className="row" style={{ padding: '3px 0', alignItems: 'flex-start' }}>
            <input type="radio" checked={s.engine === 'claude-code'} onChange={() => void set({ engine: 'claude-code' })} style={{ marginTop: 3 }} />
            <span className="grow">
              Local Claude Code, on your own subscription
              <span className="hint" style={{ display: 'block' }}>
                For testing on your own Mac only. It uses the Claude Code you're logged into and counts toward your plan's
                limits. Anthropic doesn't allow apps to offer Claude subscription login to their users, so other people should
                connect with an API key.{' '}
                {status &&
                  (status.claudeCode.installed ? (
                    <span style={{ color: 'var(--green)' }}>Found {status.claudeCode.version ?? status.claudeCode.path}.</span>
                  ) : (
                    <span style={{ color: 'var(--red)' }}>Claude Code not found.</span>
                  ))}
              </span>
            </span>
          </label>
          {s.engine === 'claude-code' && (
            <div className="row" style={{ marginTop: 8 }}>
              <span className="label" style={{ width: 90 }}>Model</span>
              <select className="select" style={{ width: 160 }} value={s.claudeCodeModel} onChange={(e) => void set({ claudeCodeModel: e.target.value })}>
                <option value="opus">Opus</option>
                <option value="sonnet">Sonnet</option>
                <option value="haiku">Haiku</option>
              </select>
            </div>
          )}
        </div>
      )}

      <div className="divider" style={{ margin: '20px 0 16px' }} />
      <div className="section-title">Data</div>
      <div className="row">
        <span className="hint grow">Everything (sources, sessions, mastery) is stored as plain files on this Mac.</span>
        <button className="btn" onClick={() => void api.openData()}>
          Open data folder
        </button>
      </div>
    </Modal>
  )
}
