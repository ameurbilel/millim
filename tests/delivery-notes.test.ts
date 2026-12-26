import type Database from 'better-sqlite3'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db'
import { MissingMentionsError } from '../src/main/errors'
import { createClient } from '../src/main/repositories/client'
import { saveCompany } from '../src/main/repositories/company'
import { getDeliveryNote, listDeliveryNotes } from '../src/main/repositories/delivery-note'
import { getInvoice } from '../src/main/repositories/invoice'
import { createDeliveryNote, deleteDeliveryNote } from '../src/main/services/delivery-notes'
import { createCreditNote, createInvoice, deleteInvoice, updateInvoice } from '../src/main/services/invoices'
import type { InvoiceInput } from '../src/shared/documents'

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url))
const TODAY = '2026-12-20'

const LINES: InvoiceInput['lines'] = [
  { description: 'Chaises', quantityThousandths: 4000, unitPriceMillimes: 50000, discountBp: 0, vatRateBp: 1900 },
  { description: 'Câble', quantityThousandths: 2500, unitPriceMillimes: 3000, discountBp: 0, vatRateBp: 1900 }
]

let db: Database.Database
let clientId: number

function invoiceInput(over: Partial<InvoiceInput> = {}): InvoiceInput {
  return { clientId, date: TODAY, paymentMethod: null, lines: LINES, ...over }
}

function lastNumber(kind: string, year = 2026): number | undefined {
  return (
    db.prepare('SELECT last_number FROM sequence WHERE kind = ? AND year = ?').get(kind, year) as
      | { last_number: number }
      | undefined
  )?.last_number
}

const noteCount = (): unknown => db.prepare('SELECT COUNT(*) FROM delivery_note').pluck().get()

beforeEach(() => {
  db = openDatabase(':memory:', MIGRATIONS_DIR)
  saveCompany(db, { legalName: 'Atelier Ben Ali', taxId: '1234567X/A/M/000', address: 'Tunis', vatRegime: 'real' })
  clientId = createClient(db, { type: 'company', name: 'Société Alfa', address: 'Sfax', taxId: '0430900X/A/M/000' }).id
})

afterEach(() => {
  db.close()
})

describe('delivery note created with its invoice', () => {
  it('numbers BL-2026/0001 then BL-2026/0002, linked both ways', () => {
    const first = createInvoice(db, invoiceInput())
    const second = createInvoice(db, invoiceInput())
    expect(first.deliveryNoteNumberText).toBe('BL-2026/0001')
    expect(second.deliveryNoteNumberText).toBe('BL-2026/0002')
    const note = getDeliveryNote(db, first.deliveryNoteId ?? 0)
    expect(note?.invoiceId).toBe(first.id)
    expect(note?.invoiceNumberText).toBe('2026/0001')
    expect(note?.isLatestNumber).toBe(false)
    expect(getDeliveryNote(db, second.deliveryNoteId ?? 0)?.isLatestNumber).toBe(true)
  })

  it('mirrors the client, the date and the lines, and follows an invoice update under the same number', () => {
    const invoice = createInvoice(db, invoiceInput())
    const noteId = invoice.deliveryNoteId ?? 0
    const note = getDeliveryNote(db, noteId)
    expect(note?.date).toBe(TODAY)
    expect(note?.client.name).toBe('Société Alfa')
    expect(note?.company.taxId).toBe('1234567X/A/M/000')
    expect(note?.lines).toEqual([
      { position: 1, description: 'Chaises', quantityThousandths: 4000 },
      { position: 2, description: 'Câble', quantityThousandths: 2500 }
    ])

    const other = createClient(db, { type: 'individual', name: 'Mme Beta', address: 'Sousse' }).id
    updateInvoice(db, invoice.id, invoiceInput({ clientId: other, date: '2026-11-03', lines: [LINES[1]!] }))
    const updated = getDeliveryNote(db, noteId)
    expect(updated?.numberText).toBe('BL-2026/0001')
    expect(updated?.date).toBe('2026-11-03')
    expect(updated?.client.name).toBe('Mme Beta')
    expect(updated?.lines).toEqual([{ position: 1, description: 'Câble', quantityThousandths: 2500 }])
    expect(noteCount()).toBe(1)
  })

  it('gives an invoice saved before delivery notes existed its note on the next update', () => {
    const invoice = createInvoice(db, invoiceInput())
    db.exec("DELETE FROM delivery_note; DELETE FROM sequence WHERE kind = 'delivery_note'")
    expect(getInvoice(db, invoice.id)?.deliveryNoteId).toBeNull()
    expect(updateInvoice(db, invoice.id, invoiceInput()).deliveryNoteNumberText).toBe('BL-2026/0001')
  })

  it('gives a credit note no delivery note, and flags the note of the cancelled invoice', () => {
    const invoice = createInvoice(db, invoiceInput())
    const credit = createCreditNote(db, invoice.id, TODAY)
    expect(credit.deliveryNoteId).toBeNull()
    expect(noteCount()).toBe(1)
    expect(getDeliveryNote(db, invoice.deliveryNoteId ?? 0)?.invoiceCancelled).toBe(true)
    expect(listDeliveryNotes(db)[0]?.invoiceCancelled).toBe(true)
  })
})

