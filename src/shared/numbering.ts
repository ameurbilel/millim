/**
 * Document numbers (task 2.3). A document number is the triple (kind, year, number)
 * printed as text: `2026/0001` for an invoice, `AV-2026/0001` for a credit note
 * (avoir). The format is the one docs/PLAN.md 99 suggests; the counter it comes from
 * is `src/main/services/sequence.ts` over the `sequence` table. Pure: no Electron and
 * no database import (RULES.md 22).
 *
 * TODO(LEGAL): confirm that no official numbering format is required; the "AV-" prefix
 * is a design choice (open question 9 of the plan). The format is the `numbering.format`
 * setting, edited in Settings; the printed number is stored at issue time
 * (`invoice.number_text`), so changing the format never rewrites an issued document.
 */

/** The two document kinds, matching `invoice.kind` in `migrations/001_init.sql:52`. */
export type DocumentKind = 'invoice' | 'credit_note'

/**
 * Every numbered series: the two invoice kinds, plus the delivery notes
 * (`delivery_note` table), numbered in their own uninterrupted series (CTVA art. 18
 * § III-3 applies the invoice rules to delivery notes), and the quotes (`quote` table).
 */
export type SequenceKind = DocumentKind | 'delivery_note' | 'quote'

const KINDS: readonly SequenceKind[] = ['invoice', 'credit_note', 'delivery_note', 'quote']

/** How a document number is printed: prefix by kind, then `year/number` padded to `digits`. */
export type NumberFormat = {
  invoicePrefix: string
  creditNotePrefix: string
  deliveryNotePrefix: string
  quotePrefix: string
  /** Fewer digits are padded with zeros; more are kept whole, never truncated. */
  digits: number
}

export const DEFAULT_NUMBER_FORMAT: NumberFormat = {
  invoicePrefix: '',
  creditNotePrefix: 'AV-',
  deliveryNotePrefix: 'BL-',
  quotePrefix: 'DV-',
  digits: 4
}

const PREFIX_OF: Record<SequenceKind, keyof NumberFormat & `${string}Prefix`> = {
  invoice: 'invoicePrefix',
  credit_note: 'creditNotePrefix',
  delivery_note: 'deliveryNotePrefix',
  quote: 'quotePrefix'
}

/** Outside this range a year is a typo, and it would open a sequence row nobody lists. */
export const MIN_YEAR = 2000
export const MAX_YEAR = 9999

const KIND_NAMES = KINDS.join(', ')

/**
 * The three guards below run at call time, not only at compile time: a kind or a year
 * can also arrive from `setting`, from an IPC payload or from a hand-edited database,
 * where TypeScript has nothing to say about it.
 */
export function assertDocumentKind(kind: unknown): void {
  const known = typeof kind === 'string' && (KINDS as readonly string[]).includes(kind)
  if (!known) throw new RangeError(`document kind must be one of: ${KIND_NAMES}`)
}

export function assertDocumentYear(year: unknown): void {
  if (typeof year !== 'number' || !Number.isSafeInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
    throw new RangeError(`document year must be a whole number between ${MIN_YEAR} and ${MAX_YEAR}`)
  }
}

export function assertDocumentNumber(value: unknown): void {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError('document number must be a whole number greater than 0')
  }
}

/**
 * Render `year/number` with the prefix of the kind: with the default format
 * `formatDocumentNumber('invoice', 2026, 1)` is `2026/0001`,
 * `formatDocumentNumber('credit_note', 2026, 12345)` is `AV-2026/12345`,
 * `formatDocumentNumber('delivery_note', 2026, 1)` is `BL-2026/0001`,
 * `formatDocumentNumber('quote', 2026, 1)` is `DV-2026/0001`. Throws
 * RangeError for an unknown kind, a year outside 2000-9999, or a number that is not a
 * positive safe integer.
 */
export function formatDocumentNumber(
  kind: SequenceKind,
  year: number,
  number: number,
  format: NumberFormat = DEFAULT_NUMBER_FORMAT
): string {
  assertDocumentKind(kind)
  assertDocumentYear(year)
  assertDocumentNumber(number)
  return `${format[PREFIX_OF[kind]]}${year}/${String(number).padStart(format.digits, '0')}`
}

/** Safe in a file name: `2026/0001` -> `2026-0001`, `AV-2026/0001` -> `AV-2026-0001`. */
export function documentNumberForFileName(numberText: string): string {
  return numberText.replace(/[^0-9A-Za-z_-]+/g, '-')
}
