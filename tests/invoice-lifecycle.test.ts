import type Database from 'better-sqlite3'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import { openDatabase } from '../src/main/db'
import { AppError, MissingMentionsError } from '../src/main/errors'
import { createClient, updateClient } from '../src/main/repositories/client'
import { saveCompany } from '../src/main/repositories/company'
import {
  createDraft,
  deleteDraft,
  getInvoice,
  listInvoices,
  updateDraft
} from '../src/main/repositories/invoice'
import { saveNumberFormat, saveTaxConfig } from '../src/main/repositories/settings'
import { checkDraft, createCreditNote, issueInvoice, setInvoicePaid } from '../src/main/services/invoices'
import type { DraftInput } from '../src/shared/documents'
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

/** Test case 1 of docs/PLAN.md, as draft lines. */
const CASE_ONE: DraftInput['lines'] = [
  { description: 'A', quantityThousandths: 2000, unitPriceMillimes: 150000, discountBp: 0, vatRateBp: 1900 },
  { description: 'B', quantityThousandths: 1000, unitPriceMillimes: 80500, discountBp: 1000, vatRateBp: 700 },
  { description: 'C', quantityThousandths: 3000, unitPriceMillimes: 12333, discountBp: 0, vatRateBp: 1900 }
]

let db: Database.Database
let clientId: number

