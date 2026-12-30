import { describe, expect, it } from 'vitest'
import { clientInputSchema, companyInputSchema } from '../src/shared/schemas'
import { CLIENT_TAX_ID, parseTaxId } from '../src/shared/tax-id'

const caseOne = parseTaxId('430900X A/M/000')

describe('parseTaxId', () => {
  // The five valid examples supplied by the human, from a public article. They are
  // written with 6 digits, so every record below carries the padded 7-digit form.
  it.each([
    [
      '430900X A/M/000',
      {
        digits: '0430900',
        keyLetter: 'X',
        vatCode: 'A',
        categoryCode: 'M',
        establishment: '000',
        normalized: '0430900X/A/M/000',
        compact: '0430900XAM000',
        short: '0430900X',
        vatRegistered: true,
        isHeadOffice: true,
      },
    ],
    [
      '450800Q P/C/000',
      {
        digits: '0450800',
        keyLetter: 'Q',
        vatCode: 'P',
        categoryCode: 'C',
        establishment: '000',
        normalized: '0450800Q/P/C/000',
        compact: '0450800QPC000',
        short: '0450800Q',
        vatRegistered: true,
        isHeadOffice: true,
      },
    ],
    [
      '730800N B/C/000',
      {
        digits: '0730800',
        keyLetter: 'N',
        vatCode: 'B',
        categoryCode: 'C',
        establishment: '000',
        normalized: '0730800N/B/C/000',
        compact: '0730800NBC000',
        short: '0730800N',
        vatRegistered: true,
        isHeadOffice: true,
      },
    ],
    [
      '540800L D/M/000',
      {
        digits: '0540800',
        keyLetter: 'L',
        vatCode: 'D',
        categoryCode: 'M',
        establishment: '000',
        normalized: '0540800L/D/M/000',
        compact: '0540800LDM000',
        short: '0540800L',
        vatRegistered: true,
        isHeadOffice: true,
      },
    ],
    [
      '450700L N/C/000',
      {
        digits: '0450700',
        keyLetter: 'L',
        vatCode: 'N',
        categoryCode: 'C',
        establishment: '000',
        normalized: '0450700L/N/C/000',
        compact: '0450700LNC000',
        short: '0450700L',
        vatRegistered: false,
        isHeadOffice: true,
      },
    ],
  ])('parses "%s" as the full record', (input, expected) => {
    expect(parseTaxId(input)).toEqual({ ok: true, ...expected })
  })

  it.each([
    ['430900X/A/M/000', '0430900X/A/M/000'],
    ['430900XAM000', '0430900X/A/M/000'],
    ['430900x a/m/000', '0430900X/A/M/000'],
    ['  430900X   A / M   000  ', '0430900X/A/M/000'],
    ['430900X / A/M / 000', '0430900X/A/M/000'],
    ['450800q p/c/000', '0450800Q/P/C/000'],
    ['450700LNC000', '0450700L/N/C/000'],
    ['1234567X/A/M/000', '1234567X/A/M/000'],
    ['1234567X A/M/001', '1234567X/A/M/001'],
    ['0430900X/A/M/000', '0430900X/A/M/000'],
  ])('normalizes "%s" to "%s"', (input, expected) => {
    const result = parseTaxId(input)
    if (!result.ok) throw new Error(`"${input}" should parse, got: ${result.error}`)
    expect(result.normalized).toBe(expected)
  })

  it('pads a 6-digit matricule to 7 digits', () => {
    const result = parseTaxId('430900X/A/M/000')
    if (!result.ok) throw new Error('a 6-digit matricule should parse')
    expect(result.digits).toBe('0430900')
    expect(result.normalized).toBe('0430900X/A/M/000')
  })

  it('does not pad a 7-digit matricule', () => {
    const result = parseTaxId('1234567X/A/M/000')
    if (!result.ok) throw new Error('a 7-digit matricule should parse')
    expect(result.digits).toBe('1234567')
    expect(result.normalized).toBe('1234567X/A/M/000')
  })

  it.each([
    ['A', true],
    ['B', true],
    ['D', true],
    ['P', true],
    ['N', false],
  ])('VAT code %s has vatRegistered %s', (vatCode, expected) => {
    const result = parseTaxId(`430900X/${vatCode}/M/000`)
    if (!result.ok) throw new Error(`VAT code ${vatCode} should parse`)
    expect(result.vatCode).toBe(vatCode)
    expect(result.vatRegistered).toBe(expected)
  })

  it.each(['M', 'C', 'P', 'N', 'E'])(
    'accepts category code %s',
    (categoryCode) => {
      const result = parseTaxId(`430900X/A/${categoryCode}/001`)
      if (!result.ok) throw new Error(`category code ${categoryCode} should parse`)
      expect(result.categoryCode).toBe(categoryCode)
    },
  )

  it.each([
    ['430900X/A/M/000', '0430900XAM000', '0430900X'],
    ['1234567X/A/E/021', '1234567XAE021', '1234567X'],
    ['450700l n c 789', '0450700LNC789', '0450700L'],
  ])('gives compact "%s" and short "%s" for "%s"', (input, compact, short) => {
    const result = parseTaxId(input)
    if (!result.ok) throw new Error(`"${input}" should parse, got: ${result.error}`)
    expect(result.compact).toBe(compact)
    expect(result.compact.length).toBe(13)
    expect(result.short).toBe(short)
    expect(result.short.length).toBe(8)
    expect(result.normalized).toBe(result.short + `/${result.vatCode}/${result.categoryCode}/${result.establishment}`)
  })

  it.each([
    ['000', true],
    ['001', false],
    ['021', false],
    ['999', false],
  ])('establishment %s has isHeadOffice %s', (establishment, expected) => {
    const result = parseTaxId(`430900X/A/M/${establishment}`)
    if (!result.ok) throw new Error(`establishment ${establishment} should parse`)
    expect(result.establishment).toBe(establishment)
    expect(result.isHeadOffice).toBe(expected)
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
    ['430900X', 'VAT code letter must be one of A, B, D, P, N, found nothing'],
    ['430900X/A', 'category code letter must be one of M, C, P, N, E, found nothing'],
    ['430900X1/A/M/000', 'VAT code letter must be one of A, B, D, P, N, found "1"'],
    ['430900X/Z/M/000', 'VAT code letter must be one of A, B, D, P, N, found "Z"'],
    ['430900X/E/M/000', 'VAT code letter must be one of A, B, D, P, N, found "E"'],
    ['430900X/A/Z/000', 'category code letter must be one of M, C, P, N, E, found "Z"'],
    ['430900X/A/X/000', 'category code letter must be one of M, C, P, N, E, found "X"'],
    ['430900X/A/M/00', 'establishment number must be exactly 3 digits, found "00"'],
    ['430900X/A/M/0000', 'establishment number must be exactly 3 digits, found "0000"'],
    ['430900X/A/M/00A', 'establishment number must be exactly 3 digits, found "00A"'],
    ['430900X/A/M/', 'establishment number must be exactly 3 digits, found nothing'],
    ['43-0900X/A/M/000', 'only digits, letters, spaces and slashes are allowed'],
    ['430900X/A/M/000.', 'only digits, letters, spaces and slashes are allowed'],
    ['430900X/A/M/000 extra', 'establishment number must be exactly 3 digits, found "000EXTRA"'],
  ])('rejects "%s": %s', (input, message) => {
    const result = parseTaxId(input)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain(message)
  })
})

