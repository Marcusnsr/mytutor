import { BrowserWindow } from 'electron'
import type { AppEvent } from '@shared/types'

export function emit(ev: AppEvent) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('app-event', ev)
  }
}
