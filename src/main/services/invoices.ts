/**
 * The invoice lifecycle (tasks 2.4b, 2.5 and 7.1): issue a draft, cancel an issued
 * invoice with a credit note, record a payment. Each runs in one transaction, so a
 * refused or failed issue consumes no number (`takeNextNumber` rolls back with it).
 */

import type Database from 'better-sqlite3'
import { isCalendarDate } from '../../shared/dates'
import type { DocumentLine, InvoiceDocument } from '../../shared/documents'
import { calcDocument, documentChargesVat, negateDocumentTotals, type DocumentTotals } from '../../shared/invoice-calc'
import { checkMandatoryMentions, type MissingMention } from '../../shared/mandatory-mentions'
import { formatDocumentNumber, type NumberFormat } from '../../shared/numbering'
import type { Client, Company } from '../../shared/schemas'
import type { TaxConfig } from '../../shared/tax-rules'
import { AppError, MissingMentionsError } from '../errors'
import { getClient } from '../repositories/client'
import { getCompany } from '../repositories/company'
import {
  clientSnapshot,
  companySnapshot,
  readGroups,
  readInvoiceRow,
  readLines,
  requireInvoice,
  insertDraftRow,
  writeContent,
  type InvoiceRow
} from '../repositories/invoice'
import { getNumberFormat, getTaxConfig } from '../repositories/settings'
import { peekNextNumber, takeNextNumber } from './sequence'

const ISSUE = `
  UPDATE invoice
  SET status = 'issued', year = @year, number = @number, number_text = @numberText,
      issue_date = @issueDate, operation_date = @operationDate, client_id = @clientId,
      company_snapshot = @companySnapshot, client_snapshot = @clientSnapshot,
      total_ht = @totalHt, total_vat = @totalVat, total_ttc = @totalTtc,
      stamp_duty = @stampDuty, withholding = @withholding, net_to_pay = @netToPay,
      payment_method = @paymentMethod, due_date = @dueDate
  WHERE id = @id AND status = 'draft'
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

type IssueContext = {
  row: InvoiceRow
  company: Company | null
  client: Client | null
  tax: TaxConfig
  format: NumberFormat
  lines: DocumentLine[]
  /** `documentChargesVat` for the live supplier regime and client. */
  chargesVat: boolean
  missing: MissingMention[]
}

/** Everything issuing draft `id` in `year` depends on, and the mentions it still lacks. */
function prepareIssue(db: Database.Database, id: number, year: number): IssueContext {
  const row = readInvoiceRow(db, id)
  if (row === null) throw new AppError('NOT_FOUND', `no invoice with id ${id}`)
  if (row.status !== 'draft') {
    throw new AppError('CONFLICT', `invoice ${row.number_text ?? id} is already issued`)
  }
  const company = getCompany(db)
  const client = row.client_id === null ? null : getClient(db, row.client_id)
  const tax = getTaxConfig(db)
  const format = getNumberFormat(db)
  const lines = readLines(db, id)
  const vatRegime = company?.vatRegime ?? 'real'
  const chargesVat = documentChargesVat(vatRegime, client?.vatRegistered ?? true)
  const missing = checkMandatoryMentions(
    {
      invoiceNumber: formatDocumentNumber(row.kind, year, peekNextNumber(db, row.kind, year), format),
      operationDate: row.operation_date ?? undefined,
      supplier: { taxId: company?.taxId, vatRegime },
      client: {
        type: client?.type ?? 'company',
        name: client?.name,
        address: client?.address,
        taxId: client?.taxId ?? undefined,
        vatRegistered: client?.vatRegistered ?? true
      },
      lines: lines.map((line) => ({
        description: line.description,
        unitPriceMillimes: line.unitPriceMillimes,
        vatRateBp: line.vatRateBp
      }))
    },
    { requireNumber: true, vatRatesBp: tax.vatRatesBp }
  )
  return { row, company, client, tax, format, lines, chargesVat, missing }
}

/** The Article 18 mentions draft `id` still lacks if it were issued on `today`; `[]` when ready. */
export function checkDraft(db: Database.Database, id: number, today: string): MissingMention[] {
  return prepareIssue(db, id, assertToday(today)).missing
}

/**
 * Issue draft `id` on `today` (YYYY-MM-DD, the local date): check every Article 18
 * mention, recompute the totals with the live tax config, take the next number of the
 * issue year, copy the company and client into the snapshots and lock the document.
 *
 * Throws `MissingMentionsError` listing every missing mention (nothing is written and
 * no number is consumed), `AppError` NOT_FOUND / CONFLICT, or RangeError for a line the
 * calculation refuses.
 */
export function issueInvoice(db: Database.Database, id: number, today: string): InvoiceDocument {
  const year = assertToday(today)
  db.transaction(() => {
    const { row, company, client, tax, format, lines, chargesVat, missing } = prepareIssue(db, id, year)
    if (missing.length > 0) throw new MissingMentionsError(missing)
    // The mentions check passed, so both exist; the guard narrows the types.
    if (company === null || client === null || row.operation_date === null) {
      throw new AppError('CONFLICT', 'the draft is incomplete')
    }

    const inputs = lines.map((line) => ({
      quantityThousandths: line.quantityThousandths,
      unitPriceMillimes: line.unitPriceMillimes,
      discountBp: line.discountBp,
      // No VAT charged (flat-rate supplier or client not subject to VAT): the issued
      // lines carry no rate, so the document shows none.
      vatRateBp: chargesVat ? line.vatRateBp : null
    }))
    const totals = calcDocument(inputs, {
      chargesVat,
      tax,
      clientIsWithholdingAgent: client.withholdingAgent
    })
    writeContent(
      db,
      id,
      lines.map((line, index) => ({
        ...line,
        position: index + 1,
        vatRateBp: inputs[index]?.vatRateBp ?? null,
        lineTotalHt: totals.lines[index]?.totalHt ?? 0
      })),
      totals.vatGroups
    )

    const number = takeNextNumber(db, row.kind, year)
    db.prepare(ISSUE).run({
      id,
      year,
      number,
      numberText: formatDocumentNumber(row.kind, year, number, format),
      issueDate: today,
      operationDate: row.operation_date,
      clientId: client.id,
      companySnapshot: JSON.stringify(companySnapshot(company)),
      clientSnapshot: JSON.stringify(clientSnapshot(client)),
      paymentMethod: row.payment_method,
      dueDate: row.due_date,
      ...amountsOf(totals)
    })
  })()
  return requireInvoice(db, id)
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
      issueDate: today,
      operationDate: today,
      clientId: original.client_id,
      // Current company details, but the VAT regime of the cancelled invoice: the credit
      // note reverses those exact VAT amounts even if the regime changed since.
      companySnapshot: JSON.stringify({ ...companySnapshot(company), vatRegime: originalRegime }),
      clientSnapshot: original.client_snapshot,
      paymentMethod: null,
      dueDate: null,
      ...amountsOf(totals)
    })
    return creditId
  })()
  return requireInvoice(db, id)
}

/**
 * Record (`paidAt` a date) or clear (`null`) the payment of issued invoice `id`. The
 * payment date is the only column the immutability trigger lets change.
 */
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