describe('createDeliveryNote', () => {
  it('saves the invoice and returns its note', () => {
    const note = createDeliveryNote(db, invoiceInput())
    expect(note.numberText).toBe('BL-2026/0001')
    expect(getInvoice(db, note.invoiceId)?.deliveryNoteId).toBe(note.id)
  })

  it('refuses an incomplete invoice like createInvoice, writing nothing', () => {
    expect(() => createDeliveryNote(db, invoiceInput({ clientId: null }))).toThrow(MissingMentionsError)
    expect(noteCount()).toBe(0)
    expect(lastNumber('delivery_note')).toBeUndefined()
  })
})

describe('deleting the pair', () => {
  it('deletes the invoice with its note, and the note with its invoice', () => {
    const first = createInvoice(db, invoiceInput())
    const second = createInvoice(db, invoiceInput())
    deleteInvoice(db, first.id)
    expect(getDeliveryNote(db, first.deliveryNoteId ?? 0)).toBeNull()
    deleteDeliveryNote(db, second.deliveryNoteId ?? 0)
    expect(getInvoice(db, second.id)).toBeNull()
    expect(noteCount()).toBe(0)
  })

  it('gives back the latest numbers of both series', () => {
    createInvoice(db, invoiceInput())
    const second = createInvoice(db, invoiceInput())
    deleteDeliveryNote(db, second.deliveryNoteId ?? 0)
    expect(lastNumber('invoice')).toBe(1)
    expect(lastNumber('delivery_note')).toBe(1)
    const next = createInvoice(db, invoiceInput())
    expect([next.numberText, next.deliveryNoteNumberText]).toEqual(['2026/0002', 'BL-2026/0002'])
  })

  it('leaves a gap in both series when the pair is not the latest', () => {
    const first = createInvoice(db, invoiceInput())
    createInvoice(db, invoiceInput())
    deleteInvoice(db, first.id)
    const next = createInvoice(db, invoiceInput())
    expect([next.numberText, next.deliveryNoteNumberText]).toEqual(['2026/0003', 'BL-2026/0003'])
  })

  it('refuses while a credit note cancels the invoice', () => {
    const invoice = createInvoice(db, invoiceInput())
    createCreditNote(db, invoice.id, TODAY)
    expect(() => deleteDeliveryNote(db, invoice.deliveryNoteId ?? 0)).toThrow(/cancelled by credit note/)
    expect(noteCount()).toBe(1)
  })

  it('refuses an unknown note', () => {
    expect(() => deleteDeliveryNote(db, 999)).toThrow(/no delivery note with id 999/)
  })
})

describe('listDeliveryNotes', () => {
  beforeEach(() => {
    createInvoice(db, invoiceInput({ date: '2026-03-01' }))
    createInvoice(db, invoiceInput({ date: '2026-05-01' }))
    const other = createClient(db, { type: 'individual', name: 'Mme 100% Beta', address: 'Sousse' }).id
    createInvoice(db, invoiceInput({ clientId: other, date: '2027-01-10' }))
  })

  it('lists newest first and filters on the year of the number', () => {
    expect(listDeliveryNotes(db).map((note) => note.numberText)).toEqual([
      'BL-2027/0001',
      'BL-2026/0002',
      'BL-2026/0001'
    ])
    expect(listDeliveryNotes(db, { year: 2026 }).map((note) => note.numberText)).toEqual([
      'BL-2026/0002',
      'BL-2026/0001'
    ])
  })

  it('searches the note number, the invoice number and the client name, with literal wildcards', () => {
    const numbers = (search: string): string[] => listDeliveryNotes(db, { search }).map((note) => note.numberText)
    expect(numbers('bl-2026/0002')).toEqual(['BL-2026/0002'])
    expect(numbers('2027/0001')).toEqual(['BL-2027/0001'])
    expect(numbers('alfa')).toEqual(['BL-2026/0002', 'BL-2026/0001'])
    expect(numbers('100%')).toEqual(['BL-2027/0001'])
    expect(numbers('0%')).toEqual(['BL-2027/0001'])
    expect(listDeliveryNotes(db, { search: 'alfa' })[0]).toMatchObject({
      clientName: 'Société Alfa',
      invoiceNumberText: '2026/0002',
      date: '2026-05-01',
      invoiceCancelled: false
    })
  })
})
