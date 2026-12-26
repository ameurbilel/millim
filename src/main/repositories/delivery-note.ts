/**
 * Delivery-note repository: the identity of a delivery note (`delivery_note`,
 * migrations/006) and its read side. A note mirrors its invoice, so everything it
 * prints apart from its own number — company, client, date, lines — is read from the
 * invoice row and its lines at read time, never copied.
 *
 * Every statement is a literal SQL string with bound parameters.
 */

import type Database from 'better-sqlite3'
import {
  deliveryNoteListFilterSchema,
  type CompanySnapshot,
  type DeliveryNote,
  type DeliveryNoteSummary
} from '../../shared/documents'
import { AppError } from '../errors'
import { parseClientSnapshot, readInvoiceRow } from './invoice'
import { likePattern } from './like'

/** One `delivery_note` row as SQLite returns it. */
export type DeliveryNoteRow = {
  id: number
  invoice_id: number
  year: number
  number: number
  number_text: string
  created_at: string
}

type NoteLineRow = { position: number; description: string; quantity_thousandths: number }

type NoteSummaryRow = {
  id: number
  invoice_id: number
  number_text: string
  date: string
  client_name: string
  invoice_number_text: string
  invoice_cancelled: number
}

const SELECT_NOTE = 'SELECT * FROM delivery_note WHERE id = @id'
const SELECT_NOTE_OF_INVOICE = 'SELECT * FROM delivery_note WHERE invoice_id = @invoiceId'
const INSERT_NOTE = `
  INSERT INTO delivery_note (invoice_id, year, number, number_text, created_at)
  VALUES (@invoiceId, @year, @number, @numberText, @createdAt)
`
const SELECT_NOTE_LINES = `
  SELECT position, description, quantity_thousandths
  FROM invoice_line WHERE invoice_id = @invoiceId ORDER BY position
`
const SELECT_IS_CANCELLED =
  "SELECT EXISTS (SELECT 1 FROM invoice WHERE original_invoice_id = @invoiceId AND kind = 'credit_note') AS cancelled"
const SELECT_LAST_NUMBER = "SELECT last_number FROM sequence WHERE kind = 'delivery_note' AND year = @year"

// The list query is assembled from these fixed fragments only; every value is bound.
const SELECT_SUMMARIES = `
  SELECT d.id, d.invoice_id, d.number_text, i.issue_date AS date,
         json_extract(i.client_snapshot, '$.name') AS client_name, i.number_text AS invoice_number_text,
         EXISTS (SELECT 1 FROM invoice cn WHERE cn.original_invoice_id = i.id AND cn.kind = 'credit_note')
           AS invoice_cancelled
  FROM delivery_note d
  JOIN invoice i ON i.id = d.invoice_id
`
const FILTERS = {
  year: 'd.year = @year',
  search: `((d.number_text COLLATE NOCASE) LIKE @pattern ESCAPE '\\'
            OR (i.number_text COLLATE NOCASE) LIKE @pattern ESCAPE '\\'
            OR (json_extract(i.client_snapshot, '$.name') COLLATE NOCASE) LIKE @pattern ESCAPE '\\')`
} as const
const ORDER_SUMMARIES = ' ORDER BY i.issue_date DESC, d.number DESC, d.id DESC'

export function readDeliveryNoteRow(db: Database.Database, id: number): DeliveryNoteRow | null {
  return (db.prepare(SELECT_NOTE).get({ id }) as DeliveryNoteRow | undefined) ?? null
}

export function readDeliveryNoteOfInvoice(db: Database.Database, invoiceId: number): DeliveryNoteRow | null {
  return (db.prepare(SELECT_NOTE_OF_INVOICE).get({ invoiceId }) as DeliveryNoteRow | undefined) ?? null
}

/** Store the identity of the note of `invoiceId`; the caller took `number` in its transaction. */
export function insertDeliveryNote(
  db: Database.Database,
  note: { invoiceId: number; year: number; number: number; numberText: string }
): number {
  const info = db.prepare(INSERT_NOTE).run({ ...note, createdAt: new Date().toISOString() })
  return Number(info.lastInsertRowid)
}

/** The note with what it mirrors from its invoice, or `null`. */
export function getDeliveryNote(db: Database.Database, id: number): DeliveryNote | null {
  const note = readDeliveryNoteRow(db, id)
  if (note === null) return null
  const invoice = readInvoiceRow(db, note.invoice_id)
  // A note is only created for a numbered invoice, and the foreign key deletes it with
  // the invoice, so its invoice carries both snapshots and a date.
  const company = JSON.parse(invoice?.company_snapshot ?? 'null') as CompanySnapshot | null
  const client = parseClientSnapshot(invoice?.client_snapshot ?? null)
  if (invoice === null || company === null || client === null || invoice.issue_date === null) {
    throw new AppError('CONFLICT', `delivery note ${note.number_text} has no numbered invoice`)
  }
  const lines = db.prepare(SELECT_NOTE_LINES).all({ invoiceId: invoice.id }) as NoteLineRow[]
  const { cancelled } = db.prepare(SELECT_IS_CANCELLED).get({ invoiceId: invoice.id }) as { cancelled: number }
  const last = db.prepare(SELECT_LAST_NUMBER).get({ year: note.year }) as { last_number: number } | undefined
  return {
    id: note.id,
    invoiceId: invoice.id,
    year: note.year,
    number: note.number,
    numberText: note.number_text,
    date: invoice.issue_date,
    company,
    client,
    lines: lines.map((line) => ({
      position: line.position,
      description: line.description,
      quantityThousandths: line.quantity_thousandths
    })),
    invoiceNumberText: invoice.number_text ?? '',
    invoiceCancelled: cancelled === 1,
    isLatestNumber: note.number === last?.last_number,
    createdAt: note.created_at
  }
}

export function requireDeliveryNote(db: Database.Database, id: number): DeliveryNote {
  const note = getDeliveryNote(db, id)
  if (note === null) throw new AppError('NOT_FOUND', `no delivery note with id ${id}`)
  return note
}

/** Newest first (invoice date, then number). Throws `ZodError` for bad filters. */
export function listDeliveryNotes(db: Database.Database, input: unknown = {}): DeliveryNoteSummary[] {
  const filter = deliveryNoteListFilterSchema.parse(input)
  const where: string[] = []
  const params: Record<string, unknown> = {}
  if (filter.year !== undefined) {
    where.push(FILTERS.year)
    params['year'] = filter.year
  }
  const pattern = likePattern(filter.search)
  if (pattern !== null) {
    where.push(FILTERS.search)
    params['pattern'] = pattern
  }
  const sql = `${SELECT_SUMMARIES}${where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''}${ORDER_SUMMARIES}`
  return (db.prepare(sql).all(params) as NoteSummaryRow[]).map((row) => ({
    id: row.id,
    invoiceId: row.invoice_id,
    numberText: row.number_text,
    date: row.date,
    clientName: row.client_name,
    invoiceNumberText: row.invoice_number_text,
    invoiceCancelled: row.invoice_cancelled === 1
  }))
}
