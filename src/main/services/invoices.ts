/**
 * The invoice lifecycle (tasks 2.4b, 2.5, 2.6 and 7.1). An invoice is saved directly:
 * `createInvoice` checks every Article 18 mention, numbers it and copies the company
 * and client in one step. It stays editable (`updateInvoice` keeps its number and
 * issue date) and deletable (`deleteInvoice` gives the number back when it was the
 * last one handed out). A credit note cancels an invoice; a payment date is recorded.
 * Each runs in one transaction, so a refused or failed save writes nothing and
 * consumes no number (`takeNextNumber` rolls back with it).
 *
 * Every invoice (never a credit note) has exactly one delivery note, numbered in its
 * own series in the invoice's year (CTVA art. 18 § III-3, migrations/006): created with
 * the invoice, or on the next save of an invoice saved before delivery notes existed,
 * and deleted with it.
 */

import type Database from 'better-sqlite3'
import { z } from 'zod'
import { isCalendarDate } from '../../shared/dates'
import { invoiceInputSchema, type InvoiceDocument, type InvoiceFields } from '../../shared/documents'
import { negateDocumentTotals, type DocumentTotals } from '../../shared/invoice-calc'
import { checkMandatoryMentions } from '../../shared/mandatory-mentions'
import { formatDocumentNumber, type DocumentKind, type SequenceKind } from '../../shared/numbering'
import type { Client } from '../../shared/schemas'
import { AppError, MissingMentionsError } from '../errors'
import { getCompany } from '../repositories/company'
import { insertDeliveryNote, readDeliveryNoteOfInvoice } from '../repositories/delivery-note'
import {
  clientSnapshot,
  companySnapshot,
  computeContent,
  readGroups,
  readInvoiceRow,
  readLines,
  requireInvoice,
  insertDraftRow,
  writeContent,
  type InvoiceContent
} from '../repositories/invoice'
import { getNumberFormat, getTaxConfig } from '../repositories/settings'
import { peekNextNumber, takeNextNumber } from './sequence'

const ISSUE = `
  UPDATE invoice
  SET status = 'issued', year = @year, number = @number, number_text = @numberText,
      issue_date = @date, operation_date = @date, client_id = @clientId,
      company_snapshot = @companySnapshot, client_snapshot = @clientSnapshot,
      total_ht = @totalHt, total_vat = @totalVat, total_ttc = @totalTtc,
      stamp_duty = @stampDuty, stamp_duty_applied = @stampDutyApplied, withholding = @withholding,
      net_to_pay = @netToPay, payment_method = @paymentMethod
  WHERE id = @id AND status = 'draft'
`

// Number, year and kind are left out on purpose: editing never renumbers, and the date
// stays in the number's year (`invoice_issued_identity_fixed`, migrations/005).
const UPDATE_ISSUED = `
  UPDATE invoice
  SET issue_date = @date, operation_date = @date, client_id = @clientId,
      company_snapshot = @companySnapshot, client_snapshot = @clientSnapshot,
      total_ht = @totalHt, total_vat = @totalVat, total_ttc = @totalTtc,
      stamp_duty = @stampDuty, stamp_duty_applied = @stampDutyApplied, withholding = @withholding,
      net_to_pay = @netToPay, payment_method = @paymentMethod
  WHERE id = @id AND status = 'issued'
`

const SELECT_CREDIT_NOTE_OF =
  "SELECT number_text FROM invoice WHERE original_invoice_id = @id AND kind = 'credit_note'"

const SELECT_HIGHEST_NUMBER: Record<SequenceKind, string> = {
  invoice: "SELECT MAX(number) AS highest FROM invoice WHERE kind = 'invoice' AND year = @year AND status = 'issued'",
  credit_note:
    "SELECT MAX(number) AS highest FROM invoice WHERE kind = 'credit_note' AND year = @year AND status = 'issued'",
  delivery_note: 'SELECT MAX(number) AS highest FROM delivery_note WHERE year = @year',
  quote: 'SELECT MAX(number) AS highest FROM quote WHERE year = @year'
}

// Only the last number handed out is given back; any other deleted number stays a gap.
const RELEASE_NUMBER = `
  UPDATE sequence SET last_number = @highest
  WHERE kind = @kind AND year = @year AND last_number = @number
`

