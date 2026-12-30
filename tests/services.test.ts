import type Database from 'better-sqlite3'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import { openDatabase } from '../src/main/db'
import { createClient } from '../src/main/repositories/client'
import { saveCompany } from '../src/main/repositories/company'
import { createProduct } from '../src/main/repositories/product'
import {
  getLanguage,
  getNumberFormat,
  getTaxConfig,
  saveLanguage,
  saveNumberFormat,
  saveTaxConfig
} from '../src/main/repositories/settings'
import { assertMillimDatabase, backupDatabase, restoreDatabase } from '../src/main/services/backup'
import { createInvoice } from '../src/main/services/invoices'
import { DEFAULT_NUMBER_FORMAT } from '../src/shared/numbering'
import { numberFormatSchema } from '../src/shared/schemas'
import { defaultTaxConfig } from '../src/shared/tax-rules'

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url))

let db: Database.Database
const dirs: string[] = []

beforeEach(() => {
  db = openDatabase(':memory:', MIGRATIONS_DIR)
})

afterEach(() => {
  if (db.open) db.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function seedIssued(target: Database.Database, issueDate: string, lines: { price: number; rate: number }[]): number {
  if (target.prepare('SELECT COUNT(*) AS n FROM company').pluck().get() === 0) {
    saveCompany(target, { legalName: 'Atelier', taxId: '1234567X/A/M/000', address: 'Tunis', vatRegime: 'real' })
  }
  const client = createClient(target, { type: 'individual', name: 'Client', address: 'Sfax' })
  return createInvoice(target, {
    clientId: client.id,
    date: issueDate,
    paymentMethod: null,
    lines: lines.map((line) => ({
      description: 'Service',
      quantityThousandths: 1000,
      unitPriceMillimes: line.price,
      discountBp: 0,
      vatRateBp: line.rate
    }))
  }).id
}

describe('settings repository', () => {
  it('reads the defaults while nothing is saved', () => {
    expect(getTaxConfig(db)).toEqual(defaultTaxConfig())
    expect(getNumberFormat(db)).toEqual(DEFAULT_NUMBER_FORMAT)
    expect(getLanguage(db)).toBe('fr')
  })

  it('saves an edited VAT rate list sorted descending, and the product form follows it', () => {
    saveTaxConfig(db, { vatRatesBp: [700, 1900, 900], stampDutyMillimes: null, withholding: null })
    expect(getTaxConfig(db).vatRatesBp).toEqual([1900, 900, 700])
    expect(createProduct(db, { label: 'Nouveau', unitPriceMillimes: 1000, vatRateBp: 900 }).vatRateBp).toBe(900)
    expect(() => createProduct(db, { label: 'Ancien', unitPriceMillimes: 1000, vatRateBp: 1300 })).toThrow(
      /1900, 900, 700/
    )
  })

  it.each([
    [{ vatRatesBp: [], stampDutyMillimes: null, withholding: null }],
    [{ vatRatesBp: [1900, 1900], stampDutyMillimes: null, withholding: null }],
    [{ vatRatesBp: [10001], stampDutyMillimes: null, withholding: null }],
    [{ vatRatesBp: [1900], stampDutyMillimes: 1.5, withholding: null }],
    [{ vatRatesBp: [1900], stampDutyMillimes: null, withholding: { rateBp: 0, thresholdMillimes: 0 } }]
  ])('refuses an invalid tax config %j and keeps the previous one', (input) => {
    expect(() => saveTaxConfig(db, input)).toThrow(ZodError)
    expect(getTaxConfig(db)).toEqual(defaultTaxConfig())
  })

  it('refuses identical prefixes and a digit count outside 1-8', () => {
    expect(() => saveNumberFormat(db, { invoicePrefix: 'X', creditNotePrefix: 'X', digits: 4 })).toThrow(/different prefixes/)
    expect(() => saveNumberFormat(db, { invoicePrefix: '', creditNotePrefix: 'AV-', digits: 9 })).toThrow(ZodError)
    expect(saveLanguage(db, 'ar')).toBe('ar')
    expect(() => saveLanguage(db, 'en')).toThrow(ZodError)
  })

  it('defaults the delivery-note prefix of an older format and refuses one shared with invoices', () => {
    expect(numberFormatSchema.parse({ invoicePrefix: '', creditNotePrefix: 'AV-', digits: 4 }).deliveryNotePrefix).toBe(
      'BL-'
    )
    const refused = numberFormatSchema.safeParse({
      invoicePrefix: 'F-',
      creditNotePrefix: 'AV-',
      deliveryNotePrefix: 'F-',
      digits: 4
    })
    expect(refused.error?.issues.map((issue) => issue.path)).toEqual([['deliveryNotePrefix']])
  })

  it('defaults the quote prefix of an older format and refuses one shared with another series', () => {
    expect(numberFormatSchema.parse({ invoicePrefix: '', creditNotePrefix: 'AV-', digits: 4 }).quotePrefix).toBe('DV-')
    const refused = numberFormatSchema.safeParse({
      invoicePrefix: '',
      creditNotePrefix: 'AV-',
      quotePrefix: 'BL-',
      digits: 4
    })
    expect(refused.error?.issues.map((issue) => issue.path)).toEqual([['quotePrefix']])
  })
})

describe('backup and restore (task 7.4)', () => {
  function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'millim-backup-'))
    dirs.push(dir)
    return dir
  }

  it('restores a backup into a fresh installation with the same invoices', async () => {
    const dir = tempDir()
    const source = openDatabase(join(dir, 'source.db'), MIGRATIONS_DIR)
    seedIssued(source, '2026-12-05', [{ price: 200000, rate: 1900 }])
    await backupDatabase(source, join(dir, 'backup.db'))
    source.close()

    const liveFile = join(dir, 'live.db')
    const fresh = openDatabase(liveFile, MIGRATIONS_DIR)
    const restored = restoreDatabase(fresh, liveFile, join(dir, 'backup.db'), MIGRATIONS_DIR)
    try {
      expect(restored.prepare('SELECT number_text, total_ttc FROM invoice').all()).toEqual([
        { number_text: '2026/0001', total_ttc: 238000 }
      ])
      expect(existsSync(`${liveFile}.before-restore`)).toBe(true)
    } finally {
      restored.close()
    }
  })

  it('refuses a file that is not a Millim database without touching the live one', () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'notes.db'), 'hello')
    expect(() => assertMillimDatabase(join(dir, 'notes.db'))).toThrow(/not a Millim backup|cannot be opened/)

    const liveFile = join(dir, 'live.db')
    const live = openDatabase(liveFile, MIGRATIONS_DIR)
    expect(() => restoreDatabase(live, liveFile, join(dir, 'notes.db'), MIGRATIONS_DIR)).toThrow()
    expect(live.open).toBe(true)
    live.close()
    expect(readFileSync(join(dir, 'notes.db'), 'utf8')).toBe('hello')
  })

  it('refuses a backup from a newer schema', () => {
    const dir = tempDir()
    const newer = openDatabase(join(dir, 'newer.db'), MIGRATIONS_DIR)
    newer.prepare("INSERT INTO schema_migrations (id, filename, applied_at) VALUES (99, '099_future.sql', 'x')").run()
    newer.close()
    expect(() => assertMillimDatabase(join(dir, 'newer.db'))).toThrow(/newer version/)
  })
})
