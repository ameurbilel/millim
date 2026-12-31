/**
 * Quote repository (`quote`, `quote_line`, migrations/008-009): the content of a
 * quote computed from its lines with `calcInvoice` (no VAT: the total is the sum of
 * the lines), the statements the quote service (src/main/services/quotes.ts) writes
 * with, and the read side.
 *
 * Every statement is a literal SQL string with bound parameters.
 */

import type Database from 'better-sqlite3'
import {
  quoteListFilterSchema,
  type ClientSnapshot,
  type CompanySnapshot,
  type Quote,
  type QuoteFields,
  type QuoteLine,
  type QuoteSummary
} from '../../shared/documents'
import { calcInvoice, documentChargesVat } from '../../shared/invoice-calc'
import type { Client, Company } from '../../shared/schemas'
import { AppError } from '../errors'
import { getClient } from './client'
import { getCompany } from './company'
import { clientSnapshot, companySnapshot, parseClientSnapshot } from './invoice'
import { likePattern } from './like'

/** One `quote` row as SQLite returns it. */
export type QuoteRow = {
  id: number
  year: number
  number: number
  number_text: string
  date: string
  client_id: number | null
  company_snapshot: string
  client_snapshot: string | null
  total_ht: number
  created_at: string
}

type LineRow = {
  position: number
  description: string
  quantity_thousandths: number
  unit_price: number
  line_total_ht: number
}

type SummaryRow = {
  id: number
  number_text: string
  date: string
  client_id: number | null
  client_name: string | null
  total_ht: number
}

const SELECT_QUOTE = 'SELECT * FROM quote WHERE id = @id'
const SELECT_LINES = `
  SELECT position, description, quantity_thousandths, unit_price, line_total_ht
  FROM quote_line WHERE quote_id = @id ORDER BY position
`
const SELECT_LAST_NUMBER = "SELECT last_number FROM sequence WHERE kind = 'quote' AND year = @year"

const INSERT_QUOTE = `
  INSERT INTO quote (year, number, number_text, date, client_id, company_snapshot, client_snapshot,
                     total_ht, created_at)
  VALUES (@year, @number, @numberText, @date, @clientId, @companySnapshot, @clientSnapshot,
          @totalHt, @createdAt)
`
// Number and year are left out on purpose: editing never renumbers.
const UPDATE_QUOTE = `
  UPDATE quote
  SET date = @date, client_id = @clientId, company_snapshot = @companySnapshot,
      client_snapshot = @clientSnapshot, total_ht = @totalHt
  WHERE id = @id
`
const DELETE_LINES = 'DELETE FROM quote_line WHERE quote_id = @id'
const INSERT_LINE = `
  INSERT INTO quote_line (quote_id, position, description, quantity_thousandths, unit_price, line_total_ht)
  VALUES (@quoteId, @position, @description, @quantityThousandths, @unitPriceMillimes, @lineTotalHt)
`

// The list query is assembled from these fixed fragments only; every value is bound.
const SELECT_SUMMARIES = `
  SELECT q.id, q.number_text, q.date, q.client_id,
         json_extract(q.client_snapshot, '$.name') AS client_name, q.total_ht
  FROM quote q
`
const FILTERS = {
  year: 'q.year = @year',
  clientId: 'q.client_id = @clientId',
  search: `((q.number_text COLLATE NOCASE) LIKE @pattern ESCAPE '\\'
            OR (json_extract(q.client_snapshot, '$.name') COLLATE NOCASE) LIKE @pattern ESCAPE '\\')`
} as const
const ORDER_SUMMARIES = ' ORDER BY q.date DESC, q.number DESC, q.id DESC'

/** A quote computed from its fields, with the live company and client (if any) it used. */
export type QuoteContent = {
  company: Company
  client: Client | null
  lines: QuoteLine[]
  totalHt: number
}

/**
 * Lines and total of `data`: each line is quantity x unit price, rounded like an
 * invoice line, and the total is their sum. No VAT, discount, stamp duty or
 * withholding. Throws `AppError` NO_COMPANY, or NOT_FOUND for an unknown client.
 */
