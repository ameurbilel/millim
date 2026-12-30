/**
 * Invoices and credit notes as the app exchanges them: the invoice payload the editor
 * submits (validated with zod on both sides of the IPC boundary), the list filters,
 * and the read models. Pure: no Electron and no database import (RULES.md 22).
 */

import { z } from 'zod'
import { isCalendarDate } from './dates'
import { MAX_YEAR, MIN_YEAR, type DocumentKind } from './numbering'
import type { ClientType, CompanyFields } from './schemas'
import type { VatGroup } from './invoice-calc'
import type { VatRegime } from './tax-rules'

/** How the client pays. Printed on the invoice; not a legal mention. */
export const PAYMENT_METHODS = ['transfer', 'cheque', 'cash', 'card', 'bill_of_exchange', 'other'] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

export const DOCUMENT_STATUSES = ['draft', 'issued'] as const
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number]

const calendarDate = z.string().refine((value) => isCalendarDate(value), {
  message: 'date must be a real calendar date written YYYY-MM-DD'
})

/** The invoice date: its year becomes the year of the number, so it must be a numbering year. */
const invoiceDate = calendarDate.refine(
  (value) => {
    const year = Number(value.slice(0, 4))
    return year >= MIN_YEAR && year <= MAX_YEAR
  },
  { message: `the invoice date must be in a year between ${MIN_YEAR} and ${MAX_YEAR}` }
)

const positiveId = z.number().refine((value) => Number.isSafeInteger(value) && value > 0, {
  message: 'id must be a positive whole number'
})

/**
 * One line of an invoice. A blank description passes here and is refused by
 * `checkMandatoryMentions` when the invoice is saved, so every missing mention is
 * listed at once. When VAT is charged the repository also requires a configured VAT
 * rate; `null` is the no-VAT case.
 */
const invoiceLineSchema = z.object({
  description: z.string().trim(),
  quantityThousandths: z.number().refine((value) => Number.isSafeInteger(value) && value > 0, {
    message: 'quantity must be greater than 0, in thousandths'
  }),
  unitPriceMillimes: z.number().refine((value) => Number.isSafeInteger(value) && value >= 0, {
    message: 'unit price must be a whole, non-negative number of millimes'
  }),
  discountBp: z.number().refine((value) => Number.isInteger(value) && value >= 0 && value <= 10000, {
    message: 'discount must be a whole number of basis points between 0 and 10000'
  }),
  vatRateBp: z
    .number()
    .refine((value) => Number.isInteger(value) && value >= 0 && value <= 10000, {
      message: 'VAT rate must be a whole number of basis points between 0 and 10000'
    })
    .nullable()
})

/**
 * What the invoice editor saves. `date` is the one date of the invoice, chosen by the
 * user: invoice date and operation date at once, and its year is the year of the
 * number. Client and lines may be missing here: `checkMandatoryMentions` refuses such
 * an invoice on save and lists every gap.
 */
export const invoiceInputSchema = z.object({
  clientId: positiveId.nullable(),
  date: invoiceDate,
  paymentMethod: z.enum(PAYMENT_METHODS).nullable(),
  /** The "Timbre fiscal" checkbox: adds the stamp duty configured in Settings; absent means yes. */
  applyStampDuty: z.boolean().default(true),
  lines: z.array(invoiceLineSchema).max(500, { message: 'an invoice holds at most 500 lines' })
})

export type InvoiceInput = z.input<typeof invoiceInputSchema>
export type InvoiceFields = z.output<typeof invoiceInputSchema>

/** Filters of the invoice list (task 7.1). Absent means "any". */
export const invoiceListFilterSchema = z.object({
  /** Issue year for issued documents, creation year for drafts. */
  year: z.number().int().min(2000).max(9999).optional(),
  clientId: positiveId.optional(),
  status: z.enum(DOCUMENT_STATUSES).optional(),
  kind: z.enum(['invoice', 'credit_note']).optional(),
  /** Issued invoices with no payment date and no credit note. */
  unpaid: z.boolean().optional(),
  /** Matches the printed number or the client name. */
  search: z.string().trim().max(100).optional()
})

export type InvoiceListFilter = z.input<typeof invoiceListFilterSchema>