function draftInput(over: Partial<DraftInput> = {}): DraftInput {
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

describe('drafts (task 2.4a)', () => {
  it('refuses a draft before the company profile exists', () => {
    const empty = openDatabase(':memory:', MIGRATIONS_DIR)
    try {
      expect(() => createDraft(empty, { ...draftInput(), clientId: null })).toThrow(AppError)
    } finally {
      empty.close()
    }
  })

  it('saves a draft with the totals of test case 1 and no number', () => {
    const draft = createDraft(db, draftInput())
    expect(draft.status).toBe('draft')
    expect(draft.numberText).toBeNull()
    expect(draft.lines.map((line) => line.lineTotalHt)).toEqual([300000, 72450, 36999])
    expect(draft.vatGroups).toEqual([
      { rateBp: 1900, baseHt: 336999, vat: 64030 },
      { rateBp: 700, baseHt: 72450, vat: 5072 }
    ])
    expect(draft.amounts).toEqual({
      totalHt: 409449,
      totalVat: 69102,
      totalTtc: 478551,
      stampDuty: 0,
      withholding: 0,
      netToPay: 478551
    })
    expect(draft.client?.name).toBe('Société Alfa')
  })

  it('saves an empty draft with zero totals and no client yet', () => {
    const draft = createDraft(db, draftInput({ clientId: null, operationDate: null, lines: [] }))
    expect(draft.amounts.totalTtc).toBe(0)
    expect(draft.client).toBeNull()
  })

  it('refuses a real-regime line whose rate is not configured, naming the field', () => {
    try {
      createDraft(db, draftInput({ lines: [{ ...CASE_ONE[0]!, vatRateBp: 2000 }] }))
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(ZodError)
      expect((error as ZodError).issues[0]?.path).toEqual(['lines', 0, 'vatRateBp'])
    }
  })

  it('drops the VAT rate under the flat-rate regime: no VAT, TTC = HT', () => {
    saveCompany(db, { ...COMPANY, vatRegime: 'flat_rate' })
    const draft = createDraft(db, draftInput())
    expect(draft.lines.every((line) => line.vatRateBp === null)).toBe(true)
    expect(draft.vatGroups).toEqual([])
    expect(draft.amounts.totalTtc).toBe(409449)
    expect(draft.vatRegime).toBe('flat_rate')
  })

  it('replaces lines on update and deletes a draft', () => {
    const draft = createDraft(db, draftInput())
    const updated = updateDraft(db, draft.id, draftInput({ lines: [CASE_ONE[1]!] }))
    expect(updated.lines).toHaveLength(1)
    expect(updated.amounts.totalTtc).toBe(72450 + 5072)
    deleteDraft(db, draft.id)
    expect(getInvoice(db, draft.id)).toBeNull()
  })

  it('refuses an unknown client', () => {
    expect(() => createDraft(db, draftInput({ clientId: 999 }))).toThrow(/no client with id 999/)
  })
})

describe('issueInvoice (task 2.4b)', () => {
  it('assigns 2026/0001, copies the snapshots and locks the invoice', () => {
    const draft = createDraft(db, draftInput())
    const issued = issueInvoice(db, draft.id, TODAY)
    expect(issued.status).toBe('issued')
    expect(issued.numberText).toBe('2026/0001')
    expect(issued.issueDate).toBe(TODAY)
    expect(issued.company?.legalName).toBe('Atelier Ben Ali')
    expect(issued.client?.taxId).toBe('0430900X/A/M/000')
    expect(issued.amounts.totalTtc).toBe(478551)

    expect(() => updateDraft(db, draft.id, draftInput())).toThrow(/can no longer be changed/)
    expect(() => deleteDraft(db, draft.id)).toThrow(/can no longer be changed/)
    expect(() => db.prepare('DELETE FROM invoice WHERE id = ?').run(draft.id)).toThrow(/cannot be deleted/)
    expect(() => issueInvoice(db, draft.id, TODAY)).toThrow(/already issued/)
  })

  it('keeps the issued invoice unchanged when the client or company changes later', () => {
    const issued = issueInvoice(db, createDraft(db, draftInput()).id, TODAY)
    updateClient(db, clientId, { ...CLIENT, name: 'Alfa Renamed', address: 'Elsewhere' })
    saveCompany(db, { ...COMPANY, address: 'New address' })
    const again = getInvoice(db, issued.id)
    expect(again?.client?.name).toBe('Société Alfa')
    expect(again?.company?.address).toBe(COMPANY.address)
  })

  it('refuses a draft with missing mentions, lists them all and consumes no number', () => {
    const draft = createDraft(db, draftInput({ operationDate: null, lines: [{ ...CASE_ONE[0]!, description: '' }] }))
    try {
      issueInvoice(db, draft.id, TODAY)
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(MissingMentionsError)
      expect((error as MissingMentionsError).mentions.map((mention) => mention.code)).toEqual([
        'OPERATION_DATE',
        'LINE_DESCRIPTION'
      ])
    }
    expect(sequenceRows()).toEqual([])
    expect(getInvoice(db, draft.id)?.status).toBe('draft')
    expect(checkDraft(db, draft.id, TODAY).map((mention) => mention.code)).toEqual([
      'OPERATION_DATE',
      'LINE_DESCRIPTION'
    ])
  })

  it('refuses a draft without client and without lines', () => {
    const draft = createDraft(db, draftInput({ clientId: null, lines: [] }))
    expect(checkDraft(db, draft.id, TODAY).map((mention) => mention.code)).toEqual([
      'CLIENT_NAME',
      'CLIENT_ADDRESS',
      'CLIENT_TAX_ID',
      'NO_LINES'
    ])
  })

  it('numbers gaplessly per year from the issue date, with the configured format', () => {
    const first = issueInvoice(db, createDraft(db, draftInput()).id, '2026-12-31')
    saveNumberFormat(db, { invoicePrefix: 'F-', creditNotePrefix: 'AV-', digits: 3 })
    const second = issueInvoice(db, createDraft(db, draftInput()).id, '2026-12-31')
    const nextYear = issueInvoice(db, createDraft(db, draftInput()).id, '2027-01-01')
    expect([first.numberText, second.numberText, nextYear.numberText]).toEqual(['2026/0001', 'F-2026/002', 'F-2027/001'])
    // A later format change never rewrites an issued number.
    expect(getInvoice(db, first.id)?.numberText).toBe('2026/0001')
  })

  it('applies the configured stamp duty and withholding at issue time', () => {
    saveTaxConfig(db, { ...defaultTaxConfig(), stampDutyMillimes: 1000, withholding: { rateBp: 150, thresholdMillimes: 0 } })
    updateClient(db, clientId, { ...CLIENT, withholdingAgent: true })
    const issued = issueInvoice(db, createDraft(db, draftInput()).id, TODAY)
    expect(issued.amounts).toMatchObject({ stampDuty: 1000, withholding: 7178, netToPay: 478551 + 1000 - 7178 })
  })

  it('refuses at issue a rate removed from the configuration after the draft was saved', () => {
    const draft = createDraft(db, draftInput())
    saveTaxConfig(db, { ...defaultTaxConfig(), vatRatesBp: [1900, 1300] })
    expect(checkDraft(db, draft.id, TODAY).map((mention) => mention.code)).toEqual(['LINE_VAT_RATE'])
  })

  it('issues a flat-rate invoice with no VAT', () => {
    saveCompany(db, { ...COMPANY, taxId: '1234567X/N/M/000', vatRegime: 'flat_rate' })
    const issued = issueInvoice(db, createDraft(db, draftInput()).id, TODAY)
    expect(issued.amounts.totalVat).toBe(0)
    expect(issued.vatGroups).toEqual([])
    expect(issued.company?.vatRegime).toBe('flat_rate')
  })
})

describe('client not subject to VAT (2.2d)', () => {
  const PRIVATE_PERSON = { type: 'individual', name: 'Mme Ben Salah', address: 'Bizerte', vatRegistered: false } as const

  it('saves a draft without VAT but keeps its line rates, which apply again for a client subject to VAT', () => {
    const personId = createClient(db, PRIVATE_PERSON).id
    const draft = createDraft(db, draftInput({ clientId: personId }))
    expect(draft.chargesVat).toBe(false)
    expect(draft.lines.map((line) => line.vatRateBp)).toEqual([1900, 700, 1900])
    expect(draft.vatGroups).toEqual([])
    expect([draft.amounts.totalHt, draft.amounts.totalVat, draft.amounts.totalTtc]).toEqual([409449, 0, 409449])

    const switched = updateDraft(db, draft.id, draftInput())
    expect(switched.chargesVat).toBe(true)
    expect([switched.amounts.totalVat, switched.amounts.totalTtc]).toEqual([69102, 478551])
  })

  it('accepts a line without a rate for such a client', () => {
    const personId = createClient(db, PRIVATE_PERSON).id
    const lines = CASE_ONE.map((line) => ({ ...line, vatRateBp: null }))
    expect(createDraft(db, draftInput({ clientId: personId, lines })).amounts.totalTtc).toBe(409449)
  })

  it('issues without VAT, keeps the stamp duty, and freezes the status in the snapshot', () => {
    saveTaxConfig(db, { ...defaultTaxConfig(), stampDutyMillimes: 1000 })
    const personId = createClient(db, PRIVATE_PERSON).id
    const issued = issueInvoice(db, createDraft(db, draftInput({ clientId: personId })).id, TODAY)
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
    // Issued rows cannot be updated, but they can be inserted: store one whose client
    // snapshot predates `vatRegistered`, as every invoice issued before migration 003.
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
    const issued = issueInvoice(db, createDraft(db, draftInput({ clientId: personId })).id, TODAY)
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
    const invoice = issueInvoice(db, createDraft(db, draftInput()).id, TODAY)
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
    const invoice = issueInvoice(db, createDraft(db, draftInput()).id, TODAY)
    saveCompany(db, { ...COMPANY, taxId: '1234567X/N/M/000', vatRegime: 'flat_rate', address: 'Nouvelle adresse' })
    const credit = createCreditNote(db, invoice.id, TODAY)
    expect(credit.vatRegime).toBe('real')
    expect(credit.company?.address).toBe('Nouvelle adresse')
    expect(credit.vatGroups.map((group) => group.vat)).toEqual([-64030, -5072])
  })

  it('refuses a second credit note, a credit note of a draft and of a credit note', () => {
    const invoice = issueInvoice(db, createDraft(db, draftInput()).id, TODAY)
    const credit = createCreditNote(db, invoice.id, TODAY)
    expect(() => createCreditNote(db, invoice.id, TODAY)).toThrow(/already cancelled/)
    expect(() => createCreditNote(db, credit.id, TODAY)).toThrow(/only an issued invoice/)
    expect(() => createCreditNote(db, createDraft(db, draftInput()).id, TODAY)).toThrow(/only an issued invoice/)
    expect(sequenceRows()).toContainEqual({ kind: 'credit_note', year: 2026, last_number: 1 })
  })
})

describe('payment and list (task 7.1)', () => {
  it('marks an issued invoice paid and unpaid, and refuses a draft or a credited invoice', () => {
    const invoice = issueInvoice(db, createDraft(db, draftInput()).id, TODAY)
    expect(setInvoicePaid(db, invoice.id, '2026-12-22').paidAt).toBe('2026-12-22')
    expect(setInvoicePaid(db, invoice.id, null).paidAt).toBeNull()
    expect(() => setInvoicePaid(db, createDraft(db, draftInput()).id, TODAY)).toThrow(/only an issued invoice/)
    createCreditNote(db, invoice.id, TODAY)
    expect(() => setInvoicePaid(db, invoice.id, TODAY)).toThrow(/cancelled by a credit note/)
  })

  it('filters by status, year, unpaid and search, drafts first', () => {
    const paid = issueInvoice(db, createDraft(db, draftInput()).id, '2026-12-01')
    setInvoicePaid(db, paid.id, '2026-12-02')
    const credited = issueInvoice(db, createDraft(db, draftInput()).id, '2026-12-02')
    createCreditNote(db, credited.id, '2026-12-03')
    const open = issueInvoice(db, createDraft(db, draftInput()).id, '2026-12-04')
    const draft = createDraft(db, draftInput())

    expect(listInvoices(db).map((row) => row.id)[0]).toBe(draft.id)
    expect(listInvoices(db, { unpaid: true }).map((row) => row.id)).toEqual([open.id])
    expect(listInvoices(db, { status: 'issued', kind: 'credit_note' }).map((row) => row.numberText)).toEqual(['AV-2026/0001'])
    expect(listInvoices(db, { year: 2027 })).toEqual([])
    expect(listInvoices(db, { search: '2026/0003' }).map((row) => row.id)).toEqual([open.id])
    expect(listInvoices(db, { search: 'alfa', status: 'draft' }).map((row) => row.clientName)).toEqual(['Société Alfa'])
    expect(() => listInvoices(db, { year: 'x' })).toThrow(ZodError)
  })
})
