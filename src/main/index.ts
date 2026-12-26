import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import type Database from 'better-sqlite3'
import { join } from 'node:path'
import { todayLocal } from '../shared/dates'
import { IPC_CHANNELS } from '../shared/ipc'
import { openDatabase } from './db'
import { createHandlers, dispatch, type MainEnv } from './ipc'
import { restoreDatabase } from './services/backup'
import { seedDemoData } from './services/demo-seed'
import { printHtmlToPdf } from './services/pdf'

// `__MILLIM_DEMO__` is a build-time constant, used directly (never through a variable)
// so the bundler drops every demo branch, and the sample data, from the normal build.
// The demonstration build keeps its data apart from the real one, so both can be
// installed on the same machine. Must run before anything reads the userData path.
if (__MILLIM_DEMO__) app.setPath('userData', join(app.getPath('appData'), 'Millim Demo'))

// One window per installation: a second instance would open the same database file,
// and a restore in one would swap it under the other.
const isPrimaryInstance = app.requestSingleInstanceLock()
if (!isPrimaryInstance) app.quit()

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

function start(): void {
  // The database lives in the per-user data folder, never next to the program.
  const databasePath = join(app.getPath('userData'), 'millim.db')
  let db: Database.Database
  try {
    db = openDatabase(databasePath, migrationsDir())
    if (__MILLIM_DEMO__) seedDemoData(db, todayLocal())
  } catch (error) {
    // Without a database there is nothing to show: say why, where the file is, and quit.
    dialog.showErrorBox(
      'Millim',
      `La base de données ne peut pas être ouverte.\n${databasePath}\n\n${error instanceof Error ? error.message : String(error)}`
    )
    app.quit()
    return
  }
  let mainWindow: BrowserWindow | null = null

  const env: MainEnv = {
    db: () => db,
    databasePath,
    demo: __MILLIM_DEMO__,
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
  app.on('second-instance', () => {
    if (mainWindow === null) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow()
  })
  app.on('will-quit', () => {
    if (db.open) db.close()
  })
}

if (isPrimaryInstance) void app.whenReady().then(start)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
