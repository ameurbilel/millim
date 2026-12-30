import { describe, expect, it } from 'vitest'
import type { DraftInvoice } from '../src/shared/mandatory-mentions'
import { checkMandatoryMentions } from '../src/shared/mandatory-mentions'
import { getVatRates } from '../src/shared/tax-rules'

/** The default configured rates, 1900 / 1300 / 700. */
const RATES = getVatRates()
const OPTIONS = { vatRatesBp: RATES }

const supplier = { taxId: '1234567X/A/M/000', vatRegime: 'real' as const }
const client = {
  type: 'company' as const,
  name: 'Société Alfa',
  address: '10 rue de la Liberté, Tunis',
  taxId: '430900X/A/M/000',
}
const line = { description: 'Consulting', unitPriceMillimes: 12500, vatRateBp: 1900 }

type Patches = {
  invoiceNumber?: string
  operationDate?: string
  supplier?: Partial<DraftInvoice['supplier']>
  client?: Partial<DraftInvoice['client']>
  lines?: DraftInvoice['lines']
}

/** A draft that passes, with the given parts replaced. `undefined` removes a field. */
function draft(patches: Patches = {}): DraftInvoice {
  return {
    invoiceNumber: 'invoiceNumber' in patches ? patches.invoiceNumber : 'F2026-001',
    operationDate: 'operationDate' in patches ? patches.operationDate : '2026-12-19',
    supplier: { ...supplier, ...patches.supplier },
    client: { ...client, ...patches.client },
    lines: patches.lines ?? [line],
  }
}

function codes(d: DraftInvoice): string[] {
  return checkMandatoryMentions(d, OPTIONS).map((mention) => mention.code)
}

