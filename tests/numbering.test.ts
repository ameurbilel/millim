import { describe, expect, it } from 'vitest'
import { formatDocumentNumber } from '../src/shared/numbering'

/**
 * `format` is `formatDocumentNumber` seen through `unknown` parameters, which is what the
 * guards are for: a kind or a year can reach it from `setting`, from an IPC payload or
 * from a hand-edited row, where TypeScript has no opinion. Where the arguments are known
 * the typed function is called directly.
 */
const format = formatDocumentNumber as unknown as (
  kind: unknown,
  year: unknown,
  number: unknown
) => string

const RANGE_MESSAGE = 'document year must be a whole number between 2000 and 9999'
const NUMBER_MESSAGE = 'document number must be a whole number greater than 0'
const KIND_MESSAGE = 'document kind must be one of: invoice, credit_note, delivery_note, quote'

describe('formatDocumentNumber', () => {
  it('renders an invoice as year/number padded to four digits', () => {
    expect(formatDocumentNumber('invoice', 2026, 1)).toBe('2026/0001')
  })

  it('renders a credit note with the AV- prefix', () => {
    expect(formatDocumentNumber('credit_note', 2026, 1)).toBe('AV-2026/0001')
    expect(formatDocumentNumber('credit_note', 2027, 7)).toBe('AV-2027/0007')
  })

  it('renders a delivery note with the BL- prefix', () => {
    expect(formatDocumentNumber('delivery_note', 2026, 1)).toBe('BL-2026/0001')
  })

  it('renders a quote with the DV- prefix', () => {
    expect(formatDocumentNumber('quote', 2026, 1)).toBe('DV-2026/0001')
  })

  it('pads to four digits and never pads where it is not needed', () => {
    expect(formatDocumentNumber('invoice', 2026, 9)).toBe('2026/0009')
    expect(formatDocumentNumber('invoice', 2026, 12)).toBe('2026/0012')
    expect(formatDocumentNumber('invoice', 2026, 123)).toBe('2026/0123')
    expect(formatDocumentNumber('invoice', 2026, 1234)).toBe('2026/1234')
  })

  it('keeps every digit of a number above 9999 instead of truncating it', () => {
    expect(formatDocumentNumber('invoice', 2026, 10000)).toBe('2026/10000')
    expect(formatDocumentNumber('invoice', 2026, 12345)).toBe('2026/12345')
    expect(formatDocumentNumber('credit_note', 2026, 123456)).toBe('AV-2026/123456')
    expect(formatDocumentNumber('invoice', 2026, Number.MAX_SAFE_INTEGER)).toBe(
      '2026/9007199254740991'
    )
  })

  it('accepts the whole 2000-9999 year range, at both ends', () => {
    expect(formatDocumentNumber('invoice', 2000, 1)).toBe('2000/0001')
    expect(formatDocumentNumber('invoice', 9999, 42)).toBe('9999/0042')
  })

  it('keeps an invoice and a credit note of the same counter apart by the prefix', () => {
    // Both may be number 1 of 2026; UNIQUE (kind, year, number) in `invoice` relies on the
    // kind, and the printed text must not collide either.
    expect(formatDocumentNumber('invoice', 2026, 1)).not.toBe(
      formatDocumentNumber('credit_note', 2026, 1)
    )
  })

  it.each([
    [1999, 'a year before 2000'],
    [10000, 'a year after 9999'],
    [0, 'year 0'],
    [-1, 'a negative year'],
    [2026.5, 'a decimal year'],
    [Number.NaN, 'NaN'],
    [Number.POSITIVE_INFINITY, 'Infinity'],
    [2026n, 'a BigInt year'],
    ['2026', 'a year as text']
  ])('rejects %s: %s', (year, _label) => {
    expect(() => format('invoice', year, 1)).toThrow(RangeError)
    expect(() => format('invoice', year, 1)).toThrow(RANGE_MESSAGE)
  })

  it.each([
    [0, 'number 0'],
    [-1, 'a negative number'],
    [1.5, 'a decimal number'],
    [0.001, 'a fraction below 1'],
    [Number.NaN, 'NaN'],
    [Number.POSITIVE_INFINITY, 'Infinity'],
    [Number.MAX_SAFE_INTEGER + 1, 'a number past the safe integer range'],
    [1n, 'a BigInt number'],
    ['1', 'a number as text']
  ])('rejects %s: %s', (value, _label) => {
    expect(() => format('invoice', 2026, value)).toThrow(RangeError)
    expect(() => format('invoice', 2026, value)).toThrow(NUMBER_MESSAGE)
  })

  it.each([
    ['order', 'a kind nobody issues'],
    ['Facture', 'a French label'],
    ['INVOICE', 'the right kind in upper case'],
    ['', 'an empty kind'],
    [null, 'null'],
    [undefined, 'undefined'],
    [42, 'a number'],
    [{ kind: 'invoice' }, 'an object']
  ])('rejects %s: %s', (kind, _label) => {
    expect(() => format(kind, 2026, 1)).toThrow(RangeError)
    expect(() => format(kind, 2026, 1)).toThrow(KIND_MESSAGE)
  })

  it('names only the numbered series in the rejection message', () => {
    try {
      format('order', 2026, 1)
      expect.unreachable('an unknown kind must be rejected')
    } catch (error) {
      const message = (error as Error).message
      expect(message).toContain('invoice')
      expect(message).toContain('credit_note')
      expect(message).toContain('delivery_note')
      expect(message).toContain('quote')
      expect(message).not.toContain('order')
    }
  })
})
