import Database from 'better-sqlite3'
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
const MIGRATION_FILES = ['001_init.sql', '002_invoice_lifecycle.sql', '003_client_vat_registered.sql', '004_editable_invoices.sql', '005_single_invoice_date.sql', '006_delivery_notes.sql', '007_invoice_stamp_choice.sql', '008_quotes.sql', '009_quote_without_vat.sql']
const TABLES = [
  'company',
  'client',
  'product',
  'invoice',
  'invoice_line',
  'invoice_vat_group',
  'delivery_note',
  'quote',
  'quote_line',
  'sequence',
  'setting'
] as const

const NOW = '2026-12-19T10:00:00.000Z'

// Dummy test data, NOT tax rules. The numbers only have to be internally
// consistent (150 000 + 40 000 = 190 000); 40 000 is deliberately not 19 % of
// 150 000, and the 19 000 withholding has no verified rate behind it. Nothing in
// this file states what a real Tunisian invoice contains.
const DUMMY_TOTALS = {
  total_ht: 150000,
  total_vat: 40000,
  total_ttc: 190000,
  stamp_duty: 0,
  withholding: 19000,
  net_to_pay: 171000
} as const

// 'proforma', 'paid' and 'cancelled' are not statuses or kinds: a paid invoice stays
// 'issued' and gets paid_at, a cancelled one stays 'issued' and is offset by a
// credit_note linked through original_invoice_id.
const REMOVED_VALUES = ['proforma', 'paid', 'cancelled'] as const

const COMPANY_SNAPSHOT = JSON.stringify({ legalName: 'Atelier Ben Ali', taxId: '1234567X/A/M/000' })
const CLIENT_SNAPSHOT = JSON.stringify({ name: 'Société Alfa' })

// better-sqlite3 does not enable SQLITE_OPEN_URI, so a shared in-memory
// database is not available: reopening a database is tested with a real file.
const tempDirs: string[] = []
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}
const tempDbFile = (): string => join(tempDir('millim-db-'), 'millim.sqlite')

