/**
 * The quote lifecycle (migrations/008-009). A quote (devis) is not an invoice: no
 * Article 18 mention is checked, and it has no VAT, stamp duty, withholding or payment
 * method, and the client is optional. It is
 * numbered in its own series (`sequence` kind 'quote') in the year of its date when
 * first saved, stays editable (same number, so the date stays in that year) and
 * deletable (the number is given back when it was the last one handed out). The
 * company and client are copied at each save. Each runs in one transaction, so a
 * refused or failed save writes nothing and consumes no number.
 */

import type Database from 'better-sqlite3'
import { z } from 'zod'
import { quoteInputSchema, type Quote } from '../../shared/documents'
import { formatDocumentNumber } from '../../shared/numbering'
import { AppError } from '../errors'
import {
  computeQuoteContent,
  insertQuote,
  readQuoteRow,
  requireQuote,
  updateQuoteRow
} from '../repositories/quote'
import { getNumberFormat } from '../repositories/settings'
import { releaseNumber } from './invoices'
import { takeNextNumber } from './sequence'

/**
 * Save a new quote dated `date`: total its lines, take the next quote number of that
 * date's year and snapshot the company and the client, if any.
 *
 * Throws `ZodError` (nothing is written and no number is consumed), or `AppError`
 * NO_COMPANY / NOT_FOUND (unknown client).
 */
export function createQuote(db: Database.Database, input: unknown): Quote {
  const data = quoteInputSchema.parse(input)
  const id = db.transaction(() => {
    const content = computeQuoteContent(db, data)
    const year = Number(data.date.slice(0, 4))
    const number = takeNextNumber(db, 'quote', year)
    const numberText = formatDocumentNumber('quote', year, number, getNumberFormat(db))
    return insertQuote(db, { year, number, numberText }, content, data.date)
  })()
  return requireQuote(db, id)
}

/**
 * Replace the content of quote `id`: same computation as `createQuote`, fresh company
 * and client snapshots (or none), same number. Throws like `createQuote`, `ZodError` on `date`
 * for a date outside the number's year, and `AppError` NOT_FOUND.
 */
export function updateQuote(db: Database.Database, id: number, input: unknown): Quote {
  const data = quoteInputSchema.parse(input)
  db.transaction(() => {
    const row = readQuoteRow(db, id)
    if (row === null) throw new AppError('NOT_FOUND', `no quote with id ${id}`)
    if (Number(data.date.slice(0, 4)) !== row.year) {
      throw new z.ZodError([
        {
          code: 'custom',
          path: ['date'],
          message: `the date must stay in ${row.year}: the quote is numbered ${row.number_text}`,
          input: data.date
        }
      ])
    }
    updateQuoteRow(db, id, computeQuoteContent(db, data), data.date)
  })()
  return requireQuote(db, id)
}

/**
 * Delete quote `id` with its lines. The number is given back when it is the last one
 * handed out in its year; any other deleted number stays a gap. Throws `AppError`
 * NOT_FOUND.
 */
export function deleteQuote(db: Database.Database, id: number): void {
  db.transaction(() => {
    const row = readQuoteRow(db, id)
    if (row === null) throw new AppError('NOT_FOUND', `no quote with id ${id}`)
    db.prepare('DELETE FROM quote WHERE id = @id').run({ id })
    releaseNumber(db, 'quote', row.year, row.number)
  })()
}
