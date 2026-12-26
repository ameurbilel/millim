/**
 * Invoice repository: the read side of every document, and the building blocks the
 * lifecycle service (src/main/services/invoices.ts) writes with — the content of an
 * invoice computed from its lines with `calcDocument` against the live company regime,
 * tax config and client, and the statements that store lines and VAT groups.
 *
 * Every statement is a literal SQL string with bound parameters.
 */

import type Database from 'better-sqlite3'
import { z } from 'zod'
import {
  invoiceListFilterSchema,
  type ClientSnapshot,
  type CompanySnapshot,
  type DocumentAmounts,
  type DocumentLine,
  type InvoiceDocument,
  type InvoiceFields,
  type InvoiceSummary,
  type PaymentMethod
} from '../../shared/documents'
import { calcDocument, documentChargesVat, type VatGroup } from '../../shared/invoice-calc'
import type { DocumentKind } from '../../shared/numbering'
import type { Client, Company } from '../../shared/schemas'
import { isValidVatRate } from '../../shared/tax-rules'
import { AppError } from '../errors'
import { getClient } from './client'
import { getCompany } from './company'
import { likePattern } from './like'
import { getTaxConfig } from './settings'

/** One `invoice` row as SQLite returns it (`migrations/002_invoice_lifecycle.sql`). */
export type InvoiceRow = {
  id: number
  kind: DocumentKind
  status: 'draft' | 'issued'
  year: number | null
  number: number | null
  number_text: string | null
  operation_date: string | null
  issue_date: string | null
  client_id: number | null
  company_snapshot: string | null
  client_snapshot: string | null
  total_ht: number
  total_vat: number
  total_ttc: number
  stamp_duty: number
  /** 0 or 1 (`migrations/007_invoice_stamp_choice.sql`). */
  stamp_duty_applied: number
  withholding: number
  net_to_pay: number
  payment_method: PaymentMethod | null
  original_invoice_id: number | null
  paid_at: string | null
  created_at: string
}

/** A client snapshot as stored: those written before migration 003 have no `vatRegistered`. */
type StoredClientSnapshot = Omit<ClientSnapshot, 'vatRegistered'> & { vatRegistered?: boolean }

type LineRow = {
  position: number
  description: string
  quantity_thousandths: number
  unit_price: number
  discount_bp: number
  vat_rate_bp: number | null
  line_total_ht: number
}

type GroupRow = { rate_bp: number; base_ht: number; vat: number }

type SummaryRow = {
  id: number
  kind: DocumentKind
  status: 'draft' | 'issued'
  number_text: string | null
  date: string | null
  client_id: number | null
  client_name: string | null
  total_ttc: number
  net_to_pay: number
  paid_at: string | null
  credit_note_id: number | null
  original_invoice_id: number | null
  created_at: string
}

const SELECT_INVOICE = 'SELECT * FROM invoice WHERE id = @id'
const SELECT_LINES = `
  SELECT position, description, quantity_thousandths, unit_price, discount_bp, vat_rate_bp, line_total_ht
  FROM invoice_line WHERE invoice_id = @id ORDER BY position
`
const SELECT_GROUPS =
  'SELECT rate_bp, base_ht, vat FROM invoice_vat_group WHERE invoice_id = @id ORDER BY rate_bp DESC'
const SELECT_CREDIT_NOTE =
  "SELECT id, number_text FROM invoice WHERE original_invoice_id = @id AND kind = 'credit_note'"
const SELECT_NUMBER = 'SELECT number_text, issue_date FROM invoice WHERE id = @id'
const SELECT_LAST_NUMBER = 'SELECT last_number FROM sequence WHERE kind = @kind AND year = @year'
const SELECT_DELIVERY_NOTE = 'SELECT id, number_text FROM delivery_note WHERE invoice_id = @id'

