import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import type Database from 'better-sqlite3'
import { join } from 'node:path'
import { todayLocal } from '../shared/dates'
import { IPC_CHANNELS } from '../shared/ipc'
import { openDatabase } from './db'
import { createHandlers, dispatch, type MainEnv } from './ipc'
import { restoreDatabase } from './services/backup'
import { printHtmlToPdf } from './services/pdf'

/** Packaged: `resources/migrations` (electron-builder extraResources); dev: the repository folder. */
function migrationsDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'migrations') : join(app.getAppPath(), 'migrations')
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'Millim',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.setMenuBarVisibility(false)
  win.on('ready-to-show', () => win.show())

  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return win
}

app.whenReady().then(() => {
  // The database lives in the per-user data folder, never next to the program.
  const databasePath = join(app.getPath('userData'), 'millim.db')
  let db: Database.Database = openDatabase(databasePath, migrationsDir())
  let mainWindow: BrowserWindow | null = null

  const env: MainEnv = {
    db: () => db,
    databasePath,
    version: app.getVersion(),
    today: () => todayLocal(),
    saveDialog: async (options) => {
      const result = mainWindow
        ? await dialog.showSaveDialog(mainWindow, options)
        : await dialog.showSaveDialog(options)
      return result.canceled || result.filePath === undefined ? null : result.filePath
    },
    openDialog: async (options) => {
      const settings = { ...options, properties: ['openFile' as const] }
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, settings)
        : await dialog.showOpenDialog(settings)
      return result.canceled ? null : (result.filePaths[0] ?? null)
    },
    printPdf: printHtmlToPdf,
    restoreDatabase: (file) => {
      try {
        db = restoreDatabase(db, databasePath, file, migrationsDir())
      } catch (error) {
        // A wrong file throws before the live database is closed; anything later has
        // already put the previous file back, so reopening it is always safe.
        if (!db.open) db = openDatabase(databasePath, migrationsDir())
        throw error
      }
    }
  }

  const handlers = createHandlers()
  for (const channel of IPC_CHANNELS) {
    ipcMain.handle(channel, (_event, raw: unknown) => dispatch(handlers, channel, raw, env))
  }

  mainWindow = createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow()
  })
  app.on('will-quit', () => {
    if (db.open) db.close()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