/** The company as printed on an issued document (`invoice.company_snapshot`). */
export type CompanySnapshot = CompanyFields

/** The client as printed on an issued document (`invoice.client_snapshot`). */
export type ClientSnapshot = {
  type: ClientType
  name: string
  taxId: string | null
  address: string
  email: string | null
  phone: string | null
  withholdingAgent: boolean
  /**
   * Subject to VAT when the document was issued. Snapshots written before this field
   * existed lack it and are read as true: VAT was always charged then.
   */
  vatRegistered: boolean
}

export type DocumentLine = {
  position: number
  description: string
  /** Negative on a credit note. */
  quantityThousandths: number
  unitPriceMillimes: number
  discountBp: number
  vatRateBp: number | null
  lineTotalHt: number
}

export type DocumentAmounts = {
  totalHt: number
  totalVat: number
  totalTtc: number
  stampDuty: number
  withholding: number
  netToPay: number
}

/**
 * One invoice or credit note with everything needed to show or print it. While the
 * document is a draft, `company` and `client` are the live rows (either may be `null`
 * when not chosen yet); once issued they are the snapshots taken at issue time.
 */
export type InvoiceDocument = {
  id: number
  kind: DocumentKind
  status: DocumentStatus
  year: number | null
  number: number | null
  /** The printed number, fixed at issue time, e.g. `2026/0001`. */
  numberText: string | null
  /** The invoice date, also its operation date; `null` only on an unnumbered draft without one. */
  date: string | null
  paymentMethod: PaymentMethod | null
  /** The "Timbre fiscal" checkbox as saved (`invoice.stamp_duty_applied`). */
  applyStampDuty: boolean
  clientId: number | null
  company: CompanySnapshot | null
  client: ClientSnapshot | null
  /** The supplier's regime: from the snapshot once issued, else from the live profile. */
  vatRegime: VatRegime
  /**
   * `documentChargesVat(vatRegime, client.vatRegistered)`: false for a flat-rate
   * supplier or a client not subject to VAT (no client yet counts as subject).
   */
  chargesVat: boolean
  lines: DocumentLine[]
  vatGroups: VatGroup[]
  amounts: DocumentAmounts
  /** On a credit note: the invoice it cancels. */
  originalInvoiceId: number | null
  originalNumberText: string | null
  originalIssueDate: string | null
  /**
   * Its number is the last one handed out for its kind and year: deleting it gives the
   * number back, deleting any other numbered document leaves a gap in the series.
   */
  isLatestNumber: boolean
  /** On an invoice: the credit note that cancels it, if any. */
  creditNoteId: number | null
  creditNoteNumberText: string | null
  /** On an invoice: its delivery note, created with it (`delivery_note`). */
  deliveryNoteId: number | null
  deliveryNoteNumberText: string | null
  paidAt: string | null
  createdAt: string
}

/** One line of a delivery note: what and how much, never a price (CTVA art. 18 § III-3). */
export type DeliveryNoteLine = {
  position: number
  description: string
  quantityThousandths: number
}

/**
 * A delivery note (bon de livraison) with everything needed to show or print it. It is
 * created with its invoice and mirrors it: same client, date and lines (designation and
 * quantity only), read from the invoice, so the two never drift apart. Its own number
 * comes from the `delivery_note` series.
 */
export type DeliveryNote = {
  id: number
  invoiceId: number
  year: number
  number: number
  /** e.g. `BL-2026/0001`. */
  numberText: string
  /** The invoice's date. */
  date: string
  company: CompanySnapshot
  client: ClientSnapshot
  lines: DeliveryNoteLine[]
  invoiceNumberText: string
  /** The invoice is cancelled by a credit note. */
  invoiceCancelled: boolean
  /** Same meaning as `InvoiceDocument.isLatestNumber`, in the delivery-note series. */
  isLatestNumber: boolean
  createdAt: string
}

/** One row of the delivery-note list. */
export type DeliveryNoteSummary = {
  id: number
  invoiceId: number
  numberText: string
  date: string
  clientName: string
  invoiceNumberText: string
  invoiceCancelled: boolean
}

