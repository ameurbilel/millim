/**
 * Number sequence service (task 2.3): the counter behind a document number, over the
 * `sequence` table (`migrations/001_init.sql` 96-101), one row per (kind, year).
 *
 * docs/PLAN.md 80 and RULES.md 27: numbering is sequential and gapless per year and per
 * document kind, and a number is assigned only at the moment of issue. That is why
 * `takeNextNumber` refuses to run outside a transaction — a number consumed by a call
 * that then fails must be consumed by nothing, or the year gets a gap.
 *
 * `src/shared/numbering.ts` renders the number as text; this file only hands out the
 * integer.
 */

import type Database from 'better-sqlite3'
import {
  assertDocumentKind,
  assertDocumentNumber,
  assertDocumentYear,
  type DocumentKind
} from '../../shared/numbering'

type SequenceRow = {
  last_number: number
}

const SELECT_LAST_NUMBER = 'SELECT last_number FROM sequence WHERE kind = @kind AND year = @year'

// One statement for the whole take: insert the first number of the (kind, year) pair, or
// move the existing counter by one. ON CONFLICT targets the PRIMARY KEY (kind, year), so
// two kinds never share a counter and neither does a year. RETURNING gives the number
// back without a second read, so nothing can slip between the increment and the value the
// caller prints on the invoice.
const TAKE_NEXT_NUMBER = `
  INSERT INTO sequence (kind, year, last_number)
  VALUES (@kind, @year, 1)
  ON CONFLICT (kind, year) DO UPDATE SET last_number = last_number + 1
  RETURNING last_number
`

/**
 * The number `takeNextNumber` would hand out next, without touching the table:
 * `last_number + 1`, or 1 when the (kind, year) pair has no row yet. Throws RangeError
 * for an unknown kind or a year outside 2000-9999.
 */
export function peekNextNumber(db: Database.Database, kind: DocumentKind, year: number): number {
  assertDocumentKind(kind)
  assertDocumentYear(year)
  const row = db.prepare(SELECT_LAST_NUMBER).get({ kind, year }) as SequenceRow | undefined
  return row === undefined ? 1 : row.last_number + 1
}

/**
 * Consume and return the next number of the (kind, year) pair: 1 for a pair that has
 * never been used, otherwise the stored `last_number + 1`.
 *
 * Throws `Error("takeNextNumber must run inside a transaction")` when the caller is not
 * in one, so the increment always belongs to a unit of work that can roll back. Throws
 * RangeError for an unknown kind or a year outside 2000-9999.
 */
export function takeNextNumber(db: Database.Database, kind: DocumentKind, year: number): number {
  assertDocumentKind(kind)
  assertDocumentYear(year)
  if (!db.inTransaction) throw new Error('takeNextNumber must run inside a transaction')

  const row = db.prepare(TAKE_NEXT_NUMBER).get({ kind, year }) as SequenceRow | undefined
  if (row === undefined) throw new Error(`takeNextNumber: no number returned for ${kind} ${year}`)
  assertDocumentNumber(row.last_number)
  return row.last_number
}
