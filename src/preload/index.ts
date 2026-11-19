import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AppEvent } from '../shared/types'

const call =
  (channel: string) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke(channel, ...args)

const api = {
  subjects: {
    list: call('subjects:list'),
    get: call('subjects:get'),
    create: call('subjects:create'),
    createSample: call('subjects:createSample'),
    update: call('subjects:update'),
    delete: call('subjects:delete'),
    resetMastery: call('subjects:resetMastery')
  },
  sources: {
    pick: call('sources:pick'),
    add: call('sources:add'),
    remove: call('sources:remove'),
    open: call('sources:open'),
    pathFor: (file: File) => webUtils.getPathForFile(file)
  },
  map: { build: call('map:build') },
  sessions: {
    list: call('sessions:list'),
    get: call('sessions:get'),
    start: call('sessions:start'),
    send: call('sessions:send'),
    answer: call('sessions:answer'),
    choice: call('sessions:choice'),
    next: call('sessions:next'),
    giveUp: call('sessions:giveUp'),
    stop: call('sessions:stop'),
    delete: call('sessions:delete')
  },
  exams: {
    list: call('exams:list'),
    create: call('exams:create'),
    save: call('exams:save'),
    submit: call('exams:submit'),
    delete: call('exams:delete')
  },
  settings: {
    get: call('settings:get'),
    update: call('settings:update'),
    setApiKey: call('settings:setApiKey'),
    connectApiKey: call('settings:connectApiKey'),
    status: call('settings:status'),
    testEngine: call('settings:testEngine')
  },
  whisper: {
    download: call('whisper:download'),
    transcribe: call('whisper:transcribe'),
    ready: call('whisper:ready'),
    onProgress: (cb: (p: { file: string; frac: number }) => void) => {
      const h = (_: unknown, p: { file: string; frac: number }) => cb(p)
      ipcRenderer.on('whisper-progress', h)
      return () => {
        ipcRenderer.removeListener('whisper-progress', h)
      }
    }
  },
  claudeCode: { status: call('claudeCode:status'), setup: call('claudeCode:setup') },
  openData: call('app:openData'),
  onEvent: (cb: (ev: AppEvent) => void) => {
    const h = (_: unknown, ev: AppEvent) => cb(ev)
    ipcRenderer.on('app-event', h)
    return () => {
      ipcRenderer.removeListener('app-event', h)
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
export type Api = typeof api
