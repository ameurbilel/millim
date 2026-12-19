import type Database from 'better-sqlite3'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  appliedMigrations,
  applyMigrations,
  CURRENT_SCHEMA_VERSION,
  openDatabase
} from '../src/main/db'

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url))
const TABLES = [
  'company',
  'client',
  'product',
  'invoice',
  'invoice_line',
  'invoice_vat_group',
  'sequence',
  'setting'
] as const

const NOW = '2026-12-19T10:00:00.000Z'

// Dummy test data, NOT tax rules. The numbers only have to be internally
// consistent (150 000 + 40 000 = 190 000); 40 000 is deliberately not 19 % of
// 150 000, and the 19 000 withholding has no verified rate behind it
// (`withholding.value` is null in src/shared/tax-rules.ts). Nothing in this
// file states what a real Tunisian invoice contains.
const DUMMY_TOTALS = {
  total_ht: 150000,
  total_vat: 40000,
  total_ttc: 190000,
  stamp_duty: 0,
  withholding: 19000,
  net_to_pay: 171000
} as const

// The closed value sets enforced by the CHECK constraints of
// migrations/001_init.sql. 'proforma', 'paid' and 'cancelled' were dropped in
// 2.1b: a paid invoice stays 'issued' and gets paid_at, a cancelled invoice
// stays 'issued' and is offset by a credit_note linked through
// original_invoice_id.
const INVOICE_KINDS = ['invoice', 'credit_note'] as const
const INVOICE_STATUSES = ['draft', 'issued'] as const
const REMOVED_VALUES = ['proforma', 'paid', 'cancelled'] as const

// better-sqlite3 does not enable SQLITE_OPEN_URI, so a shared in-memory
// database is not available: reopening a database is tested with a real file.
const tempDirs: string[] = []
function tempDbFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'millim-db-'))
  tempDirs.push(dir)
  return join(dir, 'millim.sqlite')
}

function tempMigrationsDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'millim-migrations-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function open(uri = ':memory:'): Database.Database {
  return openDatabase(uri, MIGRATIONS_DIR)
}

/**
 * Minimal valid rows, in the shape issueInvoice() will write: one company
 * profile, one client, one issued 2026/1 invoice carrying the DUMMY_TOTALS
 * amounts. See the note above DUMMY_TOTALS: those figures are test fixtures,
 * not verified tax rules.
 */
function seed(db: Database.Database): { clientId: number; invoiceId: number } {
  db.prepare(
    `INSERT INTO company (id, legal_name, tax_id, address, vat_regime)
     VALUES (1, 'Atelier Ben Ali', '1234567X/A/M/000', '10 rue de l''Atelier, Tunis', 'real')`
  ).run()
  const clientId = db
    .prepare(
      `INSERT INTO client (type, name, tax_id, address, created_at)
       VALUES ('company', 'Société Alfa', '0430900X/A/M/000', '10 avenue H. Bourguiba, Sfax', ?)`
    )
    .run(NOW).lastInsertRowid
  const invoiceId = db
    .prepare(
      `INSERT INTO invoice (
         kind, status, year, number, operation_date, issue_date, client_id,
         company_snapshot, client_snapshot, total_ht, total_vat, total_ttc,
         stamp_duty, withholding, net_to_pay, payment_method, due_date, created_at
       ) VALUES ('invoice', 'issued', 2026, 1, '2026-12-19', '2026-12-19', ?, ?, ?,
                 ?, ?, ?, ?, ?, ?, 'cash', '2027-01-18', ?)`
    )
    .run(
      clientId,
      JSON.stringify({ legalName: 'Atelier Ben Ali', taxId: '1234567X/A/M/000' }),
      JSON.stringify({ name: 'Société Alfa' }),
      DUMMY_TOTALS.total_ht,
      DUMMY_TOTALS.total_vat,
      DUMMY_TOTALS.total_ttc,
      DUMMY_TOTALS.stamp_duty,
      DUMMY_TOTALS.withholding,
      DUMMY_TOTALS.net_to_pay,
      NOW
    ).lastInsertRowid
  // better-sqlite3 reports lastInsertRowid as number | bigint.
  return { clientId: Number(clientId), invoiceId: Number(invoiceId) }
}

