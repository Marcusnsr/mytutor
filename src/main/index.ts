import { app, BrowserWindow, dialog, ipcMain, nativeTheme, session as eSession, shell, systemPreferences } from 'electron'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { nanoid } from 'nanoid'
import type { Settings, Subject, SubjectSummary } from '@shared/types'
import { emptyUsage } from '@shared/types'
import { dashboard } from '@shared/mastery'
import * as store from './store'
import { getSettings, setApiKey, updateSettings } from './settings'
import { addSources, buildConceptMap, removeSource, SUPPORTED_EXT } from './ingest'
import * as tutor from './tutor/session'
import { createExam, saveExamAnswers, submitExam } from './exam'
import { downloadModel, transcribe, whisperReady, whisperStatus } from './whisper'
import { claudeCodeStatus, openClaudeSetup } from './llm/claudecode'
import { verifyApiKey } from './llm/api'
import { engineFor } from './llm'
import { emit } from './events'
import { z } from 'zod'

const here = path.dirname(fileURLToPath(import.meta.url))
app.setName('MyTutor')
// Development only: lets automated UI checks attach over the DevTools protocol.
if (!app.isPackaged && process.env.MYTUTOR_DEBUG_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.MYTUTOR_DEBUG_PORT)
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 18 },
    vibrancy: 'sidebar',
    visualEffectState: 'followWindow',
    backgroundColor: '#00000000',
    show: false,
    webPreferences: {
      preload: path.join(here, '../preload/index.cjs'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  win.once('ready-to-show', () => win.show())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('http://localhost') && !url.startsWith('file://')) e.preventDefault()
  })
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(path.join(here, '../renderer/index.html'))
}

function handle<T extends unknown[], R>(channel: string, fn: (...args: T) => R | Promise<R>) {
  ipcMain.handle(channel, async (_e, ...args) => fn(...(args as T)))
}

function summary(s: Subject): SubjectSummary {
  return { id: s.id, name: s.name, updatedAt: s.updatedAt, overall: dashboard(s).overall }
}

