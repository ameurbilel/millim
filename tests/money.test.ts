import { describe, expect, it } from 'vitest'
import { basisPointsToPercent, divRoundHalfUp, divRoundHalfUpBig, formatMillimes, parseMoney } from '../src/shared/money'

describe('basisPointsToPercent', () => {
  it.each([
    [1900, '19'],
    [750, '7,5'],
    [125, '1,25'],
    [0, '0']
  ])('writes %d basis points as %s', (value, expected) => {
    expect(basisPointsToPercent(value)).toBe(expected)
  })
})

describe('parseMoney', () => {
  it.each([
    ['12,500', 12500],
    ['12.5', 12500],
    ['12', 12000],
    ['1 234,5', 1234500],
    ['150,000', 150000],
    ['0', 0],
    ['0,001', 1],
    ['0007,50', 7500],
    ['1\u00a0234\u202f500,25', 1234500250],
    ['9007199254740,991', 9007199254740991],
  ])('parses %s as %i millimes', (input, expected) => {
    expect(parseMoney(input)).toEqual({ ok: true, value: expected })
  })

  it.each([
    ['', 'amount is empty'],
    ['   ', 'amount is empty'],
    ['-12,5', 'must not be negative'],
    ['-0,001', 'must not be negative'],
    ['12,5 TND', 'characters other than digits'],
    ['abc', 'characters other than digits'],
    ['12e3', 'characters other than digits'],
    ['12,5000', 'more than 3 decimals'],
    ['1,234.5', 'more than one decimal separator'],
    ['1.234,500', 'more than one decimal separator'],
    [',5', 'no digits before the decimal separator'],
    ['12,', 'no digits after the decimal separator'],
    ['9007199254741,000', 'amount is too large'],
  ])('rejects %s: %s', (input, message) => {
    const result = parseMoney(input)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain(message)
  })
})

describe('formatMillimes', () => {
  it.each([
    [12500, '12,500 TND'],
    [1234500, '1 234,500 TND'],
    [0, '0,000 TND'],
    [-5000, '-5,000 TND'],
    [1, '0,001 TND'],
    [999, '0,999 TND'],
    [1000, '1,000 TND'],
    [123456789012345, '123 456 789 012,345 TND'],
    [64030, '64,030 TND'],
  ])('formats %i as %s', (value, expected) => {
    expect(formatMillimes(value)).toBe(expected)
  })

  it.each([12.5, Number.NaN, 2 ** 53])('throws RangeError for %s', (value) => {
    expect(() => formatMillimes(value)).toThrow(RangeError)
  })
})

describe('divRoundHalfUp', () => {
  it.each([
    [72450 * 700, 10000, 5072],
    [336999 * 1900, 10000, 64030],
    [5, 10, 1],
    [4, 10, 0],
    [6, 10, 1],
    [15, 10, 2],
    [0, 10, 0],
    [30, 10, 3],
    [1234567890123456, 1000, 1234567890123],
  ])('%i / %i -> %i', (numerator, denominator, expected) => {
    expect(divRoundHalfUp(numerator, denominator)).toBe(expected)
  })

  it.each([
    [-5, 10],
    [5, -10],
    [2.5, 10],
    [5, 0.5],
    [5, 0],
  ])('throws RangeError for %s / %s', (numerator, denominator) => {
    expect(() => divRoundHalfUp(numerator, denominator)).toThrow(RangeError)
  })
})

describe('divRoundHalfUpBig', () => {
  it.each([
    [72450n * 700n, 10000n, 5072n],
    [5n, 10n, 1n],
    [4n, 10n, 0n],
    [0n, 10n, 0n],
    [30n, 10n, 3n],
    // The line product of invoice-calc.ts: no double can hold 80 983 728 499 376 250 081 000.
    [999n * 9007199254740991n * 9000n, 10000000n, 8098372849937625n],
  ])('%s / %s -> %s', (numerator, denominator, expected) => {
    expect(divRoundHalfUpBig(numerator, denominator)).toBe(expected)
  })

  it.each([
    [-5n, 10n],
    [5n, -10n],
    [5n, 0n],
  ])('throws RangeError for %s / %s', (numerator, denominator) => {
    expect(() => divRoundHalfUpBig(numerator, denominator)).toThrow(RangeError)
  })
})

describe('parseMoney and formatMillimes agree', () => {
  it.each([0, 1, 12500, 1234500, 123456789012345])('reads back %s from its own display', (value) => {
    const display = formatMillimes(value).replace(/ TND$/, '')
    expect(parseMoney(display)).toEqual({ ok: true, value })
  })
})