/** One line-less invoice row, so a constraint test can name its own kind and status. */
function insertInvoiceRow(
  db: Database.Database,
  clientId: number,
  kind: string,
  status: string
): number {
  return Number(
    db
      .prepare(
        `INSERT INTO invoice (kind, status, operation_date, client_id, company_snapshot,
                              client_snapshot, total_ht, total_vat, total_ttc, created_at)
         VALUES (?, ?, '2026-12-19', ?, '{}', '{}', 0, 0, 0, ?)`
      )
      .run(kind, status, clientId, NOW).lastInsertRowid
  )
}

function count(db: Database.Database, sql: string, ...params: unknown[]): number {
  const row = db.prepare(sql).get(...params) as { n: number }
  return row.n
}

describe('openDatabase', () => {
  it('creates every table of the initial schema', () => {
    const db = open()
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as { name: string }[]
    const created = new Set(names.map((row) => row.name))
    expect(created.has('schema_migrations'), 'missing table schema_migrations').toBe(true)
    for (const table of TABLES) expect(created.has(table), `missing table ${table}`).toBe(true)
  })

  it('enables foreign keys on the connection it returns', () => {
    expect(open().pragma('foreign_keys', { simple: true })).toBe(1)
  })

  it('records migration 001 once', () => {
    const records = appliedMigrations(open())
    expect(records).toHaveLength(1)
    expect(records[0]?.id).toBe(1)
    expect(records[0]?.filename).toBe('001_init.sql')
    expect(CURRENT_SCHEMA_VERSION).toBe(records[0]?.id)
  })
})

describe('applyMigrations', () => {
  it('returns [] on a database that is already up to date', () => {
    const db = open()
    expect(appliedMigrations(db)).toHaveLength(1)
    expect(applyMigrations(db, MIGRATIONS_DIR)).toEqual([])
  })

  it('creates the schema and records 001 when the file does not exist yet', () => {
    const file = tempDbFile()
    const first = openDatabase(file, MIGRATIONS_DIR)
    expect(appliedMigrations(first).map((record) => record.filename)).toEqual(['001_init.sql'])
    first.close()

    // Reopening the same file is the real app case: nothing is applied again.
    const second = openDatabase(file, MIGRATIONS_DIR)
    expect(applyMigrations(second, MIGRATIONS_DIR)).toEqual([])
    const records = appliedMigrations(second)
    expect(records).toHaveLength(1)
    expect(records[0]?.id).toBe(1)
    expect(records[0]?.filename).toBe('001_init.sql')
    expect(Number.isNaN(Date.parse(records[0]?.applied_at ?? '')), 'applied_at is an ISO timestamp').toBe(
      false
    )
    second.close()
  })

  it('leaves existing data untouched when re-run', () => {
    const file = tempDbFile()
    const db = openDatabase(file, MIGRATIONS_DIR)
    seed(db)
    expect(applyMigrations(db, MIGRATIONS_DIR)).toEqual([])
    db.close()

    const reopened = openDatabase(file, MIGRATIONS_DIR)
    expect(count(reopened, 'SELECT COUNT(*) AS n FROM invoice')).toBe(1)
    expect(count(reopened, 'SELECT COUNT(*) AS n FROM client')).toBe(1)
    expect(appliedMigrations(reopened)).toHaveLength(1)
    reopened.close()
  })

  it('applies every file in filename order and ignores non-migration files', () => {
    const dir = tempMigrationsDir()
    writeFileSync(join(dir, '001_first.sql'), 'CREATE TABLE a (v TEXT);')
    writeFileSync(join(dir, '010_third.sql'), 'CREATE TABLE c (v TEXT);')
    writeFileSync(join(dir, '002_second.sql'), 'CREATE TABLE b (v TEXT);')
    writeFileSync(join(dir, 'notes.txt'), 'not a migration')
    const db = openDatabase(':memory:', dir)
    expect(appliedMigrations(db).map((record) => record.filename)).toEqual([
      '001_first.sql',
      '002_second.sql',
      '010_third.sql'
    ])
    expect(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all()
    ).toEqual([{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'schema_migrations' }])
  })

  it('rejects two files carrying the same numeric prefix', () => {
    const dir = tempMigrationsDir()
    writeFileSync(join(dir, '001_a.sql'), 'CREATE TABLE a (v TEXT);')
    writeFileSync(join(dir, '001_b.sql'), 'CREATE TABLE b (v TEXT);')
    expect(() => openDatabase(':memory:', dir)).toThrow(/Duplicate migration id 1/)
  })

  it('rejects a missing migrations directory', () => {
    expect(() => openDatabase(':memory:', join(tmpdir(), 'millim-no-such-directory'))).toThrow(
      /Migrations directory not found/
    )
  })
})

