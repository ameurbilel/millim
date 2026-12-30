import type Database from 'better-sqlite3'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import { openDatabase } from '../src/main/db'
import { AppError } from '../src/main/errors'
import { createClient, deleteClient, updateClient } from '../src/main/repositories/client'
import { saveCompany } from '../src/main/repositories/company'
import { getQuote, listQuotes } from '../src/main/repositories/quote'
import { saveNumberFormat, saveTaxConfig, getTaxConfig } from '../src/main/repositories/settings'
import { createQuote, deleteQuote, updateQuote } from '../src/main/services/quotes'
import type { QuoteInput } from '../src/shared/documents'

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url))
const TODAY = '2026-12-20'

const LINES: QuoteInput['lines'] = [
  { description: 'Chaises', quantityThousandths: 4000, unitPriceMillimes: 50000, vatRateBp: 1900 },
  { description: 'Câble', quantityThousandths: 2500, unitPriceMillimes: 3000, vatRateBp: 700 }
]

const CLIENT = { type: 'company', name: 'Société Alfa', address: 'Sfax', taxId: '0430900X/A/M/000' } as const

let db: Database.Database
let clientId: number

function quoteInput(over: Partial<QuoteInput> = {}): QuoteInput {
  return { clientId, date: TODAY, lines: LINES, ...over }
}

function lastNumber(year = 2026): number | undefined {
  return (
    db.prepare("SELECT last_number FROM sequence WHERE kind = 'quote' AND year = ?").get(year) as
      | { last_number: number }
      | undefined
  )?.last_number
}

const quoteCount = (): unknown => db.prepare('SELECT COUNT(*) FROM quote').pluck().get()

function appErrorCode(run: () => unknown): string | undefined {
  try {
    run()
  } catch (error) {
    if (error instanceof AppError) return error.code
    throw error
  }
  return undefined
}

function zodPaths(run: () => unknown): (string | number)[][] {
  try {
    run()
  } catch (error) {
    if (error instanceof ZodError) return error.issues.map((issue) => issue.path.map((part) => part as string | number))
    throw error
  }
  return []
}

beforeEach(() => {
  db = openDatabase(':memory:', MIGRATIONS_DIR)
  saveCompany(db, { legalName: 'Atelier Ben Ali', taxId: '1234567X/A/M/000', address: 'Tunis', vatRegime: 'real' })
  clientId = createClient(db, CLIENT).id
})

afterEach(() => {
  db.close()
})

describe('quote numbering', () => {
  it('numbers DV-2026/0001 then DV-2026/0002, and restarts each year', () => {
    expect(createQuote(db, quoteInput()).numberText).toBe('DV-2026/0001')
    const second = createQuote(db, quoteInput())
    expect(second.numberText).toBe('DV-2026/0002')
    expect(second.isLatestNumber).toBe(true)
    expect(createQuote(db, quoteInput({ date: '2027-01-03' })).numberText).toBe('DV-2027/0001')
    expect(lastNumber(2026)).toBe(2)
  })

  it('keeps the printed number when the prefix changes later', () => {
    const quote = createQuote(db, quoteInput())
    saveNumberFormat(db, { invoicePrefix: '', creditNotePrefix: 'AV-', deliveryNotePrefix: 'BL-', quotePrefix: 'Q-', digits: 4 })
    expect(updateQuote(db, quote.id, quoteInput()).numberText).toBe('DV-2026/0001')
    expect(createQuote(db, quoteInput()).numberText).toBe('Q-2026/0002')
  })

  it('consumes no number and writes nothing when a save is refused', () => {
    expect(() => createQuote(db, quoteInput({ lines: [{ ...LINES[0]!, vatRateBp: 2000 }] }))).toThrow(ZodError)
    expect(quoteCount()).toBe(0)
    expect(lastNumber()).toBeUndefined()
    expect(createQuote(db, quoteInput()).numberText).toBe('DV-2026/0001')
  })
})

describe('quote totals', () => {
  it('groups two VAT rates and totals them like an invoice', () => {
    const quote = createQuote(db, quoteInput())
    expect(quote.chargesVat).toBe(true)
    expect(quote.lines.map((line) => [line.position, line.lineTotalHt, line.vatRateBp])).toEqual([
      [1, 200000, 1900],
      [2, 7500, 700]
    ])
    expect(quote.vatGroups).toEqual([
      { rateBp: 1900, baseHt: 200000, vat: 38000 },
      { rateBp: 700, baseHt: 7500, vat: 525 }
    ])
    expect(quote.amounts).toEqual({ totalHt: 207500, totalVat: 38525, totalTtc: 246025 })
    expect(getQuote(db, quote.id)).toEqual(quote)
  })

  it('charges no VAT to a client not subject to VAT: rates null, no groups', () => {
    const foreign = createClient(db, { type: 'foreign', name: 'Ferro GmbH', address: 'Hamburg', taxId: 'DE1', vatRegistered: false })
    const quote = createQuote(db, quoteInput({ clientId: foreign.id }))
    expect(quote.chargesVat).toBe(false)
    expect(quote.lines.map((line) => line.vatRateBp)).toEqual([null, null])
    expect(quote.vatGroups).toEqual([])
    expect(quote.amounts).toEqual({ totalHt: 207500, totalVat: 0, totalTtc: 207500 })
  })
})

