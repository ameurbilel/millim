import type Database from 'better-sqlite3'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db'
import { saveCompany } from '../src/main/repositories/company'
import { getInvoice, listInvoices } from '../src/main/repositories/invoice'
import { getQuote, listQuotes } from '../src/main/repositories/quote'
import { seedDemoData } from '../src/main/services/demo-seed'

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url))

let db: Database.Database

beforeEach(() => {
  db = openDatabase(':memory:', MIGRATIONS_DIR)
})

afterEach(() => {
  db.close()
})

const count = (sql: string): number => (db.prepare(sql).get() as { n: number }).n

describe('seedDemoData', () => {
  it('fills an empty database with consistent sample documents', () => {
    expect(seedDemoData(db, '2026-12-20')).toBe(true)
    expect(count('SELECT COUNT(*) AS n FROM client')).toBe(5)
    expect(count('SELECT COUNT(*) AS n FROM product')).toBe(6)

    const issued = listInvoices(db, { status: 'issued', kind: 'invoice' })
    // Numbers are gapless and follow the issue dates.
    const byDate = [...issued].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
    expect(byDate.map((row) => row.numberText)).toEqual([
      '2026/0001', '2026/0002', '2026/0003', '2026/0004', '2026/0005', '2026/0006', '2026/0007', '2026/0008', '2026/0009'
    ])
    expect(issued.filter((row) => row.paidAt !== null)).toHaveLength(3)

    const [credit] = listInvoices(db, { kind: 'credit_note' })
    expect(credit?.numberText).toBe('AV-2026/0001')
    const original = getInvoice(db, credit?.originalInvoiceId ?? 0)
    expect((original?.amounts.totalTtc ?? 0) + (credit?.totalTtc ?? 0)).toBe(0)

    expect(listInvoices(db)).toHaveLength(10)
    expect(listInvoices(db, { status: 'draft' })).toEqual([])
    const today = issued.filter((row) => row.date === '2026-12-20')
    expect(today.map((row) => row.clientName)).toEqual(['Office Régional du Centre'])

    const quotes = listQuotes(db)
    expect(quotes.map((row) => row.numberText)).toEqual(['DV-2026/0003', 'DV-2026/0002', 'DV-2026/0001'])
    const details = quotes.map((row) => getQuote(db, row.id))
    expect(details.some((quote) => (quote?.vatGroups.length ?? 0) >= 2)).toBe(true)
    expect(details.some((quote) => quote?.chargesVat === false && quote.vatGroups.length === 0)).toBe(true)
  })

  it('spreads documents over two years when today is early January', () => {
    seedDemoData(db, '2027-01-10')
    const numbers = listInvoices(db, { status: 'issued', kind: 'invoice' }).map((row) => row.numberText)
    expect(numbers).toContain('2026/0001')
    expect(numbers).toContain('2027/0001')
  })

  it('does nothing once the database has a company or invoices, so testers keep their changes', () => {
    seedDemoData(db, '2026-12-20')
    expect(seedDemoData(db, '2026-12-21')).toBe(false)
    expect(count('SELECT COUNT(*) AS n FROM client')).toBe(5)

    const other = openDatabase(':memory:', MIGRATIONS_DIR)
    try {
      saveCompany(other, { legalName: 'Réelle', taxId: '1234567X/A/M/000', address: 'Tunis', vatRegime: 'real' })
      expect(seedDemoData(other, '2026-12-20')).toBe(false)
      expect((other.prepare('SELECT COUNT(*) AS n FROM client').get() as { n: number }).n).toBe(0)
    } finally {
      other.close()
    }
  })
})
