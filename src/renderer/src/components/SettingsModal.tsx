import { useEffect, useState } from 'react'
import type { Settings } from '@shared/types'
import { api, errText, type Status } from '../api'
import { configureVoice, englishVoices, speak } from '../speech'
import { Modal } from './ui'
import { ConnectPanel } from './ConnectModal'

export function SettingsModal(props: {
  settings: Settings
  onChange: (s: Settings) => void
  onClose: () => void
  onConnect: () => void
  onTour: () => void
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
      <ConnectPanel settings={s} onSettings={props.onChange} />
      {s.engine === 'claude-code' ? (
        <div className="row" style={{ marginTop: 12 }}>
          <span className="label" style={{ width: 90 }}>Model</span>
          <select className="select" style={{ width: 200 }} value={s.claudeCodeModel} onChange={(e) => void set({ claudeCodeModel: e.target.value })}>
            <option value="opus">Opus (best teaching)</option>
            <option value="sonnet">Sonnet (uses less of your limit)</option>
            <option value="haiku">Haiku (fastest)</option>
          </select>
        </div>
      ) : (
        <div className="col" style={{ marginTop: 12 }}>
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
          {s.hasApiKey && (
            <div className="row">
              <span className="hint grow">An API key is saved in your keychain.</span>
              <button className="btn ghost sm" onClick={async () => props.onChange(await api.settings.setApiKey(null))}>
                Remove key
              </button>
            </div>
          )}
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
              <>
                Speech is transcribed on this Mac with whisper.cpp; audio never leaves the computer. The model downloads
                automatically the first time you press the mic.
              </>
            ) : (
              <span style={{ color: 'var(--red)' }}>The speech engine is missing from this copy of MyTutor. Reinstall the app.</span>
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
      <div className="section-title">Data</div>
      <div className="row">
        <span className="hint grow">Everything (sources, sessions, mastery) is stored as plain files on this Mac.</span>
        <button className="btn" onClick={() => void api.openData()}>
          Open data folder
        </button>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <span className="hint grow">New here, or showing a friend around?</span>
        <button className="btn" onClick={props.onTour}>
          Show the tour again
        </button>
      </div>
    </Modal>
  )
}