describe('quote update', () => {
  it('keeps the number, re-snapshots the client and replaces the lines', () => {
    const quote = createQuote(db, quoteInput())
    updateClient(db, clientId, { ...CLIENT, name: 'Société Alfa Renommée' })
    const updated = updateQuote(db, quote.id, quoteInput({ date: '2026-03-01', lines: [LINES[0]!] }))
    expect(updated.number).toBe(1)
    expect(updated.numberText).toBe('DV-2026/0001')
    expect(updated.date).toBe('2026-03-01')
    expect(updated.client.name).toBe('Société Alfa Renommée')
    expect(updated.lines).toHaveLength(1)
    expect(updated.amounts.totalTtc).toBe(238000)
    expect(lastNumber()).toBe(1)
  })

  it('refuses a date in another year and changes nothing', () => {
    const quote = createQuote(db, quoteInput())
    expect(zodPaths(() => updateQuote(db, quote.id, quoteInput({ date: '2027-01-02' })))).toEqual([['date']])
    expect(getQuote(db, quote.id)).toEqual(quote)
  })

  it('reports an unknown quote', () => {
    expect(appErrorCode(() => updateQuote(db, 99, quoteInput()))).toBe('NOT_FOUND')
  })
})

describe('quote deletion', () => {
  it('gives the latest number back', () => {
    createQuote(db, quoteInput())
    const second = createQuote(db, quoteInput())
    deleteQuote(db, second.id)
    expect(getQuote(db, second.id)).toBeNull()
    expect(db.prepare('SELECT COUNT(*) FROM quote_line WHERE quote_id = ?').pluck().get(second.id)).toBe(0)
    expect(createQuote(db, quoteInput()).numberText).toBe('DV-2026/0002')
  })

  it('leaves a gap when a non-latest quote is deleted', () => {
    const first = createQuote(db, quoteInput())
    createQuote(db, quoteInput())
    deleteQuote(db, first.id)
    expect(createQuote(db, quoteInput()).numberText).toBe('DV-2026/0003')
  })

  it('reports an unknown quote', () => {
    expect(appErrorCode(() => deleteQuote(db, 99))).toBe('NOT_FOUND')
  })
})

describe('listQuotes', () => {
  it('lists newest first and filters by year, client and search', () => {
    const other = createClient(db, { type: 'individual', name: 'Mme 50%_Ben', address: 'Bizerte' }).id
    const a = createQuote(db, quoteInput({ date: '2026-05-01' }))
    const b = createQuote(db, quoteInput({ date: '2026-05-01', clientId: other }))
    const c = createQuote(db, quoteInput({ date: '2026-02-01' }))
    const d = createQuote(db, quoteInput({ date: '2027-01-05' }))

    expect(listQuotes(db).map((row) => row.id)).toEqual([d.id, b.id, a.id, c.id])
    expect(listQuotes(db, { year: 2026 }).map((row) => row.id)).toEqual([b.id, a.id, c.id])
    expect(listQuotes(db, { clientId: other })).toEqual([
      { id: b.id, numberText: 'DV-2026/0002', date: '2026-05-01', clientId: other, clientName: 'Mme 50%_Ben', totalTtc: 246025 }
    ])
    expect(listQuotes(db, { search: 'dv-2026/0003' }).map((row) => row.id)).toEqual([c.id])
    expect(listQuotes(db, { search: 'alfa' }).map((row) => row.id)).toEqual([d.id, a.id, c.id])
    expect(listQuotes(db, { search: '%_' }).map((row) => row.id)).toEqual([b.id])
    expect(listQuotes(db, { search: '   ' })).toHaveLength(4)
    expect(() => listQuotes(db, { year: 1999 })).toThrow(ZodError)
  })
})

describe('quote validation', () => {
  it('refuses a missing client, no lines, a blank article and an unconfigured rate', () => {
    expect(() => createQuote(db, { date: TODAY, lines: LINES })).toThrow(ZodError)
    expect(zodPaths(() => createQuote(db, quoteInput({ lines: [] })))).toEqual([['lines']])
    expect(zodPaths(() => createQuote(db, quoteInput({ lines: [{ ...LINES[0]!, description: '   ' }] })))).toEqual([
      ['lines', 0, 'description']
    ])
    saveTaxConfig(db, { ...getTaxConfig(db), vatRatesBp: [1900] })
    expect(zodPaths(() => createQuote(db, quoteInput()))).toEqual([['lines', 1, 'vatRateBp']])
    expect(quoteCount()).toBe(0)
  })

  it('reports NO_COMPANY and an unknown client', () => {
    expect(appErrorCode(() => createQuote(db, quoteInput({ clientId: 99 })))).toBe('NOT_FOUND')
    const empty = openDatabase(':memory:', MIGRATIONS_DIR)
    try {
      const id = createClient(empty, CLIENT).id
      expect(appErrorCode(() => createQuote(empty, { clientId: id, date: TODAY, lines: LINES }))).toBe('NO_COMPANY')
    } finally {
      empty.close()
    }
  })

  it('refuses to delete a client a quote references', () => {
    createQuote(db, quoteInput())
    expect(appErrorCode(() => deleteClient(db, clientId))).toBe('CONFLICT')
  })
})
