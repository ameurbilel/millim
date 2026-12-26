import { describe, expect, it } from 'vitest'
import {
  calcDocument,
  calcInvoice,
  documentChargesVat,
  negateDocumentTotals,
  type DocumentContext,
  type InvoiceLineInput,
} from '../src/shared/invoice-calc'
import { defaultTaxConfig, getVatRates } from '../src/shared/tax-rules'

/** Real VAT regime with the default rates 1900 / 1300 / 700. */
const calc = (lines: InvoiceLineInput[]) => calcInvoice(lines, { chargesVat: true, vatRatesBp: getVatRates() })

/** Valid line to mutate in the validation tests. */
const line = (over: Partial<InvoiceLineInput>): InvoiceLineInput => ({
  quantityThousandths: 1000,
  unitPriceMillimes: 80500,
  discountBp: 0,
  vatRateBp: 1900,
  ...over,
})

/** Test case 1 of docs/PLAN.md 114-128, in millimes. */
const caseOne = (): InvoiceLineInput[] => [
  line({ quantityThousandths: 2000, unitPriceMillimes: 150000, vatRateBp: 1900 }),
  line({ quantityThousandths: 1000, unitPriceMillimes: 80500, discountBp: 1000, vatRateBp: 700 }),
  line({ quantityThousandths: 3000, unitPriceMillimes: 12333, vatRateBp: 1900 }),
]

describe('calcInvoice: test case 1 of docs/PLAN.md', () => {
  it('computes the line totals 300000, 72450 and 36999', () => {
    expect(calc(caseOne()).lines).toEqual([{ totalHt: 300000 }, { totalHt: 72450 }, { totalHt: 36999 }])
  })

  it('computes the 19% group as base 336999 / VAT 64030 and the 7% group as base 72450 / VAT 5072', () => {
    expect(calc(caseOne()).vatGroups).toEqual([
      { rateBp: 1900, baseHt: 336999, vat: 64030 },
      { rateBp: 700, baseHt: 72450, vat: 5072 },
    ])
  })

  it('computes totalHt 409449, totalVat 69102 and totalTtc 478551', () => {
    const { totalHt, totalVat, totalTtc } = calc(caseOne())
    expect(totalHt).toBe(409449)
    expect(totalVat).toBe(69102)
    expect(totalTtc).toBe(478551)
  })
})

describe('calcInvoice: rounding', () => {
  it('rounds a half millime up: 72450 at 700 bp gives 5072', () => {
    expect(calc([line({ unitPriceMillimes: 72450, vatRateBp: 700 })]).vatGroups[0]).toEqual({
      rateBp: 700,
      baseHt: 72450,
      vat: 5072,
    })
  })

  it('rounds a half millime line up: 0.5 x 12333 gives 6167', () => {
    expect(calc([line({ quantityThousandths: 500, unitPriceMillimes: 12333 })]).lines[0]).toEqual({
      totalHt: 6167,
    })
  })

  it('rounds once per group, never per line', () => {
    // Two lines of 50 millimes at 19%: 9.5 each. Per line that would be 10 + 10 = 20;
    // on the group base of 100 it is exactly 19.
    const totals = calc([
      line({ quantityThousandths: 1000, unitPriceMillimes: 50 }),
      line({ quantityThousandths: 1000, unitPriceMillimes: 50 }),
    ])
    expect(totals.vatGroups).toEqual([{ rateBp: 1900, baseHt: 100, vat: 19 }])
    expect(totals.totalVat).toBe(19)
  })

  it('gives 0 for a 100% discount, with 0 VAT and 0 totals', () => {
    const totals = calc([line({ unitPriceMillimes: 80500, discountBp: 10000, vatRateBp: 700 })])
    expect(totals.lines).toEqual([{ totalHt: 0 }])
    expect(totals.vatGroups).toEqual([{ rateBp: 700, baseHt: 0, vat: 0 }])
    expect(totals.totalHt).toBe(0)
    expect(totals.totalVat).toBe(0)
    expect(totals.totalTtc).toBe(0)
  })
})

describe('calcInvoice: VAT groups', () => {
  it('puts lines with the same rate in one group', () => {
    const totals = calc(caseOne())
    expect(totals.vatGroups).toHaveLength(2)
    expect(totals.vatGroups[0]?.baseHt).toBe(300000 + 36999)
  })

  it('sorts the groups by rate descending, whatever the input order', () => {
    const totals = calc([
      line({ unitPriceMillimes: 100000, vatRateBp: 700 }),
      line({ unitPriceMillimes: 100000, vatRateBp: 1300 }),
      line({ unitPriceMillimes: 100000, vatRateBp: 1900 }),
    ])
    expect(totals.vatGroups.map((group) => group.rateBp)).toEqual([1900, 1300, 700])
    expect(totals.vatGroups.map((group) => group.vat)).toEqual([19000, 13000, 7000])
    expect(totals.totalHt).toBe(300000)
    expect(totals.totalVat).toBe(39000)
    expect(totals.totalTtc).toBe(339000)
  })

  it('keeps one result entry per input line, in input order', () => {
    expect(calc(caseOne()).lines.map((entry) => entry.totalHt)).toEqual([300000, 72450, 36999])
  })
})

