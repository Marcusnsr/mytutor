import { app, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { Settings } from '@shared/types'

interface StoredSettings extends Omit<Settings, 'hasApiKey'> {
  apiKeyEnc?: string
}

const DEFAULTS: Omit<Settings, 'hasApiKey'> = {
  engine: 'api',
  developerMode: false,
  tutorModel: 'claude-opus-5-5',
  utilityModel: 'claude-haiku-5-5',
  claudeCodeModel: 'opus',
  tutorEffort: 'medium',
  whisperModel: 'ggml-base.en.bin',
  speakReplies: false,
  voiceName: null,
  speechRate: 1
}

const file = () => path.join(app.getPath('userData'), 'settings.json')

function readStored(): StoredSettings {
  try {
    return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file(), 'utf8')) }
  } catch {
    return { ...DEFAULTS }
  }
}

function writeStored(s: StoredSettings) {
  fs.mkdirSync(path.dirname(file()), { recursive: true })
  fs.writeFileSync(file(), JSON.stringify(s, null, 2))
}

export function getSettings(): Settings {
  const { apiKeyEnc, ...rest } = readStored()
  // The Claude Code engine is only available with developer options on.
  const engine = rest.developerMode ? rest.engine : 'api'
  return { ...rest, engine, hasApiKey: !!apiKeyEnc }
}

export function updateSettings(patch: Partial<Settings>): Settings {
  const cur = readStored()
  const { hasApiKey: _ignored, ...clean } = patch
  writeStored({ ...cur, ...clean })
  return getSettings()
}

/** The key is encrypted with the macOS keychain via Electron safeStorage. */
export function setApiKey(key: string | null) {
  const cur = readStored()
  if (!key) delete cur.apiKeyEnc
  else {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Keychain encryption is not available')
    cur.apiKeyEnc = safeStorage.encryptString(key.trim()).toString('base64')
  }
  writeStored(cur)
}

export function getApiKey(): string | null {
  const enc = readStored().apiKeyEnc
  if (!enc) return null
  try {
    return safeStorage.decryptString(Buffer.from(enc, 'base64'))
  } catch {
    return null
  }
}