describe('checkMandatoryMentions', () => {
  it('returns no mention for a complete draft', () => {
    expect(checkMandatoryMentions(draft(), OPTIONS)).toEqual([])
  })

  it('returns no mention for a complete draft when the number is required', () => {
    expect(checkMandatoryMentions(draft(), { requireNumber: true, vatRatesBp: RATES })).toEqual([])
  })

  // --- OPERATION_DATE ---
  it('reports OPERATION_DATE when the date is missing', () => {
    expect(codes(draft({ operationDate: undefined }))).toContain('OPERATION_DATE')
  })

  it('reports OPERATION_DATE for 2026-02-30, which is not a real date', () => {
    expect(codes(draft({ operationDate: '2026-02-30' }))).toContain('OPERATION_DATE')
  })

  it('reports OPERATION_DATE for a date that is not YYYY-MM-DD', () => {
    expect(codes(draft({ operationDate: '19/12/2026' }))).toContain('OPERATION_DATE')
  })

  it.each(['2026-12-31', '2024-02-29', '2026-01-01'])(
    'accepts the real date %s',
    (operationDate) => {
      expect(codes(draft({ operationDate }))).toEqual([])
    },
  )

  // --- INVOICE_NUMBER ---
  it('reports INVOICE_NUMBER when the number is required and missing', () => {
    expect(
      checkMandatoryMentions(draft({ invoiceNumber: undefined }), { requireNumber: true, vatRatesBp: RATES }).map(
        (mention) => mention.code,
      ),
    ).toEqual(['INVOICE_NUMBER'])
  })

  it('does not require a number while the draft is being edited', () => {
    expect(codes(draft({ invoiceNumber: undefined }))).toEqual([])
  })

  it('reports INVOICE_NUMBER when a required number is blank', () => {
    const result = checkMandatoryMentions(draft({ invoiceNumber: '   ' }), { requireNumber: true, vatRatesBp: RATES })
    expect(result.map((mention) => mention.code)).toEqual(['INVOICE_NUMBER'])
    expect(result[0]?.field).toBe('invoiceNumber')
  })

  // --- CLIENT_NAME and CLIENT_ADDRESS ---
  it('reports CLIENT_NAME when the client name is missing', () => {
    expect(codes(draft({ client: { name: undefined } }))).toContain('CLIENT_NAME')
  })

  it('reports CLIENT_NAME when the client name is only spaces', () => {
    expect(codes(draft({ client: { name: '   ' } }))).toContain('CLIENT_NAME')
  })

  it('reports CLIENT_ADDRESS when the client address is missing', () => {
    expect(codes(draft({ client: { address: undefined } }))).toContain('CLIENT_ADDRESS')
  })

  // --- CLIENT_TAX_ID ---
  it('reports CLIENT_TAX_ID for a company client without a tax ID', () => {
    expect(codes(draft({ client: { type: 'company', taxId: undefined } }))).toContain('CLIENT_TAX_ID')
  })

  it('accepts an individual client without a tax ID', () => {
    expect(codes(draft({ client: { type: 'individual', taxId: undefined } }))).toEqual([])
  })

  it('accepts a foreign client without a tax ID', () => {
    expect(codes(draft({ client: { type: 'foreign', taxId: undefined } }))).toEqual([])
  })

  it('reports CLIENT_TAX_ID_INVALID for a company client with a bad matricule', () => {
    expect(codes(draft({ client: { type: 'company', taxId: '12345X/A/M/00' } }))).toContain(
      'CLIENT_TAX_ID_INVALID',
    )
  })

  it('reports CLIENT_TAX_ID_INVALID for an individual client with a bad matricule', () => {
    expect(codes(draft({ client: { type: 'individual', taxId: 'not-a-tax-id' } }))).toContain(
      'CLIENT_TAX_ID_INVALID',
    )
  })

  it.each(['company', 'individual'] as const)(
    'accepts a %s client matricule with any code letters (1234567X/Z/Q/000)',
    (type) => {
      expect(codes(draft({ client: { type, taxId: '1234567X/Z/Q/000' } }))).toEqual([])
    },
  )

  it('still reports CLIENT_TAX_ID_INVALID for a client matricule with a digit as a code letter', () => {
    expect(codes(draft({ client: { type: 'company', taxId: '1234567X/Z/1/000' } }))).toEqual([
      'CLIENT_TAX_ID_INVALID',
    ])
  })

  it('keeps the supplier matricule to the known code letters', () => {
    expect(codes(draft({ supplier: { taxId: '1234567X/Z/Q/000' } }))).toEqual(['SUPPLIER_TAX_ID_INVALID'])
  })

  it('accepts any non-empty foreign client tax ID without parsing it', () => {
    expect(codes(draft({ client: { type: 'foreign', taxId: 'FR12345678901' } }))).toEqual([])
  })

  // --- SUPPLIER_TAX_ID ---
  it('reports SUPPLIER_TAX_ID when the supplier tax ID is missing', () => {
    expect(codes(draft({ supplier: { taxId: undefined } }))).toContain('SUPPLIER_TAX_ID')
  })

  it('reports SUPPLIER_TAX_ID_INVALID for a malformed supplier matricule', () => {
    expect(codes(draft({ supplier: { taxId: '12345671/A/M/000' } }))).toContain(
      'SUPPLIER_TAX_ID_INVALID',
    )
  })

  it('reports SUPPLIER_NOT_VAT_REGISTERED for VAT code N under the real regime', () => {
    expect(codes(draft({ supplier: { taxId: '1234567X/N/M/000' } }))).toContain(
      'SUPPLIER_NOT_VAT_REGISTERED',
    )
  })

  it.each(['A', 'B', 'D', 'P'])('accepts VAT code %s under the real regime', (vatCode) => {
    expect(codes(draft({ supplier: { taxId: `1234567X/${vatCode}/M/000` } }))).toEqual([])
  })

  it('accepts VAT code N for a flat-rate supplier', () => {
    expect(
      codes(
        draft({
          supplier: { taxId: '1234567X/N/M/000', vatRegime: 'flat_rate' },
          lines: [{ description: 'Consulting', unitPriceMillimes: 12500 }],
        }),
      ),
    ).toEqual([])
  })

  // --- lines ---
  it('reports NO_LINES when the invoice has no line', () => {
    const result = checkMandatoryMentions(draft({ lines: [] }), OPTIONS)
    expect(result.map((mention) => mention.code)).toEqual(['NO_LINES'])
    expect(result[0]?.field).toBe('lines')
  })

  it('reports LINE_DESCRIPTION for a line without a description', () => {
    expect(
      codes(draft({ lines: [{ unitPriceMillimes: 12500, vatRateBp: 1900 }] })),
    ).toContain('LINE_DESCRIPTION')
  })

  it('reports LINE_UNIT_PRICE for a negative unit price', () => {
    expect(codes(draft({ lines: [{ ...line, unitPriceMillimes: -1 }] }))).toContain('LINE_UNIT_PRICE')
  })

  it('reports LINE_UNIT_PRICE when the unit price is missing', () => {
    expect(codes(draft({ lines: [{ ...line, unitPriceMillimes: undefined }] }))).toContain(
      'LINE_UNIT_PRICE',
    )
  })

  it('reports LINE_UNIT_PRICE for a price that is not a whole number of millimes', () => {
    expect(codes(draft({ lines: [{ ...line, unitPriceMillimes: 12.5 }] }))).toContain('LINE_UNIT_PRICE')
  })

  it('accepts a zero unit price', () => {
    expect(codes(draft({ lines: [{ ...line, unitPriceMillimes: 0 }] }))).toEqual([])
  })

  it('reports LINE_VAT_RATE for a rate that is not in the tax rules table', () => {
    expect(codes(draft({ lines: [{ ...line, vatRateBp: 2000 }] }))).toContain('LINE_VAT_RATE')
  })

  it('reports LINE_VAT_RATE when the rate is missing', () => {
    expect(codes(draft({ lines: [{ ...line, vatRateBp: undefined }] }))).toContain('LINE_VAT_RATE')
  })

  it.each([1900, 1300, 700])('accepts VAT rate %d under the real regime', (vatRateBp) => {
    expect(codes(draft({ lines: [{ ...line, vatRateBp }] }))).toEqual([])
  })

  it('skips every VAT rate check for a client not subject to VAT, and keeps it otherwise', () => {
    const lines = [{ ...line, vatRateBp: undefined }]
    expect(codes(draft({ client: { vatRegistered: false }, lines }))).toEqual([])
    expect(codes(draft({ client: { vatRegistered: true }, lines }))).toEqual(['LINE_VAT_RATE'])
  })

  it('skips every VAT rate check for a flat-rate supplier', () => {
    expect(
      codes(
        draft({
          supplier: { vatRegime: 'flat_rate' },
          lines: [
            { ...line, vatRateBp: undefined },
            { ...line, vatRateBp: 2000 },
          ],
        }),
      ),
    ).toEqual([])
  })

  // --- reporting every problem, in order ---
  it('reports two problems at once', () => {
    expect(codes(draft({ client: { name: undefined, address: undefined } }))).toEqual([
      'CLIENT_NAME',
      'CLIENT_ADDRESS',
    ])
  })

  it('reports every problem of a broken draft in header, supplier, client, lines order', () => {
    expect(
      codes(
        draft({
          operationDate: undefined,
          invoiceNumber: undefined,
          supplier: { taxId: undefined },
          client: { name: undefined, taxId: undefined },
          lines: [],
        }),
      ),
    ).toEqual([
      'OPERATION_DATE',
      'SUPPLIER_TAX_ID',
      'CLIENT_NAME',
      'CLIENT_TAX_ID',
      'NO_LINES',
    ])
  })

  it('puts INVOICE_NUMBER after OPERATION_DATE when both are missing', () => {
    expect(
      checkMandatoryMentions(draft({ operationDate: undefined, invoiceNumber: '' }), {
        requireNumber: true,
        vatRatesBp: RATES,
      }).map((mention) => mention.code),
    ).toEqual(['OPERATION_DATE', 'INVOICE_NUMBER'])
  })

  it('names the line index in the field of a line problem', () => {
    const result = checkMandatoryMentions(
      draft({
        lines: [line, { ...line, description: undefined, unitPriceMillimes: -5, vatRateBp: 2000 }],
      }),
      OPTIONS,
    )
    expect(result.map((mention) => [mention.code, mention.field])).toEqual([
      ['LINE_DESCRIPTION', 'lines[1].description'],
      ['LINE_UNIT_PRICE', 'lines[1].unitPriceMillimes'],
      ['LINE_VAT_RATE', 'lines[1].vatRateBp'],
    ])
  })

  it('reports one entry per broken line', () => {
    expect(codes(draft({ lines: [{}, {}] }))).toEqual([
      'LINE_DESCRIPTION',
      'LINE_UNIT_PRICE',
      'LINE_VAT_RATE',
      'LINE_DESCRIPTION',
      'LINE_UNIT_PRICE',
      'LINE_VAT_RATE',
    ])
  })
})
