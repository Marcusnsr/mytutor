// Local speech-to-text with whisper.cpp. Audio never leaves the Mac.

import { app } from 'electron'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { getSettings } from './settings'

export const modelsDir = () => path.join(app.getPath('userData'), 'models')

/** whisper.cpp ships inside the app (built for this Mac's chip); Homebrew is only a fallback. */
function binCandidates() {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  return [
    path.join(process.resourcesPath ?? '', 'bin', 'whisper-cli'),
    path.join(app.getAppPath(), 'resources', 'bin', arch, 'whisper-cli'),
    '/opt/homebrew/bin/whisper-cli',
    '/usr/local/bin/whisper-cli'
  ]
}

export const WHISPER_MODELS = [
  { file: 'ggml-base.en.bin', label: 'Base (English, 148 MB, fast)' },
  { file: 'ggml-small.en.bin', label: 'Small (English, 488 MB, more accurate)' }
]

function binPath() {
  return binCandidates().find((p) => fs.existsSync(p)) ?? null
}

/** Is dictation ready to go, and if not, what's missing? */
export function whisperReady() {
  const model = getSettings().whisperModel
  return {
    binary: !!binPath(),
    model,
    modelInstalled: fs.existsSync(path.join(modelsDir(), model))
  }
}

export function whisperStatus() {
  const bin = binPath()
  const models = WHISPER_MODELS.map((m) => ({ ...m, installed: fs.existsSync(path.join(modelsDir(), m.file)) }))
  return { binary: bin, models, selected: getSettings().whisperModel }
}

export async function downloadModel(file: string, onProgress: (frac: number) => void) {
  if (!WHISPER_MODELS.some((m) => m.file === file)) throw new Error('Unknown model')
  fs.mkdirSync(modelsDir(), { recursive: true })
  const url = `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${file}`
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`Download failed: ${res.status}`)
  const total = Number(res.headers.get('content-length') ?? 0)
  const tmp = path.join(modelsDir(), `${file}.part`)
  const out = fs.createWriteStream(tmp)
  let got = 0
  let lastPct = -1
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    got += value.length
    out.write(value)
    // Report at most once per percent.
    const pct = total ? Math.floor((100 * got) / total) : 0
    if (total && pct !== lastPct) {
      lastPct = pct
      onProgress(got / total)
    }
  }
  await new Promise<void>((r) => out.end(r))
  fs.renameSync(tmp, path.join(modelsDir(), file))
}

/** Transcribe a 16 kHz mono WAV. */
export async function transcribe(wav: Uint8Array): Promise<string> {
  const bin = binPath()
  if (!bin) throw new Error('The speech engine is missing from this copy of MyTutor. Reinstall the app.')
  const model = path.join(modelsDir(), getSettings().whisperModel)
  if (!fs.existsSync(model)) throw new Error('The speech model is not downloaded yet. Press the mic again to download it.')
  const file = path.join(os.tmpdir(), `mytutor-${process.pid}-${Date.now()}.wav`)
  fs.writeFileSync(file, wav)
  try {
    const text = await new Promise<string>((resolve, reject) => {
      execFile(
        bin,
        ['-m', model, '-f', file, '-nt', '-np', '-l', 'en', '-t', String(Math.max(2, Math.min(8, os.cpus().length - 2)))],
        { timeout: 120_000, maxBuffer: 10 * 1024 * 1024 },
        (err, stdout) => (err ? reject(err) : resolve(stdout))
      )
    })
    return text
      .replace(/\[(BLANK_AUDIO|MUSIC|NOISE|SILENCE)\]/gi, '')
      .replace(/\s+/g, ' ')
      .trim()
  } finally {
    fs.rmSync(file, { force: true })
  }
}
