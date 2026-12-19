import { describe, expect, it } from 'vitest'
import { parseTaxId } from '../src/shared/tax-id'

const caseOne = parseTaxId('430900X A/M/000')

describe('parseTaxId', () => {
  // The five valid examples supplied by the human, from a public article.
  it.each([
    [
      '430900X A/M/000',
      {
        digits: '430900',
        keyLetter: 'X',
        category: 'A',
        formLetter: 'M',
        establishment: '000',
        normalized: '430900X/A/M/000',
        vatRegistered: true,
      },
    ],
    [
      '450800Q P/C/000',
      {
        digits: '450800',
        keyLetter: 'Q',
        category: 'P',
        formLetter: 'C',
        establishment: '000',
        normalized: '450800Q/P/C/000',
        vatRegistered: true,
      },
    ],
    [
      '730800N B/C/000',
      {
        digits: '730800',
        keyLetter: 'N',
        category: 'B',
        formLetter: 'C',
        establishment: '000',
        normalized: '730800N/B/C/000',
        vatRegistered: true,
      },
    ],
    [
      '540800L D/M/000',
      {
        digits: '540800',
        keyLetter: 'L',
        category: 'D',
        formLetter: 'M',
        establishment: '000',
        normalized: '540800L/D/M/000',
        vatRegistered: true,
      },
    ],
    [
      '450700L N/C/000',
      {
        digits: '450700',
        keyLetter: 'L',
        category: 'N',
        formLetter: 'C',
        establishment: '000',
        normalized: '450700L/N/C/000',
        vatRegistered: false,
      },
    ],
  ])('parses "%s" as the full record', (input, expected) => {
    expect(parseTaxId(input)).toEqual({ ok: true, ...expected })
  })

  it('reads the 6-digit examples as 6 digits', () => {
    if (!caseOne.ok) throw new Error('430900X A/M/000 should parse')
    expect(caseOne.digits).toBe('430900')
  })

  it.each([
    ['430900X/A/M/000', '430900X/A/M/000'],
    ['430900XAM000', '430900X/A/M/000'],
    ['430900x a/m/000', '430900X/A/M/000'],
    ['  430900X   A / M   000  ', '430900X/A/M/000'],
    ['430900X / A/M / 000', '430900X/A/M/000'],
    ['450800q p/c/000', '450800Q/P/C/000'],
    ['450700LNC000', '450700L/N/C/000'],
    ['1234567X/A/M/000', '1234567X/A/M/000'],
    ['1234567X A/M/001', '1234567X/A/M/001'],
  ])('normalizes "%s" to "%s"', (input, expected) => {
    const result = parseTaxId(input)
    if (!result.ok) throw new Error(`"${input}" should parse, got: ${result.error}`)
    expect(result.normalized).toBe(expected)
  })

  it.each([
    ['A', true],
    ['B', true],
    ['D', true],
    ['P', true],
    ['N', false],
  ])('category %s has vatRegistered %s', (category, expected) => {
    const result = parseTaxId(`430900X/${category}/M/000`)
    if (!result.ok) throw new Error(`category ${category} should parse`)
    expect(result.category).toBe(category)
    expect(result.vatRegistered).toBe(expected)
  })

  it('normalizes a 7-digit matricule to the same shape', () => {
    const result = parseTaxId('1234567X/A/M/000')
    if (!result.ok) throw new Error('7 digits should parse')
    expect(result.digits).toBe('1234567')
    expect(result.normalized).toBe('1234567X/A/M/000')
  })

  it('is idempotent: parsing a normalized id gives the same record', () => {
    const again = parseTaxId(caseOne.ok ? caseOne.normalized : '')
    expect(again).toEqual(caseOne)
  })

  it.each([
    ['', 'matricule fiscal is empty'],
    ['   ', 'matricule fiscal is empty'],
    ['43090X/A/M/000', 'must start with 6 or 7 digits, found "43090"'],
    ['12345678X/A/M/000', 'must start with 6 or 7 digits, found "12345678"'],
    ['430A900X/A/M/000', 'must start with 6 or 7 digits, found "430"'],
    ['ABCDEFG/A/M/000', 'must start with 6 or 7 digits, found none'],
    ['430900', 'must be followed by a single key letter A-Z'],
    ['430900XA', 'must be followed by a single legal-form letter A-Z'],
    ['430900X/Z/M/000', 'category letter must be one of A, B, D, P, N, found "Z"'],
    ['430900X/E/M/000', 'category letter must be one of A, B, D, P, N, found "E"'],
    ['430900X/A/M/00', 'establishment number must be exactly 3 digits, found "00"'],
    ['430900X/A/M/0000', 'establishment number must be exactly 3 digits, found "0000"'],
    ['430900X/A/M/00A', 'establishment number must be exactly 3 digits, found "00A"'],
    ['430900X/A/M/', 'establishment number must be exactly 3 digits, found nothing'],
    ['430900X1/A/M/000', 'category letter must be one of A, B, D, P, N, found "1"'],
    ['43-0900X/A/M/000', 'only digits, letters, spaces and slashes are allowed'],
    ['430900X/A/M/000.', 'only digits, letters, spaces and slashes are allowed'],
    ['430900X/A/M/000 extra', 'establishment number must be exactly 3 digits, found "000EXTRA"'],
  ])('rejects "%s": %s', (input, message) => {
    const result = parseTaxId(input)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain(message)
  })
})