/** Filters of the delivery-note list. Absent means "any". */
export const deliveryNoteListFilterSchema = z.object({
  /** The year of the number. */
  year: z.number().int().min(MIN_YEAR).max(MAX_YEAR).optional(),
  /** Matches the delivery-note number, the invoice number or the client name. */
  search: z.string().trim().max(100).optional()
})

export type DeliveryNoteListFilter = z.input<typeof deliveryNoteListFilterSchema>

/**
 * One line of a quote: article, quantity, unit price excl. VAT and the VAT rate the
 * totals use (`null` when the quote charges no VAT). No discount: the printed quote
 * shows unit price x quantity = total price.
 */
const quoteLineSchema = z.object({
  description: z.string().trim().min(1, { message: 'the article is required' }),
  quantityThousandths: z.number().refine((value) => Number.isSafeInteger(value) && value > 0, {
    message: 'quantity must be greater than 0, in thousandths'
  }),
  unitPriceMillimes: z.number().refine((value) => Number.isSafeInteger(value) && value >= 0, {
    message: 'unit price must be a whole, non-negative number of millimes'
  }),
  vatRateBp: z
    .number()
    .refine((value) => Number.isInteger(value) && value >= 0 && value <= 10000, {
      message: 'VAT rate must be a whole number of basis points between 0 and 10000'
    })
    .nullable()
})

/**
 * What the quote editor saves. A quote (devis) is not an invoice: no Article 18
 * mention, no stamp duty and no withholding. It needs a client and at least one line.
 * Its number comes from its own series (`sequence` kind 'quote') in the year of `date`,
 * so an edit keeps the date in that year, like an invoice.
 */
export const quoteInputSchema = z.object({
  clientId: positiveId,
  date: invoiceDate,
  lines: z
    .array(quoteLineSchema)
    .min(1, { message: 'a quote needs at least one line' })
    .max(500, { message: 'a quote holds at most 500 lines' })
})

export type QuoteInput = z.input<typeof quoteInputSchema>
export type QuoteFields = z.output<typeof quoteInputSchema>

export type QuoteLine = {
  position: number
  description: string
  quantityThousandths: number
  unitPriceMillimes: number
  vatRateBp: number | null
  lineTotalHt: number
}

/** A quote's totals: no stamp duty and no withholding, so the total due is `totalTtc`. */
export type QuoteAmounts = {
  totalHt: number
  totalVat: number
  totalTtc: number
}

/**
 * A quote with everything needed to show or print it. `company` and `client` are the
 * snapshots taken at the last save, like an invoice's.
 */
export type Quote = {
  id: number
  year: number
  number: number
  /** e.g. `DV-2026/0001`. */
  numberText: string
  date: string
  clientId: number
  company: CompanySnapshot
  client: ClientSnapshot
  /** The supplier's regime, from the snapshot. */
  vatRegime: VatRegime
  /** `documentChargesVat(vatRegime, client.vatRegistered)`, as for an invoice. */
  chargesVat: boolean
  lines: QuoteLine[]
  vatGroups: VatGroup[]
  amounts: QuoteAmounts
  /** Same meaning as `InvoiceDocument.isLatestNumber`, in the quote series. */
  isLatestNumber: boolean
  createdAt: string
}

/** One row of the quote list. */
export type QuoteSummary = {
  id: number
  numberText: string
  date: string
  clientId: number
  clientName: string
  totalTtc: number
}

/** Filters of the quote list. Absent means "any". */
export const quoteListFilterSchema = z.object({
  /** The year of the number. */
  year: z.number().int().min(MIN_YEAR).max(MAX_YEAR).optional(),
  clientId: positiveId.optional(),
  /** Matches the quote number or the client name. */
  search: z.string().trim().max(100).optional()
})

export type QuoteListFilter = z.input<typeof quoteListFilterSchema>

/** One row of the invoice list. */
export type InvoiceSummary = {
  id: number
  kind: DocumentKind
  status: DocumentStatus
  numberText: string | null
  date: string | null
  clientId: number | null
  clientName: string | null
  totalTtc: number
  netToPay: number
  paidAt: string | null
  creditNoteId: number | null
  originalInvoiceId: number | null
  createdAt: string
}
