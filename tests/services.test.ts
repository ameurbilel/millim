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
import { createCreditNote, createInvoice } from '../src/main/services/invoices'
import { vatSummary } from '../src/main/services/reports'
import { DEFAULT_NUMBER_FORMAT } from '../src/shared/numbering'
import { basisPointsToPercent, millimesToCsvAmount, vatSummaryToCsv } from '../src/shared/reports'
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
})

describe('vatSummary and CSV (task 7.3)', () => {
  it('sums base and VAT per month and rate, credit notes negative, with the year total', () => {
    seedIssued(db, '2026-11-10', [{ price: 100000, rate: 1900 }, { price: 50000, rate: 700 }])
    const december = seedIssued(db, '2026-12-05', [{ price: 200000, rate: 1900 }])
    createCreditNote(db, december, '2026-12-20')
    seedIssued(db, '2027-01-02', [{ price: 999000, rate: 1900 }])

    const summary = vatSummary(db, 2026)
    expect(summary.months.map((month) => month.period)).toEqual(['2026-11', '2026-12'])
    expect(summary.months[0]?.groups).toEqual([
      { rateBp: 1900, baseHt: 100000, vat: 19000 },
      { rateBp: 700, baseHt: 50000, vat: 3500 }
    ])
    expect(summary.months[1]).toMatchObject({ documentCount: 2, totalHt: 0, totalVat: 0, groups: [{ rateBp: 1900, baseHt: 0, vat: 0 }] })
    expect(summary.total).toMatchObject({ documentCount: 3, totalHt: 150000, totalVat: 22500, untaxedHt: 0 })
  })

  it('formats amounts and rates for a French spreadsheet', () => {
    expect(millimesToCsvAmount(478551)).toBe('478,551')
    expect(millimesToCsvAmount(-5)).toBe('-0,005')
    expect(basisPointsToPercent(1900)).toBe('19')
    expect(basisPointsToPercent(750)).toBe('7,5')
    seedIssued(db, '2026-11-10', [{ price: 100000, rate: 1900 }])
    const csv = vatSummaryToCsv(vatSummary(db, 2026))
    expect(csv.startsWith('\uFEFFPériode;Taux TVA (%);Base HT (TND);TVA (TND)\r\n')).toBe(true)
    expect(csv).toContain('2026-11;19;100,000;19,000\r\n')
    expect(csv).toContain('Total 2026;1;100,000;19,000;119,000;0,000;0,000\r\n')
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
