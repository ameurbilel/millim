import type Database from 'better-sqlite3'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import { openDatabase } from '../src/main/db'
import { AppError, MissingMentionsError } from '../src/main/errors'
import { createClient, updateClient } from '../src/main/repositories/client'
import { saveCompany } from '../src/main/repositories/company'
import { getInvoice, listInvoices } from '../src/main/repositories/invoice'
import { saveNumberFormat, saveTaxConfig } from '../src/main/repositories/settings'
import {
  createCreditNote,
  createInvoice,
  deleteInvoice,
  setInvoicePaid,
  updateInvoice
} from '../src/main/services/invoices'
import type { InvoiceInput } from '../src/shared/documents'
import { defaultTaxConfig } from '../src/shared/tax-rules'

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url))
const TODAY = '2026-12-20'

const COMPANY = {
  legalName: 'Atelier Ben Ali',
  taxId: '1234567X/A/M/000',
  address: '10 rue de l’Atelier, Tunis',
  vatRegime: 'real'
} as const

const CLIENT = {
  type: 'company',
  name: 'Société Alfa',
  address: '10 avenue H. Bourguiba, Sfax',
  taxId: '430900X/A/M/000'
} as const

/** Test case 1 of docs/PLAN.md, as invoice lines. */
const CASE_ONE: InvoiceInput['lines'] = [
  { description: 'A', quantityThousandths: 2000, unitPriceMillimes: 150000, discountBp: 0, vatRateBp: 1900 },
  { description: 'B', quantityThousandths: 1000, unitPriceMillimes: 80500, discountBp: 1000, vatRateBp: 700 },
  { description: 'C', quantityThousandths: 3000, unitPriceMillimes: 12333, discountBp: 0, vatRateBp: 1900 }
]

let db: Database.Database
let clientId: number

function invoiceInput(over: Partial<InvoiceInput> = {}): InvoiceInput {
  return {
    clientId,
    operationDate: '2026-12-19',
    dueDate: '2027-01-18',
    paymentMethod: 'transfer',
    lines: CASE_ONE,
    ...over
  }
}

function sequenceRows(): unknown[] {
  return db.prepare('SELECT kind, year, last_number FROM sequence').all()
}

beforeEach(() => {
  db = openDatabase(':memory:', MIGRATIONS_DIR)
  saveCompany(db, COMPANY)
  clientId = createClient(db, CLIENT).id
})

afterEach(() => {
  db.close()
})