function assertToday(today: string): number {
  if (!isCalendarDate(today)) throw new RangeError(`issue date must be YYYY-MM-DD, got ${today}`)
  return Number(today.slice(0, 4))
}

function amountsOf(totals: DocumentTotals): Record<string, number> {
  return {
    totalHt: totals.totalHt,
    totalVat: totals.totalVat,
    totalTtc: totals.totalTtc,
    stampDuty: totals.stampDuty,
    withholding: totals.withholding,
    netToPay: totals.netToPay
  }
}

type CheckedContent = InvoiceContent & { client: Client }

/**
 * Compute `data` and check every Article 18 mention as it would print under
 * `numberText`. Throws `MissingMentionsError` listing them all, `ZodError` for a VAT
 * rate that is not configured, or `AppError` NO_COMPANY / NOT_FOUND.
 */
function checkedContent(db: Database.Database, data: InvoiceFields, numberText: string): CheckedContent {
  const content = computeContent(db, data)
  const { company, client } = content
  const missing = checkMandatoryMentions(
    {
      invoiceNumber: numberText,
      operationDate: data.date,
      supplier: { taxId: company.taxId, vatRegime: company.vatRegime },
      client: {
        type: client?.type ?? 'company',
        name: client?.name,
        address: client?.address,
        taxId: client?.taxId ?? undefined,
        vatRegistered: client?.vatRegistered ?? true
      },
      lines: content.lines.map((line) => ({
        description: line.description,
        unitPriceMillimes: line.unitPriceMillimes,
        vatRateBp: line.vatRateBp
      }))
    },
    { requireNumber: true, vatRatesBp: getTaxConfig(db).vatRatesBp }
  )
  if (missing.length > 0) throw new MissingMentionsError(missing)
  // The mentions check passed, so the client exists; the guard narrows the type.
  if (client === null) throw new AppError('CONFLICT', 'the invoice is incomplete')
  return { ...content, client }
}

/** The date, snapshot, totals and payment columns `ISSUE` and `UPDATE_ISSUED` share. */
function storedFields(content: CheckedContent, data: InvoiceFields): Record<string, unknown> {
  return {
    date: data.date,
    clientId: content.client.id,
    companySnapshot: JSON.stringify(companySnapshot(content.company)),
    clientSnapshot: JSON.stringify(clientSnapshot(content.client)),
    paymentMethod: data.paymentMethod,
    stampDutyApplied: data.applyStampDuty ? 1 : 0,
    ...content.amounts
  }
}

/**
 * Number the unnumbered row `id` with `data`: the next number of the year of
 * `data.date`. Runs inside the caller's transaction.
 */
function numberRow(db: Database.Database, id: number, kind: DocumentKind, data: InvoiceFields): void {
  const year = Number(data.date.slice(0, 4))
  const format = getNumberFormat(db)
  const content = checkedContent(db, data, formatDocumentNumber(kind, year, peekNextNumber(db, kind, year), format))
  const number = takeNextNumber(db, kind, year)
  writeContent(db, id, content.lines, content.groups)
  db.prepare(ISSUE).run({
    id,
    year,
    number,
    numberText: formatDocumentNumber(kind, year, number, format),
    ...storedFields(content, data)
  })
}

/**
 * Give the deleted number of `kind` back when it was the last one handed out; else leave
 * a gap. Runs inside the caller's transaction, after the document's row is deleted.
 */
export function releaseNumber(db: Database.Database, kind: SequenceKind, year: number, number: number): void {
  const { highest } = db.prepare(SELECT_HIGHEST_NUMBER[kind]).get({ year }) as { highest: number | null }
  db.prepare(RELEASE_NUMBER).run({ kind, year, number, highest: highest ?? 0 })
}

/**
 * Give numbered invoice `invoiceId` its delivery note, numbered in `year` (the invoice's
 * year), unless it has one. Runs inside the caller's transaction.
 */
function ensureDeliveryNote(db: Database.Database, invoiceId: number, year: number): void {
  if (readDeliveryNoteOfInvoice(db, invoiceId) !== null) return
  const number = takeNextNumber(db, 'delivery_note', year)
  insertDeliveryNote(db, {
    invoiceId,
    year,
    number,
    numberText: formatDocumentNumber('delivery_note', year, number, getNumberFormat(db))
  })
}