const INSERT_DRAFT = `
  INSERT INTO invoice (kind, status, total_ht, total_vat, total_ttc, stamp_duty, withholding,
                       net_to_pay, original_invoice_id, created_at)
  VALUES (@kind, 'draft', 0, 0, 0, 0, 0, 0, @originalInvoiceId, @createdAt)
`
const DELETE_LINES = 'DELETE FROM invoice_line WHERE invoice_id = @id'
const DELETE_GROUPS = 'DELETE FROM invoice_vat_group WHERE invoice_id = @id'
const INSERT_LINE = `
  INSERT INTO invoice_line (invoice_id, position, description, quantity_thousandths, unit_price,
                            discount_bp, vat_rate_bp, line_total_ht)
  VALUES (@invoiceId, @position, @description, @quantityThousandths, @unitPriceMillimes,
          @discountBp, @vatRateBp, @lineTotalHt)
`
const INSERT_GROUP = `
  INSERT INTO invoice_vat_group (invoice_id, rate_bp, base_ht, vat)
  VALUES (@invoiceId, @rateBp, @baseHt, @vat)
`

// The list query is assembled from these fixed fragments only; every value is bound.
const SELECT_SUMMARIES = `
  SELECT i.id, i.kind, i.status, i.number_text, COALESCE(i.issue_date, i.operation_date) AS date,
         i.client_id, COALESCE(json_extract(i.client_snapshot, '$.name'), c.name) AS client_name,
         i.total_ttc, i.net_to_pay, i.paid_at, cn.id AS credit_note_id, i.original_invoice_id,
         i.created_at
  FROM invoice i
  LEFT JOIN client c ON c.id = i.client_id
  LEFT JOIN invoice cn ON cn.original_invoice_id = i.id AND cn.kind = 'credit_note'
`
const FILTERS = {
  year: "((i.status = 'issued' AND i.year = @year) OR (i.status = 'draft' AND CAST(substr(i.created_at, 1, 4) AS INTEGER) = @year))",
  clientId: 'i.client_id = @clientId',
  status: 'i.status = @status',
  kind: 'i.kind = @kind',
  unpaid: "i.kind = 'invoice' AND i.status = 'issued' AND i.paid_at IS NULL AND cn.id IS NULL",
  search: `((i.number_text COLLATE NOCASE) LIKE @pattern ESCAPE '\\'
            OR (COALESCE(json_extract(i.client_snapshot, '$.name'), c.name) COLLATE NOCASE) LIKE @pattern ESCAPE '\\')`
} as const
const ORDER_SUMMARIES = `
  ORDER BY i.status = 'draft' DESC, i.issue_date DESC, i.kind, i.number DESC, i.id DESC
`

/** The company profile minus its fixed columns: what a snapshot stores. */
export function companySnapshot(company: Company): CompanySnapshot {
  return {
    legalName: company.legalName,
    taxId: company.taxId,
    address: company.address,
    phone: company.phone,
    email: company.email,
    rib: company.rib,
    logoPath: company.logoPath,
    vatRegime: company.vatRegime
  }
}

export function clientSnapshot(client: Client): ClientSnapshot {
  return {
    type: client.type,
    name: client.name,
    taxId: client.taxId,
    address: client.address,
    email: client.email,
    phone: client.phone,
    withholdingAgent: client.withholdingAgent,
    vatRegistered: client.vatRegistered
  }
}

/** A stored client snapshot, with the `vatRegistered` older snapshots lack read as true. */
export function parseClientSnapshot(stored: string | null): ClientSnapshot | null {
  const parsed = JSON.parse(stored ?? 'null') as StoredClientSnapshot | null
  return parsed === null ? null : { ...parsed, vatRegistered: parsed.vatRegistered ?? true }
}

function toLine(row: LineRow): DocumentLine {
  return {
    position: row.position,
    description: row.description,
    quantityThousandths: row.quantity_thousandths,
    unitPriceMillimes: row.unit_price,
    discountBp: row.discount_bp,
    vatRateBp: row.vat_rate_bp,
    lineTotalHt: row.line_total_ht
  }
}

export function readInvoiceRow(db: Database.Database, id: number): InvoiceRow | null {
  return (db.prepare(SELECT_INVOICE).get({ id }) as InvoiceRow | undefined) ?? null
}

export function readLines(db: Database.Database, id: number): DocumentLine[] {
  return (db.prepare(SELECT_LINES).all({ id }) as LineRow[]).map(toLine)
}

export function readGroups(db: Database.Database, id: number): VatGroup[] {
  return (db.prepare(SELECT_GROUPS).all({ id }) as GroupRow[]).map((row) => ({
    rateBp: row.rate_bp,
    baseHt: row.base_ht,
    vat: row.vat
  }))
}

