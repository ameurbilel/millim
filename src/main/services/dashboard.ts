/** Dashboard figures; the shape lives in src/shared/dashboard.ts. */

import type Database from 'better-sqlite3'
import type { DashboardSummary } from '../../shared/dashboard'
import { isCalendarDate } from '../../shared/dates'
import { listInvoices } from '../repositories/invoice'

// Credit notes carry negative totals, so the sum is the revenue net of cancellations.
const REVENUE_HT = `
  SELECT COALESCE(SUM(total_ht), 0) AS total FROM invoice
  WHERE status = 'issued' AND substr(issue_date, 1, length(@period)) = @period
`
const INVOICE_COUNT = "SELECT COUNT(*) AS n FROM invoice WHERE status = 'issued' AND kind = 'invoice' AND year = @year"
const DELIVERY_NOTE_COUNT = 'SELECT COUNT(*) AS n FROM delivery_note WHERE year = @year'
// Same definition as the "unpaid only" filter of the invoice list.
const UNPAID = `
  SELECT COUNT(*) AS n, COALESCE(SUM(i.net_to_pay), 0) AS total
  FROM invoice i
  LEFT JOIN invoice cn ON cn.original_invoice_id = i.id AND cn.kind = 'credit_note'
  WHERE i.kind = 'invoice' AND i.status = 'issued' AND i.paid_at IS NULL AND cn.id IS NULL
`

const LIST_SIZE = 5

/** The dashboard as of `today` (YYYY-MM-DD, the local date). */
export function dashboardSummary(db: Database.Database, today: string): DashboardSummary {
  if (!isCalendarDate(today)) throw new RangeError(`today must be YYYY-MM-DD, got ${today}`)
  const yearText = today.slice(0, 4)
  const month = today.slice(0, 7)
  // Aggregates without GROUP BY always return one row; COALESCE keeps the sums numeric.
  const revenue = (period: string): number => {
    const row = db.prepare(REVENUE_HT).get({ period }) as { total: number }
    return row.total
  }
  const count = (sql: string): number => {
    const row = db.prepare(sql).get({ year: Number(yearText) }) as { n: number }
    return row.n
  }
  const unpaid = db.prepare(UNPAID).get() as { n: number; total: number }
  return {
    year: Number(yearText),
    month,
    revenueMonthHt: revenue(month),
    revenueYearHt: revenue(yearText),
    invoiceCount: count(INVOICE_COUNT),
    deliveryNoteCount: count(DELIVERY_NOTE_COUNT),
    unpaidCount: unpaid.n,
    unpaidNetToPay: unpaid.total,
    recentInvoices: listInvoices(db, { status: 'issued' }).slice(0, LIST_SIZE),
    // The list is newest first: its tail holds the oldest unpaid invoices.
    oldestUnpaid: listInvoices(db, { unpaid: true }).slice(-LIST_SIZE).reverse()
  }
}