describe('createInvoice (task 2.4)', () => {
  it('refuses an invoice before the company profile exists', () => {
    const empty = openDatabase(':memory:', MIGRATIONS_DIR)
    try {
      expect(() => createInvoice(empty, { ...invoiceInput(), clientId: null }, TODAY)).toThrow(AppError)
    } finally {
      empty.close()
    }
  })

  it('assigns 2026/0001 with the totals of test case 1 and copies the snapshots', () => {
    const issued = createInvoice(db, invoiceInput(), TODAY)
    expect(issued.status).toBe('issued')
    expect(issued.numberText).toBe('2026/0001')
    expect(issued.issueDate).toBe(TODAY)
    expect(issued.isLatestNumber).toBe(true)
    expect(issued.company?.legalName).toBe('Atelier Ben Ali')
    expect(issued.client?.taxId).toBe('0430900X/A/M/000')
    expect(issued.lines.map((line) => line.lineTotalHt)).toEqual([300000, 72450, 36999])
    expect(issued.vatGroups).toEqual([
      { rateBp: 1900, baseHt: 336999, vat: 64030 },
      { rateBp: 700, baseHt: 72450, vat: 5072 }
    ])
    expect(issued.amounts).toEqual({
      totalHt: 409449,
      totalVat: 69102,
      totalTtc: 478551,
      stampDuty: 0,
      withholding: 0,
      netToPay: 478551
    })
  })

  it('refuses a real-regime line whose rate is not configured, naming the field', () => {
    try {
      createInvoice(db, invoiceInput({ lines: [{ ...CASE_ONE[0]!, vatRateBp: 2000 }] }), TODAY)
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(ZodError)
      expect((error as ZodError).issues[0]?.path).toEqual(['lines', 0, 'vatRateBp'])
    }
    expect(sequenceRows()).toEqual([])
  })

  it('refuses an unknown client', () => {
    expect(() => createInvoice(db, invoiceInput({ clientId: 999 }), TODAY)).toThrow(/no client with id 999/)
  })

  it('keeps the saved invoice unchanged when the client or company changes later', () => {
    const issued = createInvoice(db, invoiceInput(), TODAY)
    updateClient(db, clientId, { ...CLIENT, name: 'Alfa Renamed', address: 'Elsewhere' })
    saveCompany(db, { ...COMPANY, address: 'New address' })
    const again = getInvoice(db, issued.id)
    expect(again?.client?.name).toBe('Société Alfa')
    expect(again?.company?.address).toBe(COMPANY.address)
  })

  it('refuses missing mentions, lists them all, writes nothing and consumes no number', () => {
    try {
      createInvoice(db, invoiceInput({ operationDate: null, lines: [{ ...CASE_ONE[0]!, description: '' }] }), TODAY)
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(MissingMentionsError)
      expect((error as MissingMentionsError).mentions.map((mention) => mention.code)).toEqual([
        'OPERATION_DATE',
        'LINE_DESCRIPTION'
      ])
    }
    expect(sequenceRows()).toEqual([])
    expect(listInvoices(db)).toEqual([])
  })

  it('refuses an invoice without client and without lines', () => {
    try {
      createInvoice(db, invoiceInput({ clientId: null, lines: [] }), TODAY)
      expect.unreachable()
    } catch (error) {
      expect((error as MissingMentionsError).mentions.map((mention) => mention.code)).toEqual([
        'CLIENT_NAME',
        'CLIENT_ADDRESS',
        'CLIENT_TAX_ID',
        'NO_LINES'
      ])
    }
    expect(listInvoices(db)).toEqual([])
  })

  it('numbers gaplessly per year from the issue date, with the configured format', () => {
    const first = createInvoice(db, invoiceInput(), '2026-12-31')
    saveNumberFormat(db, { invoicePrefix: 'F-', creditNotePrefix: 'AV-', digits: 3 })
    const second = createInvoice(db, invoiceInput(), '2026-12-31')
    const nextYear = createInvoice(db, invoiceInput(), '2027-01-01')
    expect([first.numberText, second.numberText, nextYear.numberText]).toEqual(['2026/0001', 'F-2026/002', 'F-2027/001'])
    // A later format change never rewrites an issued number.
    expect(getInvoice(db, first.id)?.numberText).toBe('2026/0001')
  })

  it('applies the configured stamp duty and withholding at save time', () => {
    saveTaxConfig(db, { ...defaultTaxConfig(), stampDutyMillimes: 1000, withholding: { rateBp: 150, thresholdMillimes: 0 } })
    updateClient(db, clientId, { ...CLIENT, withholdingAgent: true })
    const issued = createInvoice(db, invoiceInput(), TODAY)
    expect(issued.amounts).toMatchObject({ stampDuty: 1000, withholding: 7178, netToPay: 478551 + 1000 - 7178 })
  })

  it('saves a flat-rate invoice with no VAT: TTC = HT, no line rate', () => {
    saveCompany(db, { ...COMPANY, taxId: '1234567X/N/M/000', vatRegime: 'flat_rate' })
    const issued = createInvoice(db, invoiceInput(), TODAY)
    expect(issued.lines.every((line) => line.vatRateBp === null)).toBe(true)
    expect(issued.amounts.totalVat).toBe(0)
    expect(issued.amounts.totalTtc).toBe(409449)
    expect(issued.vatGroups).toEqual([])
    expect(issued.vatRegime).toBe('flat_rate')
    expect(issued.company?.vatRegime).toBe('flat_rate')
  })
})

