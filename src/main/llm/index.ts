import type { EngineId } from '@shared/types'
import { getSettings } from '../settings'
import { apiEngine } from './api'
import { claudeCodeEngine } from './claudecode'
import type { Engine } from './engine'

export function engineFor(id?: EngineId): Engine {
  const s = getSettings()
  const which = id ?? s.engine
  // Claude Code is a developer-only engine (personal testing on your own
  // subscription). With developer options off, everything goes through the API.
  return which === 'claude-code' && s.developerMode ? claudeCodeEngine : apiEngine
}