export function computeQuoteContent(db: Database.Database, data: QuoteFields): QuoteContent {
  const company = getCompany(db)
  if (company === null) {
    throw new AppError('NO_COMPANY', 'the company profile must be saved before creating quotes')
  }
  let client: Client | null = null
  if (data.clientId !== null) {
    client = getClient(db, data.clientId)
    if (client === null) throw new AppError('NOT_FOUND', `no client with id ${data.clientId}`)
  }
  const totals = calcInvoice(
    data.lines.map((line) => ({ ...line, discountBp: 0, vatRateBp: null })),
    { chargesVat: false, vatRatesBp: [] }
  )
  return {
    company,
    client,
    lines: data.lines.map((line, index) => ({
      position: index + 1,
      description: line.description,
      quantityThousandths: line.quantityThousandths,
      unitPriceMillimes: line.unitPriceMillimes,
      lineTotalHt: totals.lines[index]?.totalHt ?? 0
    })),
    totalHt: totals.totalHt
  }
}

/** The date, client, snapshot and total columns `INSERT_QUOTE` and `UPDATE_QUOTE` share. */
function storedFields(content: QuoteContent, date: string): Record<string, unknown> {
  return {
    date,
    clientId: content.client?.id ?? null,
    companySnapshot: JSON.stringify(companySnapshot(content.company)),
    clientSnapshot: content.client === null ? null : JSON.stringify(clientSnapshot(content.client)),
    totalHt: content.totalHt
  }
}

/** Replace the lines of quote `quoteId`. */
function writeQuoteLines(db: Database.Database, quoteId: number, content: QuoteContent): void {
  db.prepare(DELETE_LINES).run({ id: quoteId })
  const insertLine = db.prepare(INSERT_LINE)
  for (const line of content.lines) insertLine.run({ quoteId, ...line })
}

/** Store a new quote numbered `number`; the caller took it in its transaction. */
export function insertQuote(
  db: Database.Database,
  identity: { year: number; number: number; numberText: string },
  content: QuoteContent,
  date: string
): number {
  const info = db
    .prepare(INSERT_QUOTE)
    .run({ ...identity, ...storedFields(content, date), createdAt: new Date().toISOString() })
  const quoteId = Number(info.lastInsertRowid)
  writeQuoteLines(db, quoteId, content)
  return quoteId
}

/** Replace date, client, snapshots, total and lines of quote `id`, keeping its number. */
export function updateQuoteRow(db: Database.Database, id: number, content: QuoteContent, date: string): void {
  db.prepare(UPDATE_QUOTE).run({ id, ...storedFields(content, date) })
  writeQuoteLines(db, id, content)
}

export function readQuoteRow(db: Database.Database, id: number): QuoteRow | null {
  return (db.prepare(SELECT_QUOTE).get({ id }) as QuoteRow | undefined) ?? null
}

/** The quote with its lines, or `null`. */
export function getQuote(db: Database.Database, id: number): Quote | null {
  const row = readQuoteRow(db, id)
  if (row === null) return null
  const company = JSON.parse(row.company_snapshot) as CompanySnapshot
  const client: ClientSnapshot | null = row.client_snapshot === null ? null : parseClientSnapshot(row.client_snapshot)
  const lines = (db.prepare(SELECT_LINES).all({ id }) as LineRow[]).map((line) => ({
    position: line.position,
    description: line.description,
    quantityThousandths: line.quantity_thousandths,
    unitPriceMillimes: line.unit_price,
    lineTotalHt: line.line_total_ht
  }))
  const last = db.prepare(SELECT_LAST_NUMBER).get({ year: row.year }) as { last_number: number } | undefined
  return {
    id: row.id,
    year: row.year,
    number: row.number,
    numberText: row.number_text,
    date: row.date,
    clientId: row.client_id,
    company,
    client,
    pricesExclVat: documentChargesVat(company.vatRegime, client?.vatRegistered ?? true),
    lines,
    totalHt: row.total_ht,
    isLatestNumber: row.number === last?.last_number,
    createdAt: row.created_at
  }
}

export function requireQuote(db: Database.Database, id: number): Quote {
  const quote = getQuote(db, id)
  if (quote === null) throw new AppError('NOT_FOUND', `no quote with id ${id}`)
  return quote
}

/** Newest first (date, then number). Throws `ZodError` for bad filters. */
export function listQuotes(db: Database.Database, input: unknown = {}): QuoteSummary[] {
  const filter = quoteListFilterSchema.parse(input)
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
  const pattern = likePattern(filter.search)
  if (pattern !== null) {
    where.push(FILTERS.search)
    params['pattern'] = pattern
  }
  const sql = `${SELECT_SUMMARIES}${where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''}${ORDER_SUMMARIES}`
  return (db.prepare(sql).all(params) as SummaryRow[]).map((row) => ({
    id: row.id,
    numberText: row.number_text,
    date: row.date,
    clientId: row.client_id,
    clientName: row.client_name,
    totalHt: row.total_ht
  }))
}
