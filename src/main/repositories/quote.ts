/**
 * Quote repository (`quote`, `quote_line`, `quote_vat_group`, migrations/008): the
 * content of a quote computed from its lines with `calcInvoice` against the live
 * company regime, tax config and client, the statements the quote service
 * (src/main/services/quotes.ts) writes with, and the read side.
 *
 * Every statement is a literal SQL string with bound parameters.
 */

import type Database from 'better-sqlite3'
import { z } from 'zod'
import {
  quoteListFilterSchema,
  type CompanySnapshot,
  type Quote,
  type QuoteAmounts,
  type QuoteFields,
  type QuoteLine,
  type QuoteSummary
} from '../../shared/documents'
import { calcInvoice, documentChargesVat, type VatGroup } from '../../shared/invoice-calc'
import type { Client, Company } from '../../shared/schemas'
import { isValidVatRate } from '../../shared/tax-rules'
import { AppError } from '../errors'
import { getClient } from './client'
import { getCompany } from './company'
import { clientSnapshot, companySnapshot, parseClientSnapshot } from './invoice'
import { likePattern } from './like'
import { getTaxConfig } from './settings'

/** One `quote` row as SQLite returns it. */
export type QuoteRow = {
  id: number
  year: number
  number: number
  number_text: string
  date: string
  client_id: number
  company_snapshot: string
  client_snapshot: string
  total_ht: number
  total_vat: number
  total_ttc: number
  created_at: string
}

type LineRow = {
  position: number
  description: string
  quantity_thousandths: number
  unit_price: number
  vat_rate_bp: number | null
  line_total_ht: number
}

type GroupRow = { rate_bp: number; base_ht: number; vat: number }

type SummaryRow = {
  id: number
  number_text: string
  date: string
  client_id: number
  client_name: string
  total_ttc: number
}

const SELECT_QUOTE = 'SELECT * FROM quote WHERE id = @id'
const SELECT_LINES = `
  SELECT position, description, quantity_thousandths, unit_price, vat_rate_bp, line_total_ht
  FROM quote_line WHERE quote_id = @id ORDER BY position
`
const SELECT_GROUPS = 'SELECT rate_bp, base_ht, vat FROM quote_vat_group WHERE quote_id = @id ORDER BY rate_bp DESC'
const SELECT_LAST_NUMBER = "SELECT last_number FROM sequence WHERE kind = 'quote' AND year = @year"

const INSERT_QUOTE = `
  INSERT INTO quote (year, number, number_text, date, client_id, company_snapshot, client_snapshot,
                     total_ht, total_vat, total_ttc, created_at)
  VALUES (@year, @number, @numberText, @date, @clientId, @companySnapshot, @clientSnapshot,
          @totalHt, @totalVat, @totalTtc, @createdAt)
`
// Number and year are left out on purpose: editing never renumbers.
const UPDATE_QUOTE = `
  UPDATE quote
  SET date = @date, client_id = @clientId, company_snapshot = @companySnapshot,
      client_snapshot = @clientSnapshot, total_ht = @totalHt, total_vat = @totalVat, total_ttc = @totalTtc
  WHERE id = @id
`
const DELETE_LINES = 'DELETE FROM quote_line WHERE quote_id = @id'
const DELETE_GROUPS = 'DELETE FROM quote_vat_group WHERE quote_id = @id'
const INSERT_LINE = `
  INSERT INTO quote_line (quote_id, position, description, quantity_thousandths, unit_price,
                          vat_rate_bp, line_total_ht)
  VALUES (@quoteId, @position, @description, @quantityThousandths, @unitPriceMillimes,
          @vatRateBp, @lineTotalHt)
`
const INSERT_GROUP = `
  INSERT INTO quote_vat_group (quote_id, rate_bp, base_ht, vat)
  VALUES (@quoteId, @rateBp, @baseHt, @vat)
`

// The list query is assembled from these fixed fragments only; every value is bound.
const SELECT_SUMMARIES = `
  SELECT q.id, q.number_text, q.date, q.client_id,
         json_extract(q.client_snapshot, '$.name') AS client_name, q.total_ttc
  FROM quote q
`
const FILTERS = {
  year: 'q.year = @year',
  clientId: 'q.client_id = @clientId',
  search: `((q.number_text COLLATE NOCASE) LIKE @pattern ESCAPE '\\'
            OR (json_extract(q.client_snapshot, '$.name') COLLATE NOCASE) LIKE @pattern ESCAPE '\\')`
} as const
const ORDER_SUMMARIES = ' ORDER BY q.date DESC, q.number DESC, q.id DESC'

/** A quote computed from its fields, with the live company and client it used. */
export type QuoteContent = {
  company: Company
  client: Client
  lines: QuoteLine[]
  groups: VatGroup[]
  amounts: QuoteAmounts
}

