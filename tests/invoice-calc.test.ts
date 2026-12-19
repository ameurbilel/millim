import { describe, expect, it } from 'vitest'
import { calcInvoice, type InvoiceLineInput } from '../src/shared/invoice-calc'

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
    expect(calcInvoice(caseOne()).lines).toEqual([{ totalHt: 300000 }, { totalHt: 72450 }, { totalHt: 36999 }])
  })

  it('computes the 19% group as base 336999 / VAT 64030 and the 7% group as base 72450 / VAT 5072', () => {
    expect(calcInvoice(caseOne()).vatGroups).toEqual([
      { rateBp: 1900, baseHt: 336999, vat: 64030 },
      { rateBp: 700, baseHt: 72450, vat: 5072 },
    ])
  })

  it('computes totalHt 409449, totalVat 69102 and totalTtc 478551', () => {
    const { totalHt, totalVat, totalTtc } = calcInvoice(caseOne())
    expect(totalHt).toBe(409449)
    expect(totalVat).toBe(69102)
    expect(totalTtc).toBe(478551)
  })
})

describe('calcInvoice: rounding', () => {
  it('rounds a half millime up: 72450 at 700 bp gives 5072', () => {
    expect(calcInvoice([line({ unitPriceMillimes: 72450, vatRateBp: 700 })]).vatGroups[0]).toEqual({
      rateBp: 700,
      baseHt: 72450,
      vat: 5072,
    })
  })

  it('rounds a half millime line up: 0.5 x 12333 gives 6167', () => {
    expect(calcInvoice([line({ quantityThousandths: 500, unitPriceMillimes: 12333 })]).lines[0]).toEqual({
      totalHt: 6167,
    })
  })

  it('rounds once per group, never per line', () => {
    // Two lines of 50 millimes at 19%: 9.5 each. Per line that would be 10 + 10 = 20;
    // on the group base of 100 it is exactly 19.
    const totals = calcInvoice([
      line({ quantityThousandths: 1000, unitPriceMillimes: 50 }),
      line({ quantityThousandths: 1000, unitPriceMillimes: 50 }),
    ])
    expect(totals.vatGroups).toEqual([{ rateBp: 1900, baseHt: 100, vat: 19 }])
    expect(totals.totalVat).toBe(19)
  })

  it('gives 0 for a 100% discount, with 0 VAT and 0 totals', () => {
    const totals = calcInvoice([line({ unitPriceMillimes: 80500, discountBp: 10000, vatRateBp: 700 })])
    expect(totals.lines).toEqual([{ totalHt: 0 }])
    expect(totals.vatGroups).toEqual([{ rateBp: 700, baseHt: 0, vat: 0 }])
    expect(totals.totalHt).toBe(0)
    expect(totals.totalVat).toBe(0)
    expect(totals.totalTtc).toBe(0)
  })
})

describe('calcInvoice: VAT groups', () => {
  it('puts lines with the same rate in one group', () => {
    const totals = calcInvoice(caseOne())
    expect(totals.vatGroups).toHaveLength(2)
    expect(totals.vatGroups[0]?.baseHt).toBe(300000 + 36999)
  })

  it('sorts the groups by rate descending, whatever the input order', () => {
    const totals = calcInvoice([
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
    expect(calcInvoice(caseOne()).lines.map((entry) => entry.totalHt)).toEqual([300000, 72450, 36999])
  })
})

describe('calcInvoice: large amounts', () => {
  it('computes a line that a double would get wrong', () => {
    // 999 x 9007199254740991 x 9000 / 10000000 = 8098372849937625.
    // The same product in floating point gives 8098372849937624.
    const totals = calcInvoice([
      line({ quantityThousandths: 999, unitPriceMillimes: 9007199254740991, discountBp: 1000, vatRateBp: 700 }),
    ])
    expect(totals.lines[0]).toEqual({ totalHt: 8098372849937625 })
    expect(totals.vatGroups).toEqual([{ rateBp: 700, baseHt: 8098372849937625, vat: 566886099495634 }])
    expect(totals.totalTtc).toBe(8665258949433259)
  })

  it('throws RangeError when a line total passes Number.MAX_SAFE_INTEGER', () => {
    expect(() => calcInvoice([line({ quantityThousandths: 2000, unitPriceMillimes: 9007199254740991 })])).toThrow(
      RangeError,
    )
  })

  it('throws RangeError when two valid lines overflow their group base', () => {
    const huge = line({ unitPriceMillimes: 9007199254740991 })
    expect(() => calcInvoice([huge, huge])).toThrow(/Number.MAX_SAFE_INTEGER/)
  })
})

describe('calcInvoice: validation', () => {
  it('refuses an invoice with zero lines', () => {
    expect(() => calcInvoice([])).toThrow(RangeError)
  })

  it.each([0, -1000, 1.5, 500.25, Number.NaN])('rejects quantityThousandths %s', (quantityThousandths) => {
    expect(() => calcInvoice([line({ quantityThousandths })])).toThrow(/quantityThousandths/)
  })

  it.each([-1, 12.5, Number.NaN])('rejects unitPriceMillimes %s', (unitPriceMillimes) => {
    expect(() => calcInvoice([line({ unitPriceMillimes })])).toThrow(/unitPriceMillimes/)
  })

  it.each([-1, 10001, 123.5, Number.NaN])('rejects discountBp %s', (discountBp) => {
    expect(() => calcInvoice([line({ discountBp })])).toThrow(/discountBp/)
  })

  it.each([2000, 19, 0, -1900, Number.NaN])('rejects the VAT rate %s because tax-rules.ts does not know it', (vatRateBp) => {
    expect(() => calcInvoice([line({ vatRateBp })])).toThrow(/vatRateBp/)
  })

  it('names the offending line in the message', () => {
    const second = line({ quantityThousandths: 2000, unitPriceMillimes: 150000, discountBp: 20000 })
    expect(() => calcInvoice([line({ vatRateBp: 700 }), second])).toThrow(/line 2: discountBp/)
  })

  it('accepts a free line (zero unit price) and gives 0', () => {
    expect(calcInvoice([line({ unitPriceMillimes: 0 })]).totalTtc).toBe(0)
  })
})