describe('parseTaxId for a client (any code letter)', () => {
  it.each([
    ['1234567X/Z/Q/000', '1234567X/Z/Q/000', 'Z', 'Q'],
    ['430900x e x 001', '0430900X/E/X/001', 'E', 'X'],
    ['430900XIO000', '0430900X/I/O/000', 'I', 'O'],
  ])('accepts "%s" as %s', (input, normalized, vatCode, categoryCode) => {
    const result = parseTaxId(input, CLIENT_TAX_ID)
    if (!result.ok) throw new Error(`"${input}" should parse, got: ${result.error}`)
    expect(result.normalized).toBe(normalized)
    expect(result.vatCode).toBe(vatCode)
    expect(result.categoryCode).toBe(categoryCode)
  })

  it('states no VAT status for an unknown VAT code letter', () => {
    const result = parseTaxId('1234567X/Z/M/000', CLIENT_TAX_ID)
    expect(result.ok && result.vatRegistered).toBeNull()
  })

  it.each([
    ['A', true],
    ['N', false],
  ])('still reads VAT code %s as vatRegistered %s', (vatCode, expected) => {
    const result = parseTaxId(`1234567X/${vatCode}/Q/000`, CLIENT_TAX_ID)
    expect(result.ok && result.vatRegistered).toBe(expected)
  })

  it.each([
    ['43090X/Z/Q/000', 'must start with 6 or 7 digits'],
    ['1234567/Z/Q/000', 'category code letter must be a letter A-Z, found "0"'],
    ['1234567X/1/Q/000', 'VAT code letter must be a letter A-Z, found "1"'],
    ['1234567X/Z/2/000', 'category code letter must be a letter A-Z, found "2"'],
    ['1234567X/Z', 'category code letter must be a letter A-Z, found nothing'],
    ['1234567X/Z/Q/00', 'establishment number must be exactly 3 digits'],
    ['1234567X-Z/Q/000', 'only digits, letters, spaces and slashes are allowed'],
  ])('keeps the shape: rejects "%s"', (input, message) => {
    const result = parseTaxId(input, CLIENT_TAX_ID)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain(message)
  })
})

describe('matricule letters: client versus company', () => {
  const base = { name: 'Société Zeta', address: 'Sfax' }

  it('saves a client matricule with any code letters, normalized', () => {
    const client = clientInputSchema.parse({ ...base, type: 'company', taxId: '1234567x z q 000' })
    expect(client.taxId).toBe('1234567X/Z/Q/000')
    // No status stated by the letter: subject to VAT unless the user says otherwise.
    expect(client.vatRegistered).toBe(true)
    expect(clientInputSchema.parse({ ...base, type: 'company', taxId: '1234567X/Z/Q/000', vatRegistered: false }).vatRegistered).toBe(false)
  })

  it('still proposes the VAT status of a known code letter for a client', () => {
    expect(clientInputSchema.parse({ ...base, type: 'company', taxId: '1234567X/N/Q/000' }).vatRegistered).toBe(false)
  })

  it('refuses a client matricule with the wrong shape', () => {
    const result = clientInputSchema.safeParse({ ...base, type: 'company', taxId: '1234567X/Z/Q' })
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['taxId']])
  })

  it('keeps the company matricule to the known code letters', () => {
    const result = companyInputSchema.safeParse({ legalName: 'Atelier', address: 'Tunis', vatRegime: 'real', taxId: '1234567X/Z/Q/000' })
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['taxId']])
  })
})