function creditNoteOf(db: Database.Database, id: number): string | null | undefined {
  const row = db.prepare(SELECT_CREDIT_NOTE_OF).get({ id }) as { number_text: string | null } | undefined
  return row === undefined ? undefined : row.number_text
}

/**
 * Save a new invoice dated `date` (the user's choice): check every Article 18 mention,
 * compute the totals with the live tax config, take the next number of that date's
 * year and copy the company and client into the snapshots. Its delivery note takes the
 * next delivery-note number of the same year.
 *
 * Throws `ZodError`, `MissingMentionsError` listing every missing mention (nothing is
 * written and no number is consumed), or `AppError` NO_COMPANY / NOT_FOUND.
 */
export function createInvoice(db: Database.Database, input: unknown): InvoiceDocument {
  const data = invoiceInputSchema.parse(input)
  const id = db.transaction(() => {
    const newId = insertDraftRow(db, 'invoice', null)
    numberRow(db, newId, 'invoice', data)
    ensureDeliveryNote(db, newId, Number(data.date.slice(0, 4)))
    return newId
  })()
  return requireInvoice(db, id)
}

/**
 * Replace the content of invoice `id`, paid or not: same checks and computation as
 * `createInvoice`, fresh company and client snapshots, same number and payment date.
 * The date may change within the year of the number. An unnumbered draft left by an
 * older version is numbered like a new invoice. An invoice saved before delivery notes
 * existed gets its delivery note now.
 *
 * Throws like `createInvoice`, `ZodError` on `date` for a date outside the number's
 * year, and `AppError` CONFLICT for a credit note (it mirrors its invoice) or for an
 * invoice a credit note cancels (delete the credit note first).
 */
export function updateInvoice(db: Database.Database, id: number, input: unknown): InvoiceDocument {
  const data = invoiceInputSchema.parse(input)
  db.transaction(() => {
    const row = readInvoiceRow(db, id)
    if (row === null) throw new AppError('NOT_FOUND', `no invoice with id ${id}`)
    if (row.kind === 'credit_note') {
      throw new AppError('CONFLICT', `credit note ${row.number_text ?? id} mirrors its invoice and cannot be edited`)
    }
    if (row.status === 'draft') {
      numberRow(db, id, row.kind, data)
      if (row.kind === 'invoice') ensureDeliveryNote(db, id, Number(data.date.slice(0, 4)))
      return
    }
    if (Number(data.date.slice(0, 4)) !== row.year) {
      throw new z.ZodError([
        {
          code: 'custom',
          path: ['date'],
          message: `the date must stay in ${row.year ?? ''}: the invoice is numbered ${row.number_text ?? ''}`,
          input: data.date
        }
      ])
    }
    const credit = creditNoteOf(db, id)
    if (credit !== undefined) {
      throw new AppError(
        'CONFLICT',
        `invoice ${row.number_text ?? id} is cancelled by credit note ${credit ?? ''}: delete the credit note before editing the invoice`
      )
    }
    const content = checkedContent(db, data, row.number_text ?? '')
    writeContent(db, id, content.lines, content.groups)
    db.prepare(UPDATE_ISSUED).run({ id, ...storedFields(content, data) })
    if (row.year !== null) ensureDeliveryNote(db, id, row.year)
  })()
  return requireInvoice(db, id)
}

/**
 * Delete invoice or credit note `id` with its lines. When its number is the last one
 * handed out for its kind and year, the sequence steps back to the highest number still
 * in use, so the next document reuses it; deleting any other numbered document leaves
 * a gap (the human's decision, PROGRESS.md 2.6). The delivery note of an invoice is
 * deleted with it, its number given back by the same rule in its own series. Deleting
 * a credit note restores the invoice it cancelled.
 *
 * Throws `AppError` NOT_FOUND, or CONFLICT for an invoice a credit note cancels.
 */
export function deleteInvoice(db: Database.Database, id: number): void {
  db.transaction(() => {
    const row = readInvoiceRow(db, id)
    if (row === null) throw new AppError('NOT_FOUND', `no invoice with id ${id}`)
    if (row.kind === 'invoice') {
      const credit = creditNoteOf(db, id)
      if (credit !== undefined) {
        throw new AppError(
          'CONFLICT',
          `invoice ${row.number_text ?? id} is cancelled by credit note ${credit ?? ''}: delete the credit note first`
        )
      }
    }
    const note = readDeliveryNoteOfInvoice(db, id)
    if (note !== null) {
      db.prepare('DELETE FROM delivery_note WHERE id = @id').run({ id: note.id })
      releaseNumber(db, 'delivery_note', note.year, note.number)
    }
    db.prepare('DELETE FROM invoice WHERE id = @id').run({ id })
    if (row.status === 'issued' && row.year !== null && row.number !== null) {
      releaseNumber(db, row.kind, row.year, row.number)
    }
  })()
}