describe('updateInvoice (task 2.6)', () => {
  it('keeps number, issue date and payment, replaces lines, totals and client, refreshes the snapshots', () => {
    const invoice = createInvoice(db, invoiceInput(), TODAY)
    setInvoicePaid(db, invoice.id, '2026-12-21')
    const otherId = createClient(db, { ...CLIENT, name: 'Société Beta', taxId: '1111111X/A/M/000' }).id
    const updated = updateInvoice(db, invoice.id, invoiceInput({ clientId: otherId, lines: [CASE_ONE[1]!] }), '2026-12-28')
    expect(updated.numberText).toBe('2026/0001')
    expect(updated.number).toBe(1)
    expect(updated.issueDate).toBe(TODAY)
    expect(updated.paidAt).toBe('2026-12-21')
    expect(updated.lines).toHaveLength(1)
    expect(updated.amounts.totalTtc).toBe(72450 + 5072)
    expect(updated.vatGroups).toEqual([{ rateBp: 700, baseHt: 72450, vat: 5072 }])
    expect(updated.client?.name).toBe('Société Beta')
    expect(sequenceRows()).toEqual([{ kind: 'invoice', year: 2026, last_number: 1 }])
  })

  it('takes the renamed client only when the invoice is updated', () => {
    const kept = createInvoice(db, invoiceInput(), TODAY)
    const edited = createInvoice(db, invoiceInput(), TODAY)
    updateClient(db, clientId, { ...CLIENT, name: 'Alfa Renamed' })
    expect(updateInvoice(db, edited.id, invoiceInput(), TODAY).client?.name).toBe('Alfa Renamed')
    expect(getInvoice(db, kept.id)?.client?.name).toBe('Société Alfa')
  })

  it('refuses a credit note and an invoice a credit note cancels, changing nothing', () => {
    const invoice = createInvoice(db, invoiceInput(), TODAY)
    const credit = createCreditNote(db, invoice.id, TODAY)
    const changed = invoiceInput({ lines: [CASE_ONE[1]!] })
    for (const id of [invoice.id, credit.id]) {
      try {
        updateInvoice(db, id, changed, TODAY)
        expect.unreachable()
      } catch (error) {
        expect((error as AppError).code).toBe('CONFLICT')
      }
    }
    expect(getInvoice(db, invoice.id)?.lines).toHaveLength(3)
    expect(getInvoice(db, invoice.id)?.amounts).toEqual(invoice.amounts)
    expect(getInvoice(db, credit.id)?.lines).toHaveLength(3)
    expect(getInvoice(db, credit.id)?.amounts).toEqual(credit.amounts)
  })

  it('refuses missing mentions and leaves the invoice unchanged', () => {
    const invoice = createInvoice(db, invoiceInput(), TODAY)
    expect(() => updateInvoice(db, invoice.id, invoiceInput({ operationDate: null }), TODAY)).toThrow(MissingMentionsError)
    expect(getInvoice(db, invoice.id)).toEqual(invoice)
  })

  it('numbers a draft row left by an older version', () => {
    createInvoice(db, invoiceInput(), TODAY)
    const id = Number(
      db
        .prepare(
          `INSERT INTO invoice (kind, status, total_ht, total_vat, total_ttc, stamp_duty, withholding, net_to_pay, created_at)
           VALUES ('invoice', 'draft', 0, 0, 0, 0, 0, 0, '2026-12-01T09:00:00.000Z')`
        )
        .run().lastInsertRowid
    )
    const numbered = updateInvoice(db, id, invoiceInput(), '2026-12-22')
    expect(numbered.status).toBe('issued')
    expect(numbered.numberText).toBe('2026/0002')
    expect(numbered.issueDate).toBe('2026-12-22')
    expect(numbered.amounts.totalTtc).toBe(478551)
  })
})

describe('deleteInvoice (task 2.6)', () => {
  function createThree(): number[] {
    return [1, 2, 3].map(() => createInvoice(db, invoiceInput(), TODAY).id)
  }

  it('gives the number of the latest invoice back', () => {
    createInvoice(db, invoiceInput(), TODAY)
    const second = createInvoice(db, invoiceInput(), TODAY).id
    deleteInvoice(db, second)
    expect(getInvoice(db, second)).toBeNull()
    expect(createInvoice(db, invoiceInput(), TODAY).numberText).toBe('2026/0002')
  })

  it('leaves a gap when a number other than the latest is deleted', () => {
    const [first, second, third] = createThree()
    deleteInvoice(db, second!)
    expect(getInvoice(db, first!)?.isLatestNumber).toBe(false)
    expect(getInvoice(db, third!)?.isLatestNumber).toBe(true)
    expect(createInvoice(db, invoiceInput(), TODAY).numberText).toBe('2026/0004')
  })

  it('steps back to the highest remaining number when the latest is deleted after a gap', () => {
    const [, second, third] = createThree()
    deleteInvoice(db, second!)
    deleteInvoice(db, third!)
    expect(createInvoice(db, invoiceInput(), TODAY).numberText).toBe('2026/0002')
  })

  it('refuses an invoice a credit note cancels, and deletes it once the credit note is gone', () => {
    const invoice = createInvoice(db, invoiceInput(), TODAY)
    const credit = createCreditNote(db, invoice.id, TODAY)
    try {
      deleteInvoice(db, invoice.id)
      expect.unreachable()
    } catch (error) {
      expect((error as AppError).code).toBe('CONFLICT')
    }
    deleteInvoice(db, credit.id)
    expect(getInvoice(db, invoice.id)?.creditNoteId).toBeNull()
    deleteInvoice(db, invoice.id)
    expect(listInvoices(db)).toEqual([])
  })
})

