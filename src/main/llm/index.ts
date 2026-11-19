import type { EngineId } from '@shared/types'
import { getSettings } from '../settings'
import { apiEngine } from './api'
import { claudeCodeEngine } from './claudecode'
import type { Engine } from './engine'

export function engineFor(id?: EngineId): Engine {
  const which = id ?? getSettings().engine
  return which === 'claude-code' ? claudeCodeEngine : apiEngine
}