describe('schema constraints', () => {
  let db: Database.Database
  beforeEach(() => {
    db = open()
  })

  it('stores the invoice totals as millime integers', () => {
    const { invoiceId } = seed(db)
    const row = db
      .prepare(
        `SELECT total_ht, total_vat, total_ttc, stamp_duty, withholding, net_to_pay
         FROM invoice WHERE id = ?`
      )
      .get(invoiceId) as Record<keyof typeof DUMMY_TOTALS, number>
    expect(row, 'the dummy amounts round-trip unchanged').toEqual(DUMMY_TOTALS)
    for (const [column, value] of Object.entries(row)) {
      expect(Number.isSafeInteger(value), `${column} is stored as an integer`).toBe(true)
    }
  })

  it('accepts every kind x status pair of the closed sets', () => {
    const { clientId } = seed(db)
    for (const kind of INVOICE_KINDS) {
      for (const status of INVOICE_STATUSES) {
        insertInvoiceRow(db, clientId, kind, status)
      }
    }
    const pairs = db
      .prepare('SELECT kind, status FROM invoice ORDER BY kind, status')
      .all() as { kind: string; status: string }[]
    expect(pairs.map(({ kind, status }) => `${kind}/${status}`)).toEqual([
      'credit_note/draft',
      'credit_note/issued',
      'invoice/draft',
      'invoice/issued',
      'invoice/issued' // the row created by seed()
    ])
  })

  // 'proforma', 'paid' and 'cancelled' no longer exist (2.1b): a paid or
  // cancelled invoice keeps status 'issued' and carries paid_at, or is offset
  // by a credit_note through original_invoice_id.
  it.each(REMOVED_VALUES)('rejects the removed value %s as a kind', (kind) => {
    const { clientId } = seed(db)
    for (const status of INVOICE_STATUSES) {
      expect(() => insertInvoiceRow(db, clientId, kind, status), `kind ${kind}`).toThrow(
        /CHECK constraint failed/
      )
    }
  })

  // 'paid_at' is written by updateInvoicePayment(); the invoice stays 'issued'.
  it('records payment in paid_at while the status stays issued', () => {
    const { invoiceId } = seed(db)
    db.prepare('UPDATE invoice SET paid_at = ? WHERE id = ?').run(NOW, invoiceId)
    expect(db.prepare('SELECT status, paid_at FROM invoice WHERE id = ?').get(invoiceId)).toEqual({
      status: 'issued',
      paid_at: NOW
    })
  })

  // updateInvoiceStatus() only ever moves draft -> issued.
  it('refuses a status update to a removed value', () => {
    const { clientId } = seed(db)
    const draftId = insertInvoiceRow(db, clientId, 'invoice', 'draft')
    for (const status of REMOVED_VALUES) {
      expect(
        () => db.prepare('UPDATE invoice SET status = ? WHERE id = ?').run(status, draftId),
        `status ${status}`
      ).toThrow(/CHECK constraint failed/)
    }
    expect(db.prepare('SELECT status FROM invoice WHERE id = ?').get(draftId)).toEqual({
      status: 'draft'
    })
  })

  // issueCreditNote() writes kind 'credit_note' + original_invoice_id.
  it('cancels through a credit note linked to the original invoice', () => {
    const { clientId, invoiceId } = seed(db)
    const creditId = db
      .prepare(
        `INSERT INTO invoice (kind, status, year, number, original_invoice_id, operation_date,
                              client_id, company_snapshot, client_snapshot, total_ht, total_vat,
                              total_ttc, created_at)
         VALUES ('credit_note', 'issued', 2026, 1, ?, '2026-12-19', ?, ?, ?,
                 ?, ?, ?, ?)`
      )
      .run(
        invoiceId,
        clientId,
        JSON.stringify({ legalName: 'Atelier Ben Ali', taxId: '1234567X/A/M/000' }),
        JSON.stringify({ name: 'Société Alfa' }),
        -DUMMY_TOTALS.total_ht,
        -DUMMY_TOTALS.total_vat,
        -DUMMY_TOTALS.total_ttc,
        NOW
      ).lastInsertRowid
    expect(db.prepare('SELECT original_invoice_id FROM invoice WHERE id = ?').get(creditId)).toEqual(
      { original_invoice_id: invoiceId }
    )
    expect(db.prepare('SELECT status FROM invoice WHERE id = ?').get(invoiceId)).toEqual({
      status: 'issued'
    })
  })

  it('rejects an unknown company vat_regime', () => {
    expect(() =>
      db
        .prepare(
          `INSERT INTO company (id, legal_name, tax_id, address, vat_regime)
           VALUES (1, 'X', '1234567X/A/M/000', 'Y', 'nil')`
        )
        .run()
    ).toThrow(/CHECK constraint failed/)
  })

  it('accepts only id 1 in company', () => {
    seed(db)
    expect(() =>
      db
        .prepare(
          `INSERT INTO company (id, legal_name, tax_id, address, vat_regime)
           VALUES (2, 'Second company', '1234567X/A/M/000', 'Y', 'real')`
        )
        .run()
    ).toThrow(/CHECK constraint failed/)
  })

  it('rejects an unknown client type', () => {
    expect(() =>
      db
        .prepare(`INSERT INTO client (type, name, created_at) VALUES ('administration', 'X', ?)`)
        .run(NOW)
    ).toThrow(/CHECK constraint failed/)
  })

  it('enforces UNIQUE (kind, year, number)', () => {
    const { clientId } = seed(db)
    expect(() =>
      db
        .prepare(
          `INSERT INTO invoice (kind, status, year, number, operation_date, client_id,
                                company_snapshot, client_snapshot, total_ht, total_vat, total_ttc, created_at)
           VALUES ('invoice', 'issued', 2026, 1, '2026-12-20', ?, '{}', '{}', 0, 0, 0, ?)`
        )
        .run(clientId, NOW)
    ).toThrow(/UNIQUE constraint failed: invoice.kind, invoice.year, invoice.number/)
  })

  it('lets drafts wait without a number and reuses a number across kinds', () => {
    const { clientId } = seed(db)
    const insert = db.prepare(
      `INSERT INTO invoice (kind, status, year, number, operation_date, client_id,
                            company_snapshot, client_snapshot, total_ht, total_vat, total_ttc, created_at)
       VALUES (?, 'draft', NULL, NULL, '2026-12-20', ?, '{}', '{}', 0, 0, 0, ?)`
    )
    expect(insert.run('invoice', clientId, NOW).changes).toBe(1)
    expect(insert.run('credit_note', clientId, NOW).changes).toBe(1)
    // seed() took (invoice, 2026, 1); the same year and number as a credit note
    // is a different document.
    expect(
      db
        .prepare(
          `INSERT INTO invoice (kind, status, year, number, operation_date, client_id,
                                company_snapshot, client_snapshot, total_ht, total_vat, total_ttc, created_at)
           VALUES ('credit_note', 'issued', 2026, 1, '2026-12-21', ?, '{}', '{}', 0, 0, 0, ?)`
        )
        .run(clientId, NOW).changes
    ).toBe(1)
  })

  it('requires both snapshots', () => {
    const { clientId } = seed(db)
    expect(() =>
      db
        .prepare(
          `INSERT INTO invoice (kind, status, operation_date, client_id, client_snapshot,
                                total_ht, total_vat, total_ttc, created_at)
           VALUES ('invoice', 'draft', '2026-12-19', ?, '{}', 0, 0, 0, ?)`
        )
        .run(clientId, NOW)
    ).toThrow(/NOT NULL constraint failed: invoice.company_snapshot/)
  })

  it('keeps snapshots as text so only valid JSON is stored', () => {
    const { invoiceId } = seed(db)
    const snapshot = JSON.stringify({ legalName: 'Atelier Ben Ali', vatRegime: 'real' })
    db.prepare('UPDATE invoice SET company_snapshot = ? WHERE id = ?').run(snapshot, invoiceId)
    expect(db.prepare('SELECT company_snapshot FROM invoice WHERE id = ?').get(invoiceId)).toEqual({
      company_snapshot: snapshot
    })
    expect(
      db.prepare('SELECT json_valid(company_snapshot) AS ok FROM invoice WHERE id = ?').get(invoiceId)
    ).toEqual({ ok: 1 })
    expect(db.prepare("SELECT json_valid('10 rue de l''Atelier, Tunis') AS ok").get()).toEqual({
      ok: 0
    })
  })

  it('stores line quantities in thousandths, discounts and rates in basis points', () => {
    const { invoiceId } = seed(db)
    db.prepare(
      `INSERT INTO invoice_line (invoice_id, position, description, quantity_thousandths,
                                 unit_price, discount_bp, vat_rate_bp, line_total_ht)
       VALUES (?, 1, 'Consulting', 1250, 120000, 1000, 1900, 135000)`
    ).run(invoiceId)
    expect(
      db
        .prepare('SELECT quantity_thousandths, unit_price, discount_bp, vat_rate_bp FROM invoice_line')
        .all()
    ).toEqual([
      { quantity_thousandths: 1250, unit_price: 120000, discount_bp: 1000, vat_rate_bp: 1900 }
    ])
  })

  it('keeps one VAT group per rate inside an invoice', () => {
    const { invoiceId } = seed(db)
    const insert = db.prepare(
      'INSERT INTO invoice_vat_group (invoice_id, rate_bp, base_ht, vat) VALUES (?, ?, ?, ?)'
    )
    insert.run(invoiceId, 1900, 150000, 28500)
    expect(() => insert.run(invoiceId, 1900, 1000, 190)).toThrow(
      /UNIQUE constraint failed: invoice_vat_group.invoice_id, invoice_vat_group.rate_bp/
    )
    expect(insert.run(invoiceId, 700, 40000, 2800).changes).toBe(1)
  })

  it('holds one sequence row per (kind, year)', () => {
    const insert = db.prepare('INSERT INTO sequence (kind, year, last_number) VALUES (?, ?, ?)')
    insert.run('invoice', 2026, 1)
    expect(() => insert.run('invoice', 2026, 2)).toThrow(
      /UNIQUE constraint failed: sequence.kind, sequence.year/
    )
    expect(insert.run('credit_note', 2026, 1).changes).toBe(1)
  })

  it('deletes the lines and VAT groups of a deleted invoice', () => {
    const { invoiceId } = seed(db)
    db.prepare(
      `INSERT INTO invoice_line (invoice_id, position, description, quantity_thousandths,
                                 unit_price, discount_bp, vat_rate_bp, line_total_ht)
       VALUES (?, 1, 'Consulting', 1000, 150000, 0, 1900, 150000)`
    ).run(invoiceId)
    db.prepare(
      'INSERT INTO invoice_vat_group (invoice_id, rate_bp, base_ht, vat) VALUES (?, 1900, 150000, 28500)'
    ).run(invoiceId)
    expect(db.prepare('DELETE FROM invoice WHERE id = ?').run(invoiceId).changes).toBe(1)
    expect(count(db, 'SELECT COUNT(*) AS n FROM invoice_line WHERE invoice_id = ?', invoiceId)).toBe(0)
    expect(
      count(db, 'SELECT COUNT(*) AS n FROM invoice_vat_group WHERE invoice_id = ?', invoiceId)
    ).toBe(0)
  })

  it('refuses to delete a client that still has invoices', () => {
    const { clientId } = seed(db)
    expect(() => db.prepare('DELETE FROM client WHERE id = ?').run(clientId)).toThrow(
      /FOREIGN KEY constraint failed/
    )
  })

  it('refuses an invoice pointing at a client that does not exist', () => {
    expect(() =>
      db
        .prepare(
          `INSERT INTO invoice (kind, status, operation_date, client_id, company_snapshot,
                                client_snapshot, total_ht, total_vat, total_ttc, created_at)
           VALUES ('invoice', 'draft', '2026-12-19', 9999, '{}', '{}', 0, 0, 0, ?)`
        )
        .run(NOW)
    ).toThrow(/FOREIGN KEY constraint failed/)
  })

  it('stores one setting value per key', () => {
    const insert = db.prepare('INSERT INTO setting (key, value) VALUES (?, ?)')
    insert.run('company.id', '1')
    expect(() => insert.run('company.id', '2')).toThrow(/UNIQUE constraint failed: setting.key/)
    db.prepare('UPDATE setting SET value = ? WHERE key = ?').run('2', 'company.id')
    expect(db.prepare('SELECT key, value FROM setting').all()).toEqual([
      { key: 'company.id', value: '2' }
    ])
  })
})