describe('client not subject to VAT (2.2d)', () => {
  const PRIVATE_PERSON = { type: 'individual', name: 'Mme Ben Salah', address: 'Bizerte', vatRegistered: false } as const

  it('saves without VAT, and updating to a client subject to VAT brings VAT back', () => {
    const personId = createClient(db, PRIVATE_PERSON).id
    const saved = createInvoice(db, invoiceInput({ clientId: personId }), TODAY)
    expect(saved.chargesVat).toBe(false)
    expect(saved.lines.map((line) => line.vatRateBp)).toEqual([null, null, null])
    expect(saved.vatGroups).toEqual([])
    expect([saved.amounts.totalHt, saved.amounts.totalVat, saved.amounts.totalTtc]).toEqual([409449, 0, 409449])

    const switched = updateInvoice(db, saved.id, invoiceInput(), TODAY)
    expect(switched.chargesVat).toBe(true)
    expect([switched.amounts.totalVat, switched.amounts.totalTtc]).toEqual([69102, 478551])
  })

  it('accepts a line without a rate for such a client', () => {
    const personId = createClient(db, PRIVATE_PERSON).id
    const lines = CASE_ONE.map((line) => ({ ...line, vatRateBp: null }))
    expect(createInvoice(db, invoiceInput({ clientId: personId, lines }), TODAY).amounts.totalTtc).toBe(409449)
  })

  it('issues without VAT, keeps the stamp duty, and freezes the status in the snapshot', () => {
    saveTaxConfig(db, { ...defaultTaxConfig(), stampDutyMillimes: 1000 })
    const personId = createClient(db, PRIVATE_PERSON).id
    const issued = createInvoice(db, invoiceInput({ clientId: personId }), TODAY)
    expect(issued.chargesVat).toBe(false)
    expect(issued.client?.vatRegistered).toBe(false)
    expect(issued.lines.every((line) => line.vatRateBp === null)).toBe(true)
    expect(issued.vatGroups).toEqual([])
    expect(issued.amounts).toEqual({
      totalHt: 409449,
      totalVat: 0,
      totalTtc: 409449,
      stampDuty: 1000,
      withholding: 0,
      netToPay: 410449
    })

    updateClient(db, personId, { ...PRIVATE_PERSON, vatRegistered: true })
    const reread = getInvoice(db, issued.id)
    expect(reread?.chargesVat).toBe(false)
    expect(reread?.amounts.totalVat).toBe(0)
  })

  it('reads an invoice issued before the status existed as charging VAT', () => {
    // Store an issued row whose client snapshot predates `vatRegistered`, as every
    // invoice issued before migration 003.
    const company = JSON.stringify({ ...COMPANY, phone: null, email: null, rib: null, logoPath: null })
    const legacyClient = JSON.stringify({
      type: 'company',
      name: CLIENT.name,
      taxId: '0430900X/A/M/000',
      address: CLIENT.address,
      email: null,
      phone: null,
      withholdingAgent: false
    })
    const id = Number(
      db
        .prepare(
          `INSERT INTO invoice (kind, status, year, number, number_text, operation_date, issue_date, client_id,
                                company_snapshot, client_snapshot, total_ht, total_vat, total_ttc,
                                stamp_duty, withholding, net_to_pay, created_at)
           VALUES ('invoice', 'issued', 2026, 1, '2026/0001', '2026-12-19', '2026-12-19', ?, ?, ?,
                   100000, 19000, 119000, 0, 0, 119000, '2026-12-19T09:00:00.000Z')`
        )
        .run(clientId, company, legacyClient).lastInsertRowid
    )
    const legacy = getInvoice(db, id)
    expect(legacy?.client?.vatRegistered).toBe(true)
    expect(legacy?.chargesVat).toBe(true)
  })

  it('cancels such an invoice with a credit note that charges no VAT either', () => {
    const personId = createClient(db, PRIVATE_PERSON).id
    const issued = createInvoice(db, invoiceInput({ clientId: personId }), TODAY)
    updateClient(db, personId, { ...PRIVATE_PERSON, vatRegistered: true })
    const credit = createCreditNote(db, issued.id, TODAY)
    expect(credit.chargesVat).toBe(false)
    expect(credit.vatGroups).toEqual([])
    expect([credit.amounts.totalVat, credit.amounts.totalTtc]).toEqual([0, -409449])
  })
})