function registerIpc() {
  // subjects
  handle('subjects:list', () => store.listSubjects().map(summary))
  handle('subjects:get', (id: string) => store.getSubject(id))
  handle('subjects:create', (input: { name: string; goal: string; examDate: string | null }) => {
    const s: Subject = {
      id: nanoid(12),
      name: input.name.trim() || 'Untitled subject',
      goal: input.goal.trim(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      examDate: input.examDate || null,
      sources: [],
      map: null,
      mapStatus: 'none',
      mastery: {},
      usage: emptyUsage()
    }
    store.saveSubject(s)
    emit({ type: 'subjects-changed' })
    return s
  })
  handle('subjects:update', (id: string, patch: Partial<Pick<Subject, 'name' | 'goal' | 'examDate'>>) => {
    const s = store.updateSubject(id, (x) => {
      if (patch.name != null) x.name = patch.name
      if (patch.goal != null) x.goal = patch.goal
      if (patch.examDate !== undefined) x.examDate = patch.examDate
    })
    emit({ type: 'subject', subject: s })
    emit({ type: 'subjects-changed' })
    return s
  })
  // A ready-made subject (notes + concept map) so new users can explore for free.
  handle('subjects:createSample', async () => {
    const dir = app.isPackaged ? path.join(process.resourcesPath, 'sample') : path.join(app.getAppPath(), 'resources', 'sample')
    const fs = await import('node:fs')
    const map = JSON.parse(fs.readFileSync(path.join(dir, 'map.json'), 'utf8'))
    const s: Subject = {
      id: nanoid(12),
      name: 'Probability (sample)',
      goal: "Understand conditional probability and Bayes' theorem well enough to solve exam problems",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      examDate: null,
      sources: [],
      map: { ...map, builtAt: Date.now() },
      mapStatus: 'ready',
      mastery: {},
      usage: emptyUsage()
    }
    store.saveSubject(s)
    emit({ type: 'subjects-changed' })
    return addSources(s.id, [path.join(dir, 'bayes-notes.pdf')])
  })
  handle('subjects:delete', (id: string) => {
    store.deleteSubject(id)
    emit({ type: 'subjects-changed' })
  })
  handle('subjects:resetMastery', (id: string) => {
    const s = store.updateSubject(id, (x) => (x.mastery = {}))
    emit({ type: 'subject', subject: s })
    return s
  })

  // sources
  handle('sources:pick', async () => {
    const r = await dialog.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Study material', extensions: SUPPORTED_EXT.map((e) => e.slice(1)) }]
    })
    return r.canceled ? [] : r.filePaths
  })
  handle('sources:add', (subjectId: string, files: string[]) => addSources(subjectId, files))
  handle('sources:remove', (subjectId: string, sourceId: string) => removeSource(subjectId, sourceId))
  handle('sources:open', async (subjectId: string, tag: string, page: number) => {
    const s = store.getSubject(subjectId)
    const src = s.sources.find((x) => x.tag === tag)
    if (!src) return
    if (src.kind === 'pdf') {
      const w = new BrowserWindow({
        width: 900,
        height: 1000,
        title: `${src.name} — p.${page}`,
        backgroundColor: '#1c1c1e',
        webPreferences: { plugins: true, sandbox: true, contextIsolation: true }
      })
      void w.loadURL(`${pathToFileURL(src.file).href}#page=${Math.max(1, page || 1)}`)
    } else {
      void shell.openPath(src.file)
    }
  })

  // concept map
  handle('map:build', (subjectId: string) => buildConceptMap(subjectId))

  // sessions
  handle('sessions:list', (subjectId: string) => store.listSessions(subjectId))
  handle('sessions:get', (subjectId: string, id: string) => store.getSession(subjectId, id))
  handle('sessions:start', (subjectId: string, opts: tutor.StartOptions) => tutor.createSession(subjectId, opts))
  handle('sessions:send', (subjectId: string, id: string, text: string) => tutor.sendMessage(subjectId, id, text))
  handle('sessions:answer', (subjectId: string, id: string, itemId: string, answer: any) =>
    tutor.answerQuestion(subjectId, id, itemId, answer)
  )
  handle('sessions:choice', (subjectId: string, id: string, itemId: string, reply: string) =>
    tutor.answerChoice(subjectId, id, itemId, reply)
  )
  handle('sessions:next', (subjectId: string, id: string) => tutor.nextProblem(subjectId, id))
  handle('sessions:giveUp', (subjectId: string, id: string) => tutor.giveUpProblem(subjectId, id))
  handle('sessions:stop', (id: string) => tutor.stopSession(id))
  handle('sessions:delete', (subjectId: string, id: string) => {
    tutor.stopSession(id)
    store.deleteSession(subjectId, id)
  })

  // exams
  handle('exams:list', (subjectId: string) => store.listExams(subjectId))
  handle('exams:create', (subjectId: string, opts: { topicIds: string[]; questions: number; minutes: number }) =>
    createExam(subjectId, opts)
  )
  handle('exams:save', (subjectId: string, examId: string, answers: any) => saveExamAnswers(subjectId, examId, answers))
  handle('exams:submit', (subjectId: string, examId: string, answers: any) => submitExam(subjectId, examId, answers))
  handle('exams:delete', async (subjectId: string, examId: string) => {
    const fs = await import('node:fs')
    fs.rmSync(path.join(store.subjectDir(subjectId), 'exams', `${examId}.json`), { force: true })
  })

  // settings
  handle('settings:get', () => getSettings())
  handle('settings:update', (patch: Partial<Settings>) => updateSettings(patch))
  handle('settings:setApiKey', (key: string | null) => {
    setApiKey(key)
    return getSettings()
  })
  /** Verify a key with Anthropic before saving it; returns the new settings on success. */
  handle('settings:connectApiKey', async (key: string) => {
    const r = await verifyApiKey(key)
    if (!r.ok) return { ok: false as const, error: r.error }
    setApiKey(key)
    return { ok: true as const, settings: getSettings() }
  })
  handle('settings:status', async () => ({
    claudeCode: await claudeCodeStatus(),
    whisper: whisperStatus(),
    dataDir: store.dataDir()
  }))
  handle('settings:testEngine', async () => {
    const t0 = Date.now()
    const { value } = await engineFor().structured({
      tier: 'utility',
      prompt: 'Reply with ok=true and a three-word greeting.',
      schema: z.object({ ok: z.boolean(), greeting: z.string() }),
      effort: 'low'
    })
    return { ok: value.ok, greeting: value.greeting, ms: Date.now() - t0 }
  })
  handle('whisper:download', async (file: string) => {
    const wins = BrowserWindow.getAllWindows()
    await downloadModel(file, (f) => wins.forEach((w) => w.webContents.send('whisper-progress', { file, frac: f })))
    return whisperStatus()
  })
  handle('claudeCode:status', () => claudeCodeStatus())
  handle('claudeCode:setup', () => openClaudeSetup())
  handle('whisper:transcribe', (wav: Uint8Array) => transcribe(wav))
  handle('whisper:ready', () => whisperReady())
  handle('app:openData', () => shell.openPath(store.dataDir()))
}

app.whenReady().then(async () => {
  nativeTheme.themeSource = 'dark'
  eSession.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'media'))
  eSession.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media')
  if (process.platform === 'darwin') {
    void systemPreferences.askForMediaAccess('microphone').catch(() => false)
  }
  registerIpc()
  // Packaged builds get the icon from the bundle; in development set it on the Dock.
  if (!app.isPackaged && process.platform === 'darwin') {
    try {
      app.dock?.setIcon(path.join(app.getAppPath(), 'build', 'icon.png'))
    } catch {
      /* cosmetic */
    }
  }
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
