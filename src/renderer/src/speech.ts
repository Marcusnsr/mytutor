// Dictation (microphone -> 16 kHz WAV -> local whisper.cpp) and read-aloud
// (macOS system voices through the Web Speech API). Both are free and local.

import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errText } from './api'

const TARGET_RATE = 16000

function downsample(chunks: Float32Array[], inRate: number): Int16Array {
  const total = chunks.reduce((a, c) => a + c.length, 0)
  const input = new Float32Array(total)
  let o = 0
  for (const c of chunks) {
    input.set(c, o)
    o += c.length
  }
  const ratio = inRate / TARGET_RATE
  const outLen = Math.floor(input.length / ratio)
  const out = new Int16Array(outLen)
  for (let i = 0; i < outLen; i++) {
    // Average over the source window (a cheap low-pass before decimation).
    const start = Math.floor(i * ratio)
    const end = Math.min(input.length, Math.floor((i + 1) * ratio))
    let sum = 0
    for (let j = start; j < end; j++) sum += input[j]
    const v = Math.max(-1, Math.min(1, sum / Math.max(1, end - start)))
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff
  }
  return out
}

function wav(pcm: Int16Array): Uint8Array {
  const buf = new ArrayBuffer(44 + pcm.length * 2)
  const v = new DataView(buf)
  const str = (off: number, s: string) => [...s].forEach((ch, i) => v.setUint8(off + i, ch.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + pcm.length * 2, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, TARGET_RATE, true)
  v.setUint32(28, TARGET_RATE * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, pcm.length * 2, true)
  new Int16Array(buf, 44).set(pcm)
  return new Uint8Array(buf)
}

export type DictationState = 'idle' | 'downloading' | 'recording' | 'transcribing'

/** Only one microphone recording at a time across the whole app. */
let activeStop: (() => void) | null = null

export function useDictation(onText: (text: string) => void) {
  const [state, setState] = useState<DictationState>('idle')
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const ref = useRef<{ stream: MediaStream; ctx: AudioContext; chunks: Float32Array[]; node: ScriptProcessorNode } | null>(
    null
  )
  const onTextRef = useRef(onText)
  onTextRef.current = onText

  const stop = useCallback(async () => {
    const r = ref.current
    if (!r) return
    ref.current = null
    activeStop = null
    r.node.disconnect()
    r.stream.getTracks().forEach((t) => t.stop())
    const rate = r.ctx.sampleRate
    await r.ctx.close()
    const pcm = downsample(r.chunks, rate)
    if (pcm.length < TARGET_RATE * 0.3) {
      setState('idle')
      return
    }
    setState('transcribing')
    try {
      const text = await api.whisper.transcribe(wav(pcm))
      if (text) onTextRef.current(text)
    } catch (e) {
      setError(errText(e))
    }
    setState('idle')
  }, [])

  const start = useCallback(async () => {
    setError(null)
    activeStop?.()
    // First use: fetch the speech model (~150 MB, once) before recording.
    try {
      const ready = await api.whisper.ready()
      if (!ready.modelInstalled) {
        setState('downloading')
        setProgress(0)
        const off = api.whisper.onProgress((p) => p.file === ready.model && setProgress(p.frac))
        try {
          await api.whisper.download(ready.model)
        } finally {
          off()
        }
        setState('idle')
      }
    } catch (e) {
      setState('idle')
      setError(`Could not download the speech model: ${errText(e)}`)
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }
      })
      const ctx = new AudioContext()
      const src = ctx.createMediaStreamSource(stream)
      const node = ctx.createScriptProcessor(4096, 1, 1)
      const chunks: Float32Array[] = []
      node.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)))
      src.connect(node)
      node.connect(ctx.destination)
      ref.current = { stream, ctx, chunks, node }
      activeStop = () => void stop()
      stopSpeaking()
      setState('recording')
    } catch (e) {
      setError(`Microphone unavailable: ${errText(e)}`)
    }
  }, [stop])

  const toggle = useCallback(() => {
    if (state === 'recording') void stop()
    else if (state === 'idle') void start()
  }, [state, start, stop])

  useEffect(() => () => void stop(), [stop])
  return { state, error, progress, toggle, start, stop }
}

// ---------- read aloud ----------

export function speakable(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' (code block) ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' (equation) ')
    .replace(/\$([^$\n]+)\$/g, (_m, x: string) =>
      x
        .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, '$1 over $2')
        .replace(/\\[a-zA-Z]+/g, (c) => c.slice(1))
        .replace(/[{}^_]/g, ' ')
    )
    .replace(/\[(S\d+) p\.[\d-]+\]/g, '')
    .replace(/^>\s*\[!(\w+)\]/gm, '$1:')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#*_`>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

let currentVoice: string | null = null
let currentRate = 1
export function configureVoice(name: string | null, rate: number) {
  currentVoice = name
  currentRate = rate
}

export function englishVoices(): SpeechSynthesisVoice[] {
  return speechSynthesis.getVoices().filter((v) => v.lang.startsWith('en'))
}

export function speak(md: string) {
  stopSpeaking()
  const text = speakable(md)
  if (!text) return
  const voices = englishVoices()
  const voice = voices.find((v) => v.name === currentVoice) ?? voices.find((v) => v.default) ?? voices[0]
  // Long texts are split into sentences so the synthesizer doesn't stall.
  for (const part of text.match(/[^.!?]+[.!?]*/g) ?? [text]) {
    const u = new SpeechSynthesisUtterance(part.trim())
    if (voice) u.voice = voice
    u.rate = currentRate
    speechSynthesis.speak(u)
  }
}

export function stopSpeaking() {
  speechSynthesis.cancel()
}
