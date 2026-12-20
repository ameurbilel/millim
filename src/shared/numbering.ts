/**
 * Document numbers (task 2.3). A document number is the triple (kind, year, number)
 * printed as text: `2026/0001` for an invoice, `AV-2026/0001` for a credit note
 * (avoir). The format is the one docs/PLAN.md 99 suggests; the counter it comes from
 * is `src/main/services/sequence.ts` over the `sequence` table. Pure: no Electron and
 * no database import (RULES.md 22).
 *
 * TODO(LEGAL): confirm that no official numbering format is required; the "AV-" prefix
 * is a design choice, configurable later (docs/PLAN.md 95 keeps the format in
 * `setting`, and open question 9 of the plan asks exactly this).
 */

/** The two document kinds, matching `invoice.kind` in `migrations/001_init.sql:52`. */
export type DocumentKind = 'invoice' | 'credit_note'

/** Text prepended to `year/number`, by kind. Keys are the only list of kinds. */
const PREFIXES: Record<DocumentKind, string> = {
  invoice: '',
  credit_note: 'AV-'
}

/** Fewer than 4 digits are padded with zeros; more are kept whole, never truncated. */
const MIN_DIGITS = 4

/** Outside this range a year is a typo, and it would open a sequence row nobody lists. */
const MIN_YEAR = 2000
const MAX_YEAR = 9999

const KIND_NAMES = Object.keys(PREFIXES).join(', ')

/**
 * The three guards below run at call time, not only at compile time: a kind or a year
 * can also arrive from `setting`, from an IPC payload or from a hand-edited database,
 * where TypeScript has nothing to say about it.
 */
export function assertDocumentKind(kind: unknown): void {
  const known = typeof kind === 'string' && Object.hasOwn(PREFIXES, kind)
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
 * Render `year/number` with the prefix of the kind: `formatDocumentNumber('invoice',
 * 2026, 1)` is `2026/0001`, `formatDocumentNumber('credit_note', 2026, 12345)` is
 * `AV-2026/12345`. Throws RangeError for an unknown kind, a year outside 2000-9999, or
 * a number that is not a positive safe integer.
 */
export function formatDocumentNumber(kind: DocumentKind, year: number, number: number): string {
  assertDocumentKind(kind)
  assertDocumentYear(year)
  assertDocumentNumber(number)
  return `${PREFIXES[kind]}${year}/${String(number).padStart(MIN_DIGITS, '0')}`
}