/**
 * Cancel issued invoice `originalId` with a credit note issued on `today` for its whole
 * amount: same lines with negated quantities, every total negated, the original client
 * snapshot, a fresh company snapshot that keeps the original VAT regime, and the next
 * credit-note number of the year. The
 * invoice plus its credit note add up to exactly 0. An invoice is cancelled once.
 */
export function createCreditNote(db: Database.Database, originalId: number, today: string): InvoiceDocument {
  const year = assertToday(today)
  const id = db.transaction(() => {
    const original = readInvoiceRow(db, originalId)
    if (original === null) throw new AppError('NOT_FOUND', `no invoice with id ${originalId}`)
    if (original.kind !== 'invoice' || original.status !== 'issued') {
      throw new AppError('CONFLICT', 'only an issued invoice can be cancelled by a credit note')
    }
    const existing = db
      .prepare("SELECT number_text FROM invoice WHERE original_invoice_id = @id AND kind = 'credit_note'")
      .get({ id: originalId }) as { number_text: string | null } | undefined
    if (existing !== undefined) {
      throw new AppError(
        'CONFLICT',
        `invoice ${original.number_text ?? originalId} is already cancelled by credit note ${existing.number_text ?? ''}`.trim()
      )
    }
    const company = getCompany(db)
    if (company === null) throw new AppError('NO_COMPANY', 'the company profile is missing')
    const originalRegime = requireInvoice(db, originalId).vatRegime

    const lines = readLines(db, originalId)
    const totals = negateDocumentTotals({
      lines: lines.map((line) => ({ totalHt: line.lineTotalHt })),
      vatGroups: readGroups(db, originalId),
      totalHt: original.total_ht,
      totalVat: original.total_vat,
      totalTtc: original.total_ttc,
      stampDuty: original.stamp_duty,
      withholding: original.withholding,
      netToPay: original.net_to_pay
    })

    const creditId = insertDraftRow(db, 'credit_note', originalId)
    writeContent(
      db,
      creditId,
      lines.map((line, index) => ({
        ...line,
        quantityThousandths: 0 - line.quantityThousandths,
        lineTotalHt: totals.lines[index]?.totalHt ?? 0
      })),
      totals.vatGroups
    )
    const number = takeNextNumber(db, 'credit_note', year)
    db.prepare(ISSUE).run({
      id: creditId,
      year,
      number,
      numberText: formatDocumentNumber('credit_note', year, number, getNumberFormat(db)),
      date: today,
      clientId: original.client_id,
      // Current company details, but the VAT regime of the cancelled invoice: the credit
      // note reverses those exact VAT amounts even if the regime changed since.
      companySnapshot: JSON.stringify({ ...companySnapshot(company), vatRegime: originalRegime }),
      clientSnapshot: original.client_snapshot,
      paymentMethod: null,
      // The credit note reverses the invoice's stamp duty, so it records the same choice.
      stampDutyApplied: original.stamp_duty_applied,
      ...amountsOf(totals)
    })
    return creditId
  })()
  return requireInvoice(db, id)
}

/** Record (`paidAt` a date) or clear (`null`) the payment of issued invoice `id`. */
export function setInvoicePaid(db: Database.Database, id: number, paidAt: string | null): InvoiceDocument {
  if (paidAt !== null && !isCalendarDate(paidAt)) {
    throw new RangeError(`payment date must be YYYY-MM-DD, got ${paidAt}`)
  }
  const document = requireInvoice(db, id)
  if (document.kind !== 'invoice' || document.status !== 'issued') {
    throw new AppError('CONFLICT', 'only an issued invoice can be marked as paid')
  }
  if (paidAt !== null && document.creditNoteId !== null) {
    throw new AppError('CONFLICT', `invoice ${document.numberText ?? id} is cancelled by a credit note`)
  }
  db.prepare('UPDATE invoice SET paid_at = @paidAt WHERE id = @id').run({ id, paidAt })
  return requireInvoice(db, id)
}
