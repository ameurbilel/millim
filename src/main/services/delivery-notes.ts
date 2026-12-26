/**
 * Delivery notes as a document of their own. A note never exists without its invoice
 * (migrations/006), so creating one saves the invoice and deleting one deletes the
 * pair; both go through the invoice lifecycle (services/invoices.ts), which numbers and
 * releases the two series together.
 */

import type Database from 'better-sqlite3'
import type { DeliveryNote } from '../../shared/documents'
import { AppError } from '../errors'
import { readDeliveryNoteRow, requireDeliveryNote } from '../repositories/delivery-note'
import { createInvoice, deleteInvoice } from './invoices'

/**
 * Save the invoice `input` exactly like `createInvoice` (same checks, same errors) and
 * return the delivery note created with it.
 */
export function createDeliveryNote(db: Database.Database, input: unknown): DeliveryNote {
  const invoice = createInvoice(db, input)
  if (invoice.deliveryNoteId === null) {
    throw new AppError('CONFLICT', `invoice ${invoice.numberText ?? invoice.id} has no delivery note`)
  }
  return requireDeliveryNote(db, invoice.deliveryNoteId)
}

/**
 * Delete delivery note `id` and its invoice, giving back each number that was the last
 * of its series. Throws `AppError` NOT_FOUND, or CONFLICT when a credit note cancels the
 * invoice (delete the credit note first).
 */
export function deleteDeliveryNote(db: Database.Database, id: number): void {
  db.transaction(() => {
    const note = readDeliveryNoteRow(db, id)
    if (note === null) throw new AppError('NOT_FOUND', `no delivery note with id ${id}`)
    deleteInvoice(db, note.invoice_id)
  })()
}
