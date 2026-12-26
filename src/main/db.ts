import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'

// Migrations are applied only when the schema is older than the app expects.
export const CURRENT_SCHEMA_VERSION = 2

export type MigrationRecord = {
  id: number
  filename: string
  applied_at: string
}

const MIGRATION_FILE = /^(\d{3})_.+\.sql$/

/**
 * Open the app database and bring it to the current schema.
 *
 * Pass ':memory:' for a throwaway database. A shared in-memory name
 * ('file:<name>?mode=memory&cache=shared') is visible to every connection in
 * the same process, which is what the tests use to prove migrations are
 * idempotent.
 */
export function openDatabase(file: string, migrationsDir: string): Database.Database {
  const db = new Database(file)
  applyMigrations(db, migrationsDir)
  return db
}

/**
 * Apply every migrations/NNN_*.sql that is not in schema_migrations yet, in
 * filename order, each one inside its own transaction. Returns the filenames
 * applied by this call, so re-running it on an up-to-date database returns [].
 *
 * A migration may rebuild a table (SQLite's 12-step ALTER procedure: create, copy,
 * drop, rename). With foreign keys on, that DROP TABLE would run the ON DELETE
 * CASCADE of the child tables and empty them, so keys are switched off around each
 * migration — the pragma is ignored inside a transaction — and `foreign_key_check`
 * must come back empty before the migration commits.
 */
export function applyMigrations(db: Database.Database, migrationsDir: string): string[] {
  db.pragma('foreign_keys = ON')
  db.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       id         INTEGER PRIMARY KEY,
       filename   TEXT    NOT NULL,
       applied_at TEXT    NOT NULL
     )`
  )

  const pending = pendingMigrations(db, migrationsDir)
  for (const migration of pending) {
    const sql = readFileSync(migration.path, 'utf8')
    db.pragma('foreign_keys = OFF')
    try {
      db.transaction(() => {
        db.exec(sql)
        const violations = db.pragma('foreign_key_check') as unknown[]
        if (violations.length > 0) {
          throw new Error(
            `Migration ${migration.filename} leaves ${violations.length} foreign key violation(s)`
          )
        }
        db.prepare('INSERT INTO schema_migrations (id, filename, applied_at) VALUES (?, ?, ?)').run(
          migration.id,
          migration.filename,
          new Date().toISOString()
        )
      })()
    } finally {
      db.pragma('foreign_keys = ON')
    }
  }

  return pending.map((migration) => migration.filename)
}

export function appliedMigrations(db: Database.Database): MigrationRecord[] {
  return db
    .prepare('SELECT id, filename, applied_at FROM schema_migrations ORDER BY id')
    .all() as MigrationRecord[]
}

type PendingMigration = { id: number; filename: string; path: string }

function pendingMigrations(db: Database.Database, migrationsDir: string): PendingMigration[] {
  if (!existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found: ${migrationsDir}`)
  }

  const applied = new Set(appliedMigrations(db).map((migration) => migration.id))
  const pending: PendingMigration[] = []

  for (const filename of readdirSync(migrationsDir).sort()) {
    const match = MIGRATION_FILE.exec(filename)
    if (!match) continue
    const rawId = match[1]
    if (rawId === undefined) continue
    const id = Number(rawId)
    const previous = pending.at(-1)
    if (previous !== undefined && previous.id >= id) {
      throw new Error(`Duplicate migration id ${id}: ${previous.filename} and ${filename}`)
    }
    if (!applied.has(id)) pending.push({ id, filename, path: join(migrationsDir, filename) })
  }

  const highestApplied = Math.max(0, ...applied)
  for (const migration of pending) {
    if (migration.id <= highestApplied) {
      throw new Error(
        `Migration ${migration.filename} is older than the applied schema version ${highestApplied}`
      )
    }
  }

  return pending
}
