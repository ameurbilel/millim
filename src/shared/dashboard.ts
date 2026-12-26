/**
 * The dashboard's figures (human request, 2026-12-26): computed by SQL in
 * src/main/services/dashboard.ts so the screens never add up amounts themselves.
 */

import type { InvoiceSummary } from './documents'

export type DashboardSummary = {
  /** The year of today's date. */
  year: number
  /** Today's month, `YYYY-MM`. */
  month: string
  /** Excluding VAT, numbered invoices minus credit notes dated in `month`. */
  revenueMonthHt: number
  /** Same, dated in `year`. */
  revenueYearHt: number
  /** Numbered invoices (credit notes excluded) of `year`. */
  invoiceCount: number
  /** Delivery notes numbered in `year`. */
  deliveryNoteCount: number
  /** Every year: numbered invoices with no payment date and no credit note. */
  unpaidCount: number
  unpaidNetToPay: number
  /** The 5 latest numbered documents. */
  recentInvoices: InvoiceSummary[]
  /** The 5 oldest unpaid invoices, oldest first. */
  oldestUnpaid: InvoiceSummary[]
}