/**
 * Lines and totals of `data` with the live regime, tax config and client, exactly as
 * an invoice computes them (no discount, no stamp duty, no withholding). When VAT is
 * charged every line needs a configured VAT rate; when it is not the rates are
 * dropped. Throws `ZodError` naming the line whose rate is not configured, or
 * `AppError` NO_COMPANY / NOT_FOUND.
 */
export function computeQuoteContent(db: Database.Database, data: QuoteFields): QuoteContent {
  const company = getCompany(db)
  if (company === null) {
    throw new AppError('NO_COMPANY', 'the company profile must be saved before creating quotes')
  }
  const client = getClient(db, data.clientId)
  if (client === null) throw new AppError('NOT_FOUND', `no client with id ${data.clientId}`)
  const tax = getTaxConfig(db)

  const chargesVat = documentChargesVat(company.vatRegime, client.vatRegistered)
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

  const totals = calcInvoice(
    lines.map((line) => ({ ...line, discountBp: 0 })),
    { chargesVat, vatRatesBp: tax.vatRatesBp }
  )
  return {
    company,
    client,
    lines: lines.map((line, index) => ({
      position: index + 1,
      description: line.description,
      quantityThousandths: line.quantityThousandths,
      unitPriceMillimes: line.unitPriceMillimes,
      vatRateBp: line.vatRateBp,
      lineTotalHt: totals.lines[index]?.totalHt ?? 0
    })),
    groups: totals.vatGroups,
    amounts: { totalHt: totals.totalHt, totalVat: totals.totalVat, totalTtc: totals.totalTtc }
  }
}

/** The date, snapshot and totals columns `INSERT_QUOTE` and `UPDATE_QUOTE` share. */
function storedFields(content: QuoteContent, date: string): Record<string, unknown> {
  return {
    date,
    clientId: content.client.id,
    companySnapshot: JSON.stringify(companySnapshot(content.company)),
    clientSnapshot: JSON.stringify(clientSnapshot(content.client)),
    ...content.amounts
  }
}

/** Replace the lines and VAT groups of quote `quoteId`. */
function writeQuoteContent(db: Database.Database, quoteId: number, content: QuoteContent): void {
  db.prepare(DELETE_LINES).run({ id: quoteId })
  db.prepare(DELETE_GROUPS).run({ id: quoteId })
  const insertLine = db.prepare(INSERT_LINE)
  for (const line of content.lines) insertLine.run({ quoteId, ...line })
  const insertGroup = db.prepare(INSERT_GROUP)
  for (const group of content.groups) insertGroup.run({ quoteId, ...group })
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
  writeQuoteContent(db, quoteId, content)
  return quoteId
}

/** Replace date, snapshots, totals and lines of quote `id`, keeping its number. */
export function updateQuoteRow(db: Database.Database, id: number, content: QuoteContent, date: string): void {
  db.prepare(UPDATE_QUOTE).run({ id, ...storedFields(content, date) })
  writeQuoteContent(db, id, content)
}

export function readQuoteRow(db: Database.Database, id: number): QuoteRow | null {
  return (db.prepare(SELECT_QUOTE).get({ id }) as QuoteRow | undefined) ?? null
}

/** The quote with its lines and VAT groups, or `null`. */
export function getQuote(db: Database.Database, id: number): Quote | null {
  const row = readQuoteRow(db, id)
  if (row === null) return null
  const company = JSON.parse(row.company_snapshot) as CompanySnapshot
  const client = parseClientSnapshot(row.client_snapshot)
  // The column is NOT NULL and checked as JSON; a stored `null` would be corruption.
  if (client === null) throw new AppError('CONFLICT', `quote ${row.number_text} has no client snapshot`)
  const lines = (db.prepare(SELECT_LINES).all({ id }) as LineRow[]).map((line) => ({
    position: line.position,
    description: line.description,
    quantityThousandths: line.quantity_thousandths,
    unitPriceMillimes: line.unit_price,
    vatRateBp: line.vat_rate_bp,
    lineTotalHt: line.line_total_ht
  }))
  const groups = (db.prepare(SELECT_GROUPS).all({ id }) as GroupRow[]).map((group) => ({
    rateBp: group.rate_bp,
    baseHt: group.base_ht,
    vat: group.vat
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
    vatRegime: company.vatRegime,
    chargesVat: documentChargesVat(company.vatRegime, client.vatRegistered),
    lines,
    vatGroups: groups,
    amounts: { totalHt: row.total_ht, totalVat: row.total_vat, totalTtc: row.total_ttc },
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
    totalTtc: row.total_ttc
  }))
}