afterEach(() => {
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function open(uri = ':memory:'): Database.Database {
  return openDatabase(uri, MIGRATIONS_DIR)
}

function count(db: Database.Database, sql: string, ...params: unknown[]): number {
  const row = db.prepare(sql).get(...params) as { n: number }
  return row.n
}

function insertCompanyAndClient(db: Database.Database): number {
  db.prepare(
    `INSERT INTO company (id, legal_name, tax_id, address, vat_regime)
     VALUES (1, 'Atelier Ben Ali', '1234567X/A/M/000', '10 rue de l''Atelier, Tunis', 'real')`
  ).run()
  return Number(
    db
      .prepare(
        `INSERT INTO client (type, name, tax_id, address, created_at)
         VALUES ('company', 'Société Alfa', '0430900X/A/M/000', '10 avenue H. Bourguiba, Sfax', ?)`
      )
      .run(NOW).lastInsertRowid
  )
}

/** A complete issued invoice `2026/<number>` carrying the DUMMY_TOTALS amounts. */
function insertIssued(db: Database.Database, clientId: number, number = 1): number {
  return Number(
    db
      .prepare(
        `INSERT INTO invoice (
           kind, status, year, number, number_text, operation_date, issue_date, client_id,
           company_snapshot, client_snapshot, total_ht, total_vat, total_ttc,
           stamp_duty, withholding, net_to_pay, payment_method, created_at
         ) VALUES ('invoice', 'issued', 2026, @number, @numberText, '2026-12-19', '2026-12-19',
                   @clientId, @company, @client, @total_ht, @total_vat, @total_ttc,
                   @stamp_duty, @withholding, @net_to_pay, 'cash', @now)`
      )
      .run({
        number,
        numberText: `2026/${String(number).padStart(4, '0')}`,
        clientId,
        company: COMPANY_SNAPSHOT,
        client: CLIENT_SNAPSHOT,
        ...DUMMY_TOTALS,
        now: NOW
      }).lastInsertRowid
  )
}

/** A draft: no number, no snapshots, totals at 0. */
function insertDraft(db: Database.Database, clientId: number | null, kind = 'invoice', original: number | null = null): number {
  return Number(
    db
      .prepare(
        `INSERT INTO invoice (kind, status, client_id, total_ht, total_vat, total_ttc, original_invoice_id, created_at)
         VALUES (?, 'draft', ?, 0, 0, 0, ?, ?)`
      )
      .run(kind, clientId, original, NOW).lastInsertRowid
  )
}

/** A complete issued credit note `AV-2026/<number>` cancelling `original`. */
function insertCreditNote(db: Database.Database, clientId: number, original: number, number = 1): number {
  return Number(
    db
      .prepare(
        `INSERT INTO invoice (kind, status, year, number, number_text, original_invoice_id,
                              operation_date, issue_date, client_id, company_snapshot,
                              client_snapshot, total_ht, total_vat, total_ttc, net_to_pay, created_at)
         VALUES ('credit_note', 'issued', 2026, @number, @numberText, @original, '2026-12-20',
                 '2026-12-20', @clientId, @company, @client, -150000, -40000, -190000, -171000, @now)`
      )
      .run({
        number,
        numberText: `AV-2026/${String(number).padStart(4, '0')}`,
        original,
        clientId,
        company: COMPANY_SNAPSHOT,
        client: CLIENT_SNAPSHOT,
        now: NOW
      }).lastInsertRowid
  )
}

function insertLine(db: Database.Database, invoiceId: number, position = 1): void {
  db.prepare(
    `INSERT INTO invoice_line (invoice_id, position, description, quantity_thousandths,
                               unit_price, discount_bp, vat_rate_bp, line_total_ht)
     VALUES (?, ?, 'Consulting', 1250, 120000, 1000, 1900, 135000)`
  ).run(invoiceId, position)
}

describe('openDatabase', () => {
  it('creates every table of the schema', () => {
    const db = open()
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as { name: string }[]
    const created = new Set(names.map((row) => row.name))
    expect(created.has('schema_migrations'), 'missing table schema_migrations').toBe(true)
    for (const table of TABLES) expect(created.has(table), `missing table ${table}`).toBe(true)
    expect(created.has('invoice_new'), 'the rebuild table is renamed away').toBe(false)
  })

  it('enables foreign keys on the connection it returns', () => {
    expect(open().pragma('foreign_keys', { simple: true })).toBe(1)
  })

  it('records every migration once, the last one being CURRENT_SCHEMA_VERSION', () => {
    const records = appliedMigrations(open())
    expect(records.map((record) => record.filename)).toEqual(MIGRATION_FILES)
    expect(records.map((record) => record.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(CURRENT_SCHEMA_VERSION).toBe(records.at(-1)?.id)
  })
})

describe('applyMigrations', () => {
  it('returns [] on a database that is already up to date', () => {
    const db = open()
    expect(appliedMigrations(db)).toHaveLength(MIGRATION_FILES.length)
    expect(applyMigrations(db, MIGRATIONS_DIR)).toEqual([])
  })

  it('creates the schema when the file does not exist yet, and applies nothing on reopen', () => {
    const file = tempDbFile()
    const first = openDatabase(file, MIGRATIONS_DIR)
    expect(appliedMigrations(first).map((record) => record.filename)).toEqual(MIGRATION_FILES)
    first.close()

    const second = openDatabase(file, MIGRATIONS_DIR)
    expect(applyMigrations(second, MIGRATIONS_DIR)).toEqual([])
    const records = appliedMigrations(second)
    expect(records).toHaveLength(MIGRATION_FILES.length)
    expect(Number.isNaN(Date.parse(records[0]?.applied_at ?? '')), 'applied_at is an ISO timestamp').toBe(
      false
    )
    second.close()
  })

  it('leaves existing data untouched when re-run', () => {
    const file = tempDbFile()
    const db = openDatabase(file, MIGRATIONS_DIR)
    insertIssued(db, insertCompanyAndClient(db))
    expect(applyMigrations(db, MIGRATIONS_DIR)).toEqual([])
    db.close()

    const reopened = openDatabase(file, MIGRATIONS_DIR)
    expect(count(reopened, 'SELECT COUNT(*) AS n FROM invoice')).toBe(1)
    expect(count(reopened, 'SELECT COUNT(*) AS n FROM client')).toBe(1)
    reopened.close()
  })

  it('applies every file in filename order and ignores non-migration files', () => {
    const dir = tempDir('millim-migrations-')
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
    const dir = tempDir('millim-migrations-')
    writeFileSync(join(dir, '001_a.sql'), 'CREATE TABLE a (v TEXT);')
    writeFileSync(join(dir, '001_b.sql'), 'CREATE TABLE b (v TEXT);')
    expect(() => openDatabase(':memory:', dir)).toThrow(/Duplicate migration id 1/)
  })

  it('rejects a missing migrations directory', () => {
    expect(() => openDatabase(':memory:', join(tmpdir(), 'millim-no-such-directory'))).toThrow(
      /Migrations directory not found/
    )
  })

  it('rolls back a migration that leaves a dangling foreign key, and keeps keys on', () => {
    const dir = tempDir('millim-migrations-')
    writeFileSync(
      join(dir, '001_a.sql'),
      'CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (p_id INTEGER REFERENCES p (id)); INSERT INTO c VALUES (7);'
    )
    const db = new Database(':memory:')
    expect(() => applyMigrations(db, dir)).toThrow(/foreign key violation/)
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'c'").all()).toEqual([])
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
  })
})

describe('upgrade from schema 1 (task 8.2)', () => {
  /** A file database at schema 1 only, as the first build would have left it. */
  function openSchemaOne(file: string): Database.Database {
    const dir = tempDir('millim-v1-')
    copyFileSync(join(MIGRATIONS_DIR, '001_init.sql'), join(dir, '001_init.sql'))
    return openDatabase(file, dir)
  }

  it('keeps every row, computes the printed number and keeps the lines of each invoice', () => {
    const file = tempDbFile()
    const v1 = openSchemaOne(file)
    const clientId = insertCompanyAndClient(v1)
    // Under schema 1 an issued row had no number_text and nullable stamp/withholding/net.
    const issued = Number(
      v1
        .prepare(
          `INSERT INTO invoice (kind, status, year, number, operation_date, issue_date, client_id,
                                company_snapshot, client_snapshot, total_ht, total_vat, total_ttc,
                                stamp_duty, withholding, net_to_pay, created_at)
           VALUES ('invoice', 'issued', 2026, 7, '2026-12-19', '2026-12-19', ?, ?, ?, 100000, 19000,
                   119000, NULL, NULL, NULL, ?)`
        )
        .run(clientId, COMPANY_SNAPSHOT, CLIENT_SNAPSHOT, NOW).lastInsertRowid
    )
    const draft = Number(
      v1
        .prepare(
          `INSERT INTO invoice (kind, status, operation_date, client_id, company_snapshot, client_snapshot,
                                total_ht, total_vat, total_ttc, created_at)
           VALUES ('invoice', 'draft', '2026-12-20', ?, '{}', '{}', 0, 0, 0, ?)`
        )
        .run(clientId, NOW).lastInsertRowid
    )
    insertLine(v1, issued, 1)
    insertLine(v1, issued, 2)
    insertLine(v1, draft, 1)
    v1.prepare("INSERT INTO sequence (kind, year, last_number) VALUES ('invoice', 2026, 7)").run()
    v1.prepare("INSERT INTO setting (key, value) VALUES ('ui.language', '\"ar\"')").run()
    v1.close()

    const db = openDatabase(file, MIGRATIONS_DIR)
    expect(appliedMigrations(db).map((record) => record.filename)).toEqual(MIGRATION_FILES)
    expect(
      db
        .prepare('SELECT id, status, number_text, stamp_duty, withholding, net_to_pay FROM invoice ORDER BY id')
        .all()
    ).toEqual([
      { id: issued, status: 'issued', number_text: '2026/0007', stamp_duty: 0, withholding: 0, net_to_pay: 119000 },
      { id: draft, status: 'draft', number_text: null, stamp_duty: 0, withholding: 0, net_to_pay: 0 }
    ])
    expect(count(db, 'SELECT COUNT(*) AS n FROM invoice_line WHERE invoice_id = ?', issued)).toBe(2)
    expect(count(db, 'SELECT COUNT(*) AS n FROM invoice_line WHERE invoice_id = ?', draft)).toBe(1)
    expect(db.prepare('SELECT withholding_agent FROM client').get()).toEqual({ withholding_agent: 0 })
    expect(db.prepare('SELECT last_number FROM sequence').get()).toEqual({ last_number: 7 })
    expect(db.prepare('SELECT value FROM setting').get()).toEqual({ value: '"ar"' })
    // The rebuilt table still enforces the keys the lines point through.
    expect(db.pragma('foreign_key_check')).toEqual([])
    expect(() => db.prepare('UPDATE invoice SET number = 8 WHERE id = ?').run(issued)).toThrow(/cannot be changed/)
    db.close()
  })
})

describe('upgrade from schema 2', () => {
  it('marks as not subject to VAT only the Tunisian clients whose matricule has VAT code N', () => {
    const file = tempDbFile()
    const dir = tempDir('millim-v2-')
    for (const name of ['001_init.sql', '002_invoice_lifecycle.sql']) {
      copyFileSync(join(MIGRATIONS_DIR, name), join(dir, name))
    }
    const v2 = openDatabase(file, dir)
    const insert = v2.prepare('INSERT INTO client (type, name, tax_id, address, created_at) VALUES (?, ?, ?, ?, ?)')
    const rows: [string, string, string | null][] = [
      ['company', 'Code A', '0430900X/A/M/000'],
      ['company', 'Code N', '0430900X/N/M/000'],
      ['individual', 'Particulier code N', '1585111C/N/C/001'],
      ['individual', 'Sans matricule', null],
      // A foreign identifier is free text: it is not read, even if it looks Tunisian.
      ['foreign', 'Étranger', '0430900X/N/M/000']
    ]
    for (const [type, name, taxId] of rows) insert.run(type, name, taxId, 'Tunis', NOW)
    v2.close()

    const db = openDatabase(file, MIGRATIONS_DIR)
    expect(appliedMigrations(db).map((record) => record.filename)).toEqual(MIGRATION_FILES)
    expect(db.prepare('SELECT name, vat_registered FROM client ORDER BY id').all()).toEqual([
      { name: 'Code A', vat_registered: 1 },
      { name: 'Code N', vat_registered: 0 },
      { name: 'Particulier code N', vat_registered: 0 },
      { name: 'Sans matricule', vat_registered: 1 },
      { name: 'Étranger', vat_registered: 1 }
    ])
    db.close()
  })
})

describe('upgrade from schema 8', () => {
  it('keeps each quote, its lines and total HT, drops its VAT and then allows a quote without client', () => {
    const file = tempDbFile()
    const dir = tempDir('millim-v8-')
    for (const name of MIGRATION_FILES.slice(0, 8)) copyFileSync(join(MIGRATIONS_DIR, name), join(dir, name))
    const v8 = openDatabase(file, dir)
    v8.prepare("INSERT INTO client (type, name, address, created_at) VALUES ('company', 'Société Alfa', 'Sfax', ?)").run(NOW)
    v8.prepare(
      `INSERT INTO quote (year, number, number_text, date, client_id, company_snapshot, client_snapshot,
                          total_ht, total_vat, total_ttc, created_at)
       VALUES (2026, 1, 'DV-2026/0001', '2026-12-20', 1, ?, ?, 207500, 38525, 246025, ?)`
    ).run(COMPANY_SNAPSHOT, CLIENT_SNAPSHOT, NOW)
    v8.prepare(
      `INSERT INTO quote_line (quote_id, position, description, quantity_thousandths, unit_price, vat_rate_bp, line_total_ht)
       VALUES (1, 1, 'Chaises', 4000, 50000, 1900, 200000), (1, 2, 'Câble', 2500, 3000, 700, 7500)`
    ).run()
    v8.prepare('INSERT INTO quote_vat_group (quote_id, rate_bp, base_ht, vat) VALUES (1, 1900, 200000, 38000), (1, 700, 7500, 525)').run()
    v8.close()

    const db = openDatabase(file, MIGRATIONS_DIR)
    expect(appliedMigrations(db).map((record) => record.filename)).toEqual(MIGRATION_FILES)
    expect(db.prepare('SELECT id, number_text, client_id, client_snapshot, total_ht FROM quote').all()).toEqual([
      { id: 1, number_text: 'DV-2026/0001', client_id: 1, client_snapshot: CLIENT_SNAPSHOT, total_ht: 207500 }
    ])
    expect(db.prepare('SELECT * FROM quote_line ORDER BY position').all()).toEqual([
      { quote_id: 1, position: 1, description: 'Chaises', quantity_thousandths: 4000, unit_price: 50000, line_total_ht: 200000 },
      { quote_id: 1, position: 2, description: 'Câble', quantity_thousandths: 2500, unit_price: 3000, line_total_ht: 7500 }
    ])
    expect(db.prepare("SELECT COUNT(*) FROM sqlite_master WHERE name IN ('quote_vat_group', 'quote_new')").pluck().get()).toBe(0)

    const insert = db.prepare(
      `INSERT INTO quote (year, number, number_text, date, client_id, company_snapshot, client_snapshot, total_ht, created_at)
       VALUES (2026, @number, 'DV', '2026-12-21', @clientId, ?, @clientSnapshot, 0, ?)`
    )
    insert.run(COMPANY_SNAPSHOT, NOW, { number: 2, clientId: null, clientSnapshot: null })
    // The client and its snapshot are absent together or present together.
    expect(() => insert.run(COMPANY_SNAPSHOT, NOW, { number: 3, clientId: null, clientSnapshot: CLIENT_SNAPSHOT })).toThrow(/CHECK/)
    expect(() => insert.run(COMPANY_SNAPSHOT, NOW, { number: 3, clientId: 1, clientSnapshot: null })).toThrow(/CHECK/)
    // The quote lines still cascade from their quote after the rebuild.
    db.prepare('DELETE FROM quote WHERE id = 1').run()
    expect(db.prepare('SELECT COUNT(*) FROM quote_line').pluck().get()).toBe(0)
    db.close()
  })
})

describe('schema constraints', () => {
  let db: Database.Database
  let clientId: number
  beforeEach(() => {
    db = open()
    clientId = insertCompanyAndClient(db)
  })

  it('stores the invoice totals as millime integers', () => {
    const invoiceId = insertIssued(db, clientId)
    const row = db
      .prepare(
        `SELECT total_ht, total_vat, total_ttc, stamp_duty, withholding, net_to_pay
         FROM invoice WHERE id = ?`
      )
      .get(invoiceId) as Record<keyof typeof DUMMY_TOTALS, number>
    expect(row).toEqual(DUMMY_TOTALS)
  })

  it.each(REMOVED_VALUES)('rejects the removed value %s as a kind and as a status', (value) => {
    expect(() => insertDraft(db, clientId, value)).toThrow(/CHECK constraint failed/)
    const draftId = insertDraft(db, clientId)
    expect(() => db.prepare('UPDATE invoice SET status = ? WHERE id = ?').run(value, draftId)).toThrow(
      /CHECK constraint failed/
    )
  })

  it('lets a draft wait without client, operation date, snapshots or number', () => {
    const draftId = insertDraft(db, null)
    expect(db.prepare('SELECT status, client_id, number, company_snapshot FROM invoice WHERE id = ?').get(draftId)).toEqual({
      status: 'draft',
      client_id: null,
      number: null,
      company_snapshot: null
    })
  })

  it.each([
    ['number_text', 'NULL'],
    ['issue_date', 'NULL'],
    ['operation_date', 'NULL'],
    ['client_id', 'NULL'],
    ['company_snapshot', 'NULL'],
    ['client_snapshot', 'NULL']
  ])('refuses to mark a draft issued while %s is missing', (column) => {
    const draftId = insertDraft(db, clientId)
    const values: Record<string, unknown> = {
      number_text: '2026/0001',
      issue_date: '2026-12-20',
      operation_date: '2026-12-20',
      client_id: clientId,
      company_snapshot: COMPANY_SNAPSHOT,
      client_snapshot: CLIENT_SNAPSHOT
    }
    values[column] = null
    expect(() =>
      db
        .prepare(
          `UPDATE invoice SET status = 'issued', year = 2026, number = 1, number_text = @number_text,
             issue_date = @issue_date, operation_date = @operation_date, client_id = @client_id,
             company_snapshot = @company_snapshot, client_snapshot = @client_snapshot
           WHERE id = @id`
        )
        .run({ ...values, id: draftId })
    ).toThrow(/CHECK constraint failed/)
  })

  it('refuses a number or a payment on a draft', () => {
    const draftId = insertDraft(db, clientId)
    expect(() => db.prepare('UPDATE invoice SET number = 1, year = 2026 WHERE id = ?').run(draftId)).toThrow(
      /CHECK constraint failed/
    )
    expect(() => db.prepare("UPDATE invoice SET paid_at = '2026-12-20' WHERE id = ?").run(draftId)).toThrow(
      /CHECK constraint failed/
    )
  })

  it('refuses a snapshot that is not JSON', () => {
    const draftId = insertDraft(db, clientId)
    expect(() =>
      db.prepare("UPDATE invoice SET company_snapshot = '10 rue de l''Atelier' WHERE id = ?").run(draftId)
    ).toThrow(/CHECK constraint failed/)
  })

  it('records payment in paid_at while the status stays issued, and lets it be cleared', () => {
    const invoiceId = insertIssued(db, clientId)
    db.prepare("UPDATE invoice SET paid_at = '2026-12-21' WHERE id = ?").run(invoiceId)
    expect(db.prepare('SELECT status, paid_at FROM invoice WHERE id = ?').get(invoiceId)).toEqual({
      status: 'issued',
      paid_at: '2026-12-21'
    })
    db.prepare('UPDATE invoice SET paid_at = NULL WHERE id = ?').run(invoiceId)
    expect(db.prepare('SELECT paid_at FROM invoice WHERE id = ?').get(invoiceId)).toEqual({ paid_at: null })
  })

  it.each([
    ['number', 9],
    ['number_text', '2026/0099'],
    ['year', 2027],
    ['issue_date', '2027-01-01'],
    ['issue_date', '2025-12-31'],
    ['kind', 'credit_note'],
    ['status', 'draft']
  ])('refuses to set %s to %s on an issued invoice', (column, value) => {
    const invoiceId = insertIssued(db, clientId)
    expect(() => db.prepare(`UPDATE invoice SET ${column} = ? WHERE id = ?`).run(value, invoiceId)).toThrow(
      /cannot be changed/
    )
  })

  it('lets the content of an issued invoice change, its date within its year and its lines and VAT groups included', () => {
    const invoiceId = insertIssued(db, clientId)
    db.prepare(
      `UPDATE invoice SET total_ttc = 1, client_snapshot = '{}', operation_date = '2026-01-01',
         issue_date = '2026-01-01', payment_method = 'cheque' WHERE id = ?`
    ).run(invoiceId)
    expect(db.prepare('SELECT total_ttc, payment_method, issue_date FROM invoice WHERE id = ?').get(invoiceId)).toEqual({
      total_ttc: 1,
      payment_method: 'cheque',
      issue_date: '2026-01-01'
    })
    insertLine(db, invoiceId)
    insertLine(db, invoiceId, 2)
    db.prepare('UPDATE invoice_line SET unit_price = 1 WHERE invoice_id = ?').run(invoiceId)
    expect(db.prepare('DELETE FROM invoice_line WHERE invoice_id = ? AND position = 2').run(invoiceId).changes).toBe(1)
    db.prepare('INSERT INTO invoice_vat_group (invoice_id, rate_bp, base_ht, vat) VALUES (?, 1900, 1, 0)').run(invoiceId)
    db.prepare('UPDATE invoice_vat_group SET vat = 9 WHERE invoice_id = ?').run(invoiceId)
    expect(db.prepare('SELECT unit_price FROM invoice_line WHERE invoice_id = ?').all(invoiceId)).toEqual([{ unit_price: 1 }])
    expect(db.prepare('DELETE FROM invoice_vat_group WHERE invoice_id = ?').run(invoiceId).changes).toBe(1)
  })

  it('deletes an issued invoice and a draft with their lines and groups', () => {
    for (const id of [insertIssued(db, clientId), insertDraft(db, clientId)]) {
      insertLine(db, id)
      db.prepare('INSERT INTO invoice_vat_group (invoice_id, rate_bp, base_ht, vat) VALUES (?, 1900, 1, 0)').run(id)
      expect(db.prepare('DELETE FROM invoice WHERE id = ?').run(id).changes).toBe(1)
      expect(count(db, 'SELECT COUNT(*) AS n FROM invoice_line WHERE invoice_id = ?', id)).toBe(0)
      expect(count(db, 'SELECT COUNT(*) AS n FROM invoice_vat_group WHERE invoice_id = ?', id)).toBe(0)
    }
  })

  it('requires a credit note to point at an original, and an invoice not to', () => {
    const invoiceId = insertIssued(db, clientId)
    expect(() => insertDraft(db, clientId, 'credit_note', null)).toThrow(/CHECK constraint failed/)
    expect(() => insertDraft(db, clientId, 'invoice', invoiceId)).toThrow(/CHECK constraint failed/)
    const creditId = insertCreditNote(db, clientId, invoiceId)
    expect(db.prepare('SELECT original_invoice_id FROM invoice WHERE id = ?').get(creditId)).toEqual({
      original_invoice_id: invoiceId
    })
  })

  it('cancels an invoice with one credit note only, and never records a payment on a credit note', () => {
    const invoiceId = insertIssued(db, clientId)
    const creditId = insertCreditNote(db, clientId, invoiceId, 1)
    expect(() => insertCreditNote(db, clientId, invoiceId, 2)).toThrow(/UNIQUE constraint failed: invoice.original_invoice_id/)
    expect(() => db.prepare("UPDATE invoice SET paid_at = '2026-12-21' WHERE id = ?").run(creditId)).toThrow(
      /CHECK constraint failed/
    )
  })

  it('enforces UNIQUE (kind, year, number) and reuses a number across kinds', () => {
    const invoiceId = insertIssued(db, clientId, 1)
    expect(() => insertIssued(db, clientId, 1)).toThrow(
      /UNIQUE constraint failed: invoice.kind, invoice.year, invoice.number/
    )
    expect(() => insertCreditNote(db, clientId, invoiceId, 1)).not.toThrow()
  })

  it('stores line quantities in thousandths, discounts and rates in basis points', () => {
    insertLine(db, insertDraft(db, clientId))
    expect(
      db.prepare('SELECT quantity_thousandths, unit_price, discount_bp, vat_rate_bp FROM invoice_line').all()
    ).toEqual([{ quantity_thousandths: 1250, unit_price: 120000, discount_bp: 1000, vat_rate_bp: 1900 }])
  })

  it('keeps one VAT group per rate inside an invoice', () => {
    const draftId = insertDraft(db, clientId)
    const insert = db.prepare('INSERT INTO invoice_vat_group (invoice_id, rate_bp, base_ht, vat) VALUES (?, ?, ?, ?)')
    insert.run(draftId, 1900, 150000, 28500)
    expect(() => insert.run(draftId, 1900, 1000, 190)).toThrow(
      /UNIQUE constraint failed: invoice_vat_group.invoice_id, invoice_vat_group.rate_bp/
    )
    expect(insert.run(draftId, 700, 40000, 2800).changes).toBe(1)
  })

  it('holds one sequence row per (kind, year)', () => {
    const insert = db.prepare('INSERT INTO sequence (kind, year, last_number) VALUES (?, ?, ?)')
    insert.run('invoice', 2026, 1)
    expect(() => insert.run('invoice', 2026, 2)).toThrow(/UNIQUE constraint failed: sequence.kind, sequence.year/)
    expect(insert.run('credit_note', 2026, 1).changes).toBe(1)
  })

  it('refuses an unknown company vat_regime, a second company row and an unknown client type', () => {
    expect(() =>
      db.prepare("UPDATE company SET vat_regime = 'nil' WHERE id = 1").run()
    ).toThrow(/CHECK constraint failed/)
    expect(() =>
      db
        .prepare(
          `INSERT INTO company (id, legal_name, tax_id, address, vat_regime)
           VALUES (2, 'Second company', '1234567X/A/M/000', 'Y', 'real')`
        )
        .run()
    ).toThrow(/CHECK constraint failed/)
    expect(() =>
      db.prepare(`INSERT INTO client (type, name, created_at) VALUES ('administration', 'X', ?)`).run(NOW)
    ).toThrow(/CHECK constraint failed/)
  })

  it('accepts only 0 or 1 as a withholding agent flag', () => {
    expect(() => db.prepare('UPDATE client SET withholding_agent = 2').run()).toThrow(/CHECK constraint failed/)
  })

  it('takes a new client as subject to VAT and accepts only 0 or 1 as that flag', () => {
    expect(db.prepare('SELECT vat_registered FROM client WHERE id = ?').get(clientId)).toEqual({ vat_registered: 1 })
    expect(() => db.prepare('UPDATE client SET vat_registered = 2').run()).toThrow(/CHECK constraint failed/)
  })

  it('refuses to delete a client that still has invoices, or to point at a missing client', () => {
    insertIssued(db, clientId)
    expect(() => db.prepare('DELETE FROM client WHERE id = ?').run(clientId)).toThrow(/FOREIGN KEY constraint failed/)
    expect(() => insertDraft(db, 9999)).toThrow(/FOREIGN KEY constraint failed/)
  })

  it('stores one setting value per key', () => {
    const insert = db.prepare('INSERT INTO setting (key, value) VALUES (?, ?)')
    insert.run('company.id', '1')
    expect(() => insert.run('company.id', '2')).toThrow(/UNIQUE constraint failed: setting.key/)
  })
})
