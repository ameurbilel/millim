/**
 * Database backup and restore (task 7.4). A backup is SQLite's online backup of the
 * open database into a single file; a restore checks that a file really is a Millim
 * database this version can open, then replaces the live file with it.
 */

import { copyFileSync, existsSync, rmSync } from 'node:fs'
import Database from 'better-sqlite3'
import { CURRENT_SCHEMA_VERSION, openDatabase } from '../db'

/** Write a consistent copy of `db` to `file`, even while the app keeps using it. */
export async function backupDatabase(db: Database.Database, file: string): Promise<void> {
  await db.backup(file)
}

const REQUIRED_TABLES = ['company', 'client', 'product', 'invoice', 'invoice_line', 'sequence', 'setting']

/**
 * Throws unless `file` is a Millim database at a schema version this app knows. Opened
 * read-only, so a wrong file is never modified.
 */
export function assertMillimDatabase(file: string): void {
  let candidate: Database.Database
  try {
    candidate = new Database(file, { readonly: true, fileMustExist: true })
  } catch {
    throw new Error('the selected file cannot be opened as a database')
  }
  try {
    const integrity = candidate.pragma('quick_check', { simple: true })
    if (integrity !== 'ok') throw new Error('the selected file is damaged')
    const tables = new Set(
      (candidate.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(
        (row) => row.name
      )
    )
    if (!tables.has('schema_migrations') || REQUIRED_TABLES.some((table) => !tables.has(table))) {
      throw new Error('the selected file is not a Millim backup')
    }
    const { version } = candidate.prepare('SELECT MAX(id) AS version FROM schema_migrations').get() as {
      version: number | null
    }
    if (version === null || version > CURRENT_SCHEMA_VERSION) {
      throw new Error('the selected backup comes from a newer version of Millim; update the app first')
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('the selected')) throw error
    throw new Error('the selected file is not a Millim backup', { cause: error })
  } finally {
    candidate.close()
  }
}

/**
 * Replace the database at `liveFile` with the backup `backupFile` and return the newly
 * opened, migrated connection. `liveDb` must be the open connection to `liveFile`; it
 * is closed here. The previous file is kept next to it as `<file>.before-restore`, so
 * a restore can itself be undone by hand. A file that is not a Millim backup throws
 * before anything is closed; a failure after that puts the previous file back and
 * rethrows, and the caller reopens `liveFile`.
 */
export function restoreDatabase(
  liveDb: Database.Database,
  liveFile: string,
  backupFile: string,
  migrationsDir: string
): Database.Database {
  assertMillimDatabase(backupFile)
  liveDb.close()
  const safety = `${liveFile}.before-restore`
  copyFileSync(liveFile, safety)
  try {
    for (const suffix of ['-wal', '-shm', '-journal']) {
      if (existsSync(`${liveFile}${suffix}`)) rmSync(`${liveFile}${suffix}`)
    }
    copyFileSync(backupFile, liveFile)
    return openDatabase(liveFile, migrationsDir)
  } catch (error) {
    copyFileSync(safety, liveFile)
    throw error
  }
}