describe('calcInvoice: large amounts', () => {
  it('computes a line that a double would get wrong', () => {
    // 999 x 9007199254740991 x 9000 / 10000000 = 8098372849937625.
    // The same product in floating point gives 8098372849937624.
    const totals = calc([
      line({ quantityThousandths: 999, unitPriceMillimes: 9007199254740991, discountBp: 1000, vatRateBp: 700 }),
    ])
    expect(totals.lines[0]).toEqual({ totalHt: 8098372849937625 })
    expect(totals.vatGroups).toEqual([{ rateBp: 700, baseHt: 8098372849937625, vat: 566886099495634 }])
    expect(totals.totalTtc).toBe(8665258949433259)
  })

  it('throws RangeError when a line total passes Number.MAX_SAFE_INTEGER', () => {
    expect(() => calc([line({ quantityThousandths: 2000, unitPriceMillimes: 9007199254740991 })])).toThrow(
      RangeError,
    )
  })

  it('throws RangeError when two valid lines overflow their group base', () => {
    const huge = line({ unitPriceMillimes: 9007199254740991 })
    expect(() => calc([huge, huge])).toThrow(/Number.MAX_SAFE_INTEGER/)
  })
})

describe('calcInvoice: validation', () => {
  it('refuses an invoice with zero lines', () => {
    expect(() => calc([])).toThrow(RangeError)
  })

  it.each([0, -1000, 1.5, 500.25, Number.NaN])('rejects quantityThousandths %s', (quantityThousandths) => {
    expect(() => calc([line({ quantityThousandths })])).toThrow(/quantityThousandths/)
  })

  it.each([-1, 12.5, Number.NaN])('rejects unitPriceMillimes %s', (unitPriceMillimes) => {
    expect(() => calc([line({ unitPriceMillimes })])).toThrow(/unitPriceMillimes/)
  })

  it.each([-1, 10001, 123.5, Number.NaN])('rejects discountBp %s', (discountBp) => {
    expect(() => calc([line({ discountBp })])).toThrow(/discountBp/)
  })

  it.each([2000, 19, 0, -1900, Number.NaN])('rejects the VAT rate %s because tax-rules.ts does not know it', (vatRateBp) => {
    expect(() => calc([line({ vatRateBp })])).toThrow(/vatRateBp/)
  })

  it('names the offending line in the message', () => {
    const second = line({ quantityThousandths: 2000, unitPriceMillimes: 150000, discountBp: 20000 })
    expect(() => calc([line({ vatRateBp: 700 }), second])).toThrow(/line 2: discountBp/)
  })

  it('accepts a free line (zero unit price) and gives 0', () => {
    expect(calc([line({ unitPriceMillimes: 0 })]).totalTtc).toBe(0)
  })
})

describe('documentChargesVat', () => {
  it.each([
    ['real', true, true],
    ['real', false, false],
    ['flat_rate', true, false],
    ['flat_rate', false, false]
  ] as const)('supplier %s, client subject to VAT %s: charges VAT %s', (regime, clientVatRegistered, expected) => {
    expect(documentChargesVat(regime, clientVatRegistered)).toBe(expected)
  })
})

describe('calcInvoice: configured rates and documents without VAT', () => {
  it('accepts a rate added to the configured list and rejects one removed from it', () => {
    const options = { chargesVat: true, vatRatesBp: [1900, 900] }
    expect(calcInvoice([line({ unitPriceMillimes: 100000, vatRateBp: 900 })], options).totalVat).toBe(9000)
    expect(() => calcInvoice([line({ vatRateBp: 700 })], options)).toThrow(/not a configured VAT rate/)
  })

  it('charges no VAT when the document charges none: no group, VAT 0, TTC = HT', () => {
    const totals = calcInvoice(
      [
        line({ quantityThousandths: 2000, unitPriceMillimes: 150000, vatRateBp: null }),
        line({ unitPriceMillimes: 80500, discountBp: 1000, vatRateBp: null }),
      ],
      { chargesVat: false, vatRatesBp: getVatRates() },
    )
    expect(totals.vatGroups).toEqual([])
    expect(totals.lines).toEqual([{ totalHt: 300000 }, { totalHt: 72450 }])
    expect(totals.totalHt).toBe(372450)
    expect(totals.totalVat).toBe(0)
    expect(totals.totalTtc).toBe(372450)
  })

  it('refuses a VAT rate on a line without VAT and a missing rate on a line with VAT', () => {
    expect(() =>
      calcInvoice([line({ vatRateBp: 1900 })], { chargesVat: false, vatRatesBp: getVatRates() }),
    ).toThrow(/must be null when no VAT is charged/)
    expect(() => calc([line({ vatRateBp: null })])).toThrow(/not a configured VAT rate/)
  })
})