/** Replace the lines and VAT groups of a document. */
export function writeContent(
  db: Database.Database,
  invoiceId: number,
  lines: DocumentLine[],
  groups: VatGroup[]
): void {
  db.prepare(DELETE_LINES).run({ id: invoiceId })
  db.prepare(DELETE_GROUPS).run({ id: invoiceId })
  const insertLine = db.prepare(INSERT_LINE)
  for (const line of lines) insertLine.run({ invoiceId, ...line })
  const insertGroup = db.prepare(INSERT_GROUP)
  for (const group of groups) insertGroup.run({ invoiceId, ...group })
}

/**
 * Inserts an empty unnumbered row and returns its id; the lifecycle service fills and
 * numbers it in the same transaction, so no unnumbered row survives a save.
 */
export function insertDraftRow(
  db: Database.Database,
  kind: DocumentKind,
  originalInvoiceId: number | null
): number {
  const info = db
    .prepare(INSERT_DRAFT)
    .run({ kind, originalInvoiceId, createdAt: new Date().toISOString() })
  return Number(info.lastInsertRowid)
}

const ZERO_AMOUNTS: DocumentAmounts = {
  totalHt: 0,
  totalVat: 0,
  totalTtc: 0,
  stampDuty: 0,
  withholding: 0,
  netToPay: 0
}

/** An invoice computed from its fields, with the live company and client it used. */
export type InvoiceContent = {
  company: Company
  client: Client | null
  lines: DocumentLine[]
  groups: VatGroup[]
  amounts: DocumentAmounts
}

function requireCompany(db: Database.Database): Company {
  const company = getCompany(db)
  if (company === null) {
    throw new AppError('NO_COMPANY', 'the company profile must be saved before creating invoices')
  }
  return company
}

/**
 * Lines and totals of `data` with the live regime, tax config and client. When VAT is
 * charged every line needs a configured VAT rate; when it is not (flat-rate supplier,
 * or a client not subject to VAT) the rates are dropped. Throws `ZodError` naming the
 * line whose rate is not configured, or `AppError` NO_COMPANY / NOT_FOUND.
 */
export function computeContent(db: Database.Database, data: InvoiceFields): InvoiceContent {
  const company = requireCompany(db)
  const tax = getTaxConfig(db)
  let client: Client | null = null
  if (data.clientId !== null) {
    client = getClient(db, data.clientId)
    if (client === null) throw new AppError('NOT_FOUND', `no client with id ${data.clientId}`)
  }

  const chargesVat = documentChargesVat(company.vatRegime, client?.vatRegistered ?? true)
  const lines = data.lines.map((line) => ({ ...line, vatRateBp: chargesVat ? line.vatRateBp : null }))
  if (chargesVat) {
    const issues = lines.flatMap((line, index) =>
      line.vatRateBp !== null && isValidVatRate(line.vatRateBp, tax.vatRatesBp)
        ? []
        : [
            {
              code: 'custom' as const,
              path: ['lines', index, 'vatRateBp'],
              message: `VAT rate must be one of the configured rates: ${tax.vatRatesBp.join(', ')} basis points`,
              input: line.vatRateBp
            }
          ]
    )
    if (issues.length > 0) throw new z.ZodError(issues)
  }
  if (lines.length === 0) return { company, client, lines: [], groups: [], amounts: ZERO_AMOUNTS }

  const totals = calcDocument(lines, {
    chargesVat,
    tax,
    clientIsWithholdingAgent: client?.withholdingAgent ?? false,
    applyStampDuty: data.applyStampDuty
  })
  return {
    company,
    client,
    lines: lines.map((line, index) => ({
      position: index + 1,
      ...line,
      lineTotalHt: totals.lines[index]?.totalHt ?? 0
    })),
    groups: totals.vatGroups,
    amounts: {
      totalHt: totals.totalHt,
      totalVat: totals.totalVat,
      totalTtc: totals.totalTtc,
      stampDuty: totals.stampDuty,
      withholding: totals.withholding,
      netToPay: totals.netToPay
    }
  }
}

export function requireInvoice(db: Database.Database, id: number): InvoiceDocument {
  const document = getInvoice(db, id)
  if (document === null) throw new AppError('NOT_FOUND', `no invoice with id ${id}`)
  return document
}

