import { describe, expect, it } from 'vitest'
import { divRoundHalfUp } from '../src/shared/money'
import {
  getVatRates,
  isValidVatRate,
  listUnverifiedRules,
  stampDuty,
  vatRates,
  type TaxRule,
  withholding,
} from '../src/shared/tax-rules'

/** Fails loudly instead of comparing against undefined if an entry disappears. */
const vatValue = (id: string): number => {
  const rule = vatRates.find((candidate) => candidate.id === id)
  if (rule === undefined || rule.value === null) throw new Error(`no VAT rate for ${id}`)
  return rule.value
}

describe('tax-rules: VAT rates', () => {
  it('exposes 1900, 1300 and 700 basis points in order', () => {
    expect(getVatRates()).toEqual([1900, 1300, 700])
  })

  it('keeps each rate attached to its id', () => {
    expect(vatRates.map((rule) => [rule.id, rule.value])).toEqual([
      ['vat-19', 1900],
      ['vat-13', 1300],
      ['vat-7', 700],
    ])
  })

  it('cites the PwC source on every VAT rate', () => {
    for (const rule of vatRates) {
      expect(rule.source).toBe('https://taxsummaries.pwc.com/Tunisia/Corporate/Other-taxes')
    }
  })

  it.each([1900, 1300, 700])('accepts the rate %i', (bp) => {
    expect(isValidVatRate(bp, getVatRates())).toBe(true)
  })

  it.each([2000, 19, 13000, 0, -1900, 700.5])('rejects %i', (bp) => {
    expect(isValidVatRate(bp, getVatRates())).toBe(false)
  })

  it.each(vatRates.map((rule) => rule.id))('%s stores a positive integer rate', (id) => {
    const value = vatValue(id)
    expect(Number.isInteger(value)).toBe(true)
    expect(value).toBeGreaterThan(0)
    expect(value).toBeLessThanOrEqual(10000)
  })

  it('reproduces the VAT of the worked example (docs/PLAN.md 101-128)', () => {
    expect(divRoundHalfUp(336999 * vatValue('vat-19'), 10000)).toBe(64030)
    expect(divRoundHalfUp(72450 * vatValue('vat-7'), 10000)).toBe(5072)
  })
})

describe('tax-rules: unconfirmed entries', () => {
  const rules: TaxRule<number>[] = [stampDuty, withholding]

  for (const rule of rules) {
    it(`${rule.id} carries no value`, () => {
      expect(rule.value).toBeNull()
      expect(rule.verifiedByAccountant).toBe(false)
    })

    it(`${rule.id} records the open legal question`, () => {
      expect(rule.source).toContain('TODO(LEGAL)')
      expect(rule.note).toContain('TODO(LEGAL)')
    })
  }
})

describe('listUnverifiedRules', () => {
  it('lists all five rules in declaration order', () => {
    expect(listUnverifiedRules()).toEqual([
      'vat-19',
      'vat-13',
      'vat-7',
      'stamp-duty',
      'withholding',
    ])
  })

  it('drops a rule once it is verified and carries a value', () => {
    const rule = vatRates.find((candidate) => candidate.id === 'vat-7')
    if (rule === undefined) throw new Error('vat-7 is missing from tax-rules.ts')
    rule.verifiedByAccountant = true
    try {
      expect(listUnverifiedRules()).toEqual(['vat-19', 'vat-13', 'stamp-duty', 'withholding'])
    } finally {
      rule.verifiedByAccountant = false
    }
    expect(listUnverifiedRules()).toHaveLength(5)
  })

  it('keeps a rule listed while its value is still null', () => {
    stampDuty.verifiedByAccountant = true
    try {
      expect(listUnverifiedRules()).toEqual([
        'vat-19',
        'vat-13',
        'vat-7',
        'stamp-duty',
        'withholding',
      ])
    } finally {
      stampDuty.verifiedByAccountant = false
    }
  })
})