describe('calcDocument: stamp duty and withholding (steps 5-6)', () => {
  const context = (over: Partial<DocumentContext> = {}): DocumentContext => ({
    chargesVat: true,
    tax: defaultTaxConfig(),
    clientIsWithholdingAgent: false,
    applyStampDuty: true,
    ...over,
  })

  it('leaves the configured stamp duty off when the invoice unticks it, and the net follows', () => {
    const tax = { ...defaultTaxConfig(), stampDutyMillimes: 1000, withholding: { rateBp: 150, thresholdMillimes: 0 } }
    const totals = calcDocument(caseOne(), context({ tax, clientIsWithholdingAgent: true, applyStampDuty: false }))
    expect([totals.stampDuty, totals.withholding, totals.netToPay]).toEqual([0, 7178, 478551 - 7178])
  })

  it('adds and withholds nothing while both rules are off (the default config)', () => {
    const totals = calcDocument(caseOne(), context())
    expect([totals.stampDuty, totals.withholding, totals.netToPay]).toEqual([0, 0, 478551])
  })

  it('adds the configured stamp duty to the net to pay', () => {
    const tax = { ...defaultTaxConfig(), stampDutyMillimes: 1000 }
    const totals = calcDocument(caseOne(), context({ tax }))
    expect(totals.stampDuty).toBe(1000)
    expect(totals.netToPay).toBe(479551)
  })

  it('withholds rateBp of the total incl. VAT, rounded half up, for a withholding agent at the threshold', () => {
    // 478551 x 150 / 10000 = 7178.265 -> 7178
    const tax = { ...defaultTaxConfig(), withholding: { rateBp: 150, thresholdMillimes: 478551 } }
    const totals = calcDocument(caseOne(), context({ tax, clientIsWithholdingAgent: true }))
    expect(totals.withholding).toBe(7178)
    expect(totals.netToPay).toBe(478551 - 7178)
  })

  it('without VAT, still adds the stamp duty and withholds on the total, which equals the HT', () => {
    // Test case 1 without VAT: HT 409449 = TTC; 409449 x 150 / 10000 = 6141.735 -> 6142
    const tax = { ...defaultTaxConfig(), stampDutyMillimes: 1000, withholding: { rateBp: 150, thresholdMillimes: 0 } }
    const untaxed = caseOne().map((item) => ({ ...item, vatRateBp: null }))
    const totals = calcDocument(untaxed, context({ chargesVat: false, tax, clientIsWithholdingAgent: true }))
    expect([totals.totalHt, totals.totalVat, totals.totalTtc]).toEqual([409449, 0, 409449])
    expect(totals.vatGroups).toEqual([])
    expect([totals.stampDuty, totals.withholding, totals.netToPay]).toEqual([1000, 6142, 409449 + 1000 - 6142])
  })

  it('withholds nothing below the threshold or for a client that is not an agent', () => {
    const tax = { ...defaultTaxConfig(), withholding: { rateBp: 150, thresholdMillimes: 478552 } }
    expect(calcDocument(caseOne(), context({ tax, clientIsWithholdingAgent: true })).withholding).toBe(0)
    const low = { ...tax, withholding: { rateBp: 150, thresholdMillimes: 0 } }
    expect(calcDocument(caseOne(), context({ tax: low })).withholding).toBe(0)
  })
})

describe('negateDocumentTotals', () => {
  it('cancels a document exactly: every amount plus its negation is 0, with no -0', () => {
    const tax = { ...defaultTaxConfig(), stampDutyMillimes: 1000, withholding: { rateBp: 150, thresholdMillimes: 0 } }
    const totals = calcDocument([...caseOne(), line({ discountBp: 10000 })], {
      chargesVat: true,
      tax,
      clientIsWithholdingAgent: true,
      applyStampDuty: true,
    })
    const credit = negateDocumentTotals(totals)
    expect(credit.netToPay).toBe(-totals.netToPay)
    expect(totals.totalTtc + credit.totalTtc).toBe(0)
    expect(totals.stampDuty + credit.stampDuty).toBe(0)
    expect(totals.withholding + credit.withholding).toBe(0)
    expect(credit.vatGroups).toEqual(totals.vatGroups.map((g) => ({ rateBp: g.rateBp, baseHt: -g.baseHt, vat: -g.vat })))
    expect(Object.is(credit.lines[3]?.totalHt, 0)).toBe(true)
  })
})
