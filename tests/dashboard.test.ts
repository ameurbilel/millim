import type Database from 'better-sqlite3'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db'
import { createClient } from '../src/main/repositories/client'
import { saveCompany } from '../src/main/repositories/company'
import { dashboardSummary } from '../src/main/services/dashboard'
import { createCreditNote, createInvoice, setInvoicePaid } from '../src/main/services/invoices'

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url))

let db: Database.Database
let clientId: number

/** An invoice of one 19 % line of `price` millimes excluding VAT, dated `date`. */
function invoice(date: string, price: number): number {
  return createInvoice(db, {
    clientId,
    date,
    paymentMethod: null,
    lines: [{ description: 'Prestation', quantityThousandths: 1000, unitPriceMillimes: price, discountBp: 0, vatRateBp: 1900 }]
  }).id
}

beforeEach(() => {
  db = openDatabase(':memory:', MIGRATIONS_DIR)
  saveCompany(db, { legalName: 'Atelier Ben Ali', taxId: '1234567X/A/M/000', address: 'Tunis', vatRegime: 'real' })
  clientId = createClient(db, { type: 'company', name: 'Société Alfa', address: 'Sfax', taxId: '430900X/A/M/000' }).id
})

afterEach(() => {
  db.close()
})

describe('dashboardSummary', () => {
  it('is all zeros and empty lists on a new database', () => {
    expect(dashboardSummary(db, '2026-12-26')).toEqual({
      year: 2026,
      month: '2026-12',
      revenueMonthHt: 0,
      revenueYearHt: 0,
      invoiceCount: 0,
      deliveryNoteCount: 0,
      unpaidCount: 0,
      unpaidNetToPay: 0,
      recentInvoices: [],
      oldestUnpaid: []
    })
  })

  it('sums revenue excluding VAT by month and year, credit notes deducted, other years left out', () => {
    invoice('2026-11-10', 100000)
    invoice('2026-12-01', 200000)
    const cancelled = invoice('2026-12-05', 50000)
    createCreditNote(db, cancelled, '2026-12-20')
    invoice('2025-12-15', 999000)

    const summary = dashboardSummary(db, '2026-12-26')
    expect(summary.revenueMonthHt).toBe(200000)
    expect(summary.revenueYearHt).toBe(300000)
    // Credit notes are not invoices; each invoice of the year has its delivery note.
    expect(summary.invoiceCount).toBe(3)
    expect(summary.deliveryNoteCount).toBe(3)
  })

  it('counts unpaid invoices of every year with their amount due, oldest first, excluding paid and cancelled ones', () => {
    const old = invoice('2025-06-01', 100000)
    const recent = invoice('2026-12-01', 200000)
    const paid = invoice('2026-12-02', 300000)
    setInvoicePaid(db, paid, '2026-12-10')
    const cancelled = invoice('2026-12-03', 400000)
    createCreditNote(db, cancelled, '2026-12-20')

    const summary = dashboardSummary(db, '2026-12-26')
    expect(summary.unpaidCount).toBe(2)
    expect(summary.unpaidNetToPay).toBe(119000 + 238000)
    expect(summary.oldestUnpaid.map((row) => row.id)).toEqual([old, recent])
    expect(summary.recentInvoices[0]?.kind).toBe('credit_note')
    expect(summary.recentInvoices).toHaveLength(5)
  })

  it('refuses a malformed date', () => {
    expect(() => dashboardSummary(db, '26/12/2026')).toThrow(RangeError)
  })
})