/** The document with its lines, VAT groups and links, or `null`. */
export function getInvoice(db: Database.Database, id: number): InvoiceDocument | null {
  const row = readInvoiceRow(db, id)
  if (row === null) return null

  let company: CompanySnapshot | null
  let client: ClientSnapshot | null
  if (row.status === 'issued') {
    company = JSON.parse(row.company_snapshot ?? 'null') as CompanySnapshot
    client = parseClientSnapshot(row.client_snapshot)
  } else {
    const live = getCompany(db)
    company = live === null ? null : companySnapshot(live)
    const liveClient = row.client_id === null ? null : getClient(db, row.client_id)
    client = liveClient === null ? null : clientSnapshot(liveClient)
  }

  const original =
    row.original_invoice_id === null
      ? undefined
      : (db.prepare(SELECT_NUMBER).get({ id: row.original_invoice_id }) as
          | { number_text: string | null; issue_date: string | null }
          | undefined)
  const creditNote = db.prepare(SELECT_CREDIT_NOTE).get({ id }) as
    | { id: number; number_text: string | null }
    | undefined
  const deliveryNote = db.prepare(SELECT_DELIVERY_NOTE).get({ id }) as { id: number; number_text: string } | undefined
  const lastNumber =
    row.status === 'issued' && row.year !== null
      ? (db.prepare(SELECT_LAST_NUMBER).get({ kind: row.kind, year: row.year }) as { last_number: number } | undefined)
          ?.last_number
      : undefined

  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    year: row.year,
    number: row.number,
    numberText: row.number_text,
    date: row.issue_date ?? row.operation_date,
    paymentMethod: row.payment_method,
    applyStampDuty: row.stamp_duty_applied === 1,
    clientId: row.client_id,
    company,
    client,
    vatRegime: company?.vatRegime ?? 'real',
    chargesVat: documentChargesVat(company?.vatRegime ?? 'real', client?.vatRegistered ?? true),
    lines: readLines(db, id),
    vatGroups: readGroups(db, id),
    amounts: {
      totalHt: row.total_ht,
      totalVat: row.total_vat,
      totalTtc: row.total_ttc,
      stampDuty: row.stamp_duty,
      withholding: row.withholding,
      netToPay: row.net_to_pay
    },
    originalInvoiceId: row.original_invoice_id,
    originalNumberText: original?.number_text ?? null,
    originalIssueDate: original?.issue_date ?? null,
    isLatestNumber: row.number !== null && row.number === lastNumber,
    creditNoteId: creditNote?.id ?? null,
    creditNoteNumberText: creditNote?.number_text ?? null,
    deliveryNoteId: deliveryNote?.id ?? null,
    deliveryNoteNumberText: deliveryNote?.number_text ?? null,
    paidAt: row.paid_at,
    createdAt: row.created_at
  }
}

/** Unnumbered drafts left by older versions first, then documents newest first. Throws `ZodError` for bad filters. */
export function listInvoices(db: Database.Database, input: unknown = {}): InvoiceSummary[] {
  const filter = invoiceListFilterSchema.parse(input)
  const where: string[] = []
  const params: Record<string, unknown> = {}
  if (filter.year !== undefined) {
    where.push(FILTERS.year)
    params['year'] = filter.year
  }
  if (filter.clientId !== undefined) {
    where.push(FILTERS.clientId)
    params['clientId'] = filter.clientId
  }
  if (filter.status !== undefined) {
    where.push(FILTERS.status)
    params['status'] = filter.status
  }
  if (filter.kind !== undefined) {
    where.push(FILTERS.kind)
    params['kind'] = filter.kind
  }
  if (filter.unpaid === true) where.push(FILTERS.unpaid)
  const pattern = likePattern(filter.search)
  if (pattern !== null) {
    where.push(FILTERS.search)
    params['pattern'] = pattern
  }
  const sql = `${SELECT_SUMMARIES}${where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''}${ORDER_SUMMARIES}`
  return (db.prepare(sql).all(params) as SummaryRow[]).map((row) => ({
    id: row.id,
    kind: row.kind,
    status: row.status,
    numberText: row.number_text,
    date: row.date,
    clientId: row.client_id,
    clientName: row.client_name,
    totalTtc: row.total_ttc,
    netToPay: row.net_to_pay,
    paidAt: row.paid_at,
    creditNoteId: row.credit_note_id,
    originalInvoiceId: row.original_invoice_id,
    createdAt: row.created_at
  }))
}