describe('createCreditNote (task 2.5)', () => {
  it('cancels the whole invoice: AV-2026/0001, negated lines, totals summing to zero', () => {
    saveTaxConfig(db, { ...defaultTaxConfig(), stampDutyMillimes: 1000 })
    const invoice = createInvoice(db, invoiceInput(), TODAY)
    const credit = createCreditNote(db, invoice.id, '2026-12-21')
    expect(credit.kind).toBe('credit_note')
    expect(credit.status).toBe('issued')
    expect(credit.numberText).toBe('AV-2026/0001')
    expect(credit.originalInvoiceId).toBe(invoice.id)
    expect(credit.originalNumberText).toBe('2026/0001')
    expect(credit.lines.map((line) => line.quantityThousandths)).toEqual([-2000, -1000, -3000])
    for (const key of ['totalHt', 'totalVat', 'totalTtc', 'stampDuty', 'withholding', 'netToPay'] as const) {
      expect(invoice.amounts[key] + credit.amounts[key], key).toBe(0)
    }
    expect(credit.vatGroups.map((group) => group.vat)).toEqual([-64030, -5072])
    expect(getInvoice(db, invoice.id)?.creditNoteNumberText).toBe('AV-2026/0001')
  })

  it('keeps the VAT regime of the cancelled invoice when the company changed regime since', () => {
    const invoice = createInvoice(db, invoiceInput(), TODAY)
    saveCompany(db, { ...COMPANY, taxId: '1234567X/N/M/000', vatRegime: 'flat_rate', address: 'Nouvelle adresse' })
    const credit = createCreditNote(db, invoice.id, TODAY)
    expect(credit.vatRegime).toBe('real')
    expect(credit.company?.address).toBe('Nouvelle adresse')
    expect(credit.vatGroups.map((group) => group.vat)).toEqual([-64030, -5072])
  })

  it('refuses a second credit note and a credit note of a credit note', () => {
    const invoice = createInvoice(db, invoiceInput(), TODAY)
    const credit = createCreditNote(db, invoice.id, TODAY)
    expect(() => createCreditNote(db, invoice.id, TODAY)).toThrow(/already cancelled/)
    expect(() => createCreditNote(db, credit.id, TODAY)).toThrow(/only an issued invoice/)
    expect(sequenceRows()).toContainEqual({ kind: 'credit_note', year: 2026, last_number: 1 })
  })
})

describe('payment and list (task 7.1)', () => {
  it('marks an issued invoice paid and unpaid, and refuses a credit note or a credited invoice', () => {
    const invoice = createInvoice(db, invoiceInput(), TODAY)
    expect(setInvoicePaid(db, invoice.id, '2026-12-22').paidAt).toBe('2026-12-22')
    expect(setInvoicePaid(db, invoice.id, null).paidAt).toBeNull()
    const credit = createCreditNote(db, invoice.id, TODAY)
    expect(() => setInvoicePaid(db, credit.id, TODAY)).toThrow(/only an issued invoice/)
    expect(() => setInvoicePaid(db, invoice.id, TODAY)).toThrow(/cancelled by a credit note/)
  })

  it('filters by status, year, unpaid and search', () => {
    const paid = createInvoice(db, invoiceInput(), '2026-12-01')
    setInvoicePaid(db, paid.id, '2026-12-02')
    const credited = createInvoice(db, invoiceInput(), '2026-12-02')
    createCreditNote(db, credited.id, '2026-12-03')
    const open = createInvoice(db, invoiceInput(), '2026-12-04')

    expect(listInvoices(db, { unpaid: true }).map((row) => row.id)).toEqual([open.id])
    expect(listInvoices(db, { status: 'issued', kind: 'credit_note' }).map((row) => row.numberText)).toEqual(['AV-2026/0001'])
    expect(listInvoices(db, { year: 2027 })).toEqual([])
    expect(listInvoices(db, { search: '2026/0003' }).map((row) => row.id)).toEqual([open.id])
    expect(listInvoices(db, { search: 'alfa', status: 'draft' })).toEqual([])
    expect(() => listInvoices(db, { year: 'x' })).toThrow(ZodError)
  })
})
