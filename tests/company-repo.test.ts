import type Database from 'better-sqlite3'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import { openDatabase } from '../src/main/db'
import { getCompany, saveCompany } from '../src/main/repositories/company'
import type { Company } from '../src/shared/schemas'

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url))

// Valid input in the loose written form; saveCompany stores the normalized one.
const INPUT = {
  legalName: 'Atelier Millim SARL',
  taxId: '430900X A/M/000',
  address: '10 rue de l’Atelier, Tunis',
  phone: '+216 71 123 456',
  email: 'contact@millim.tn',
  rib: '04000000000000000000',
  logoPath: '/home/user/logo.png',
  vatRegime: 'real'
} as const

/** VAT code N: not subject to VAT. Same shape, different regime meaning. */
const NON_VAT_INPUT = { ...INPUT, taxId: '430900X N/M/000' } as const

let db: Database.Database

beforeEach(() => {
  db = openDatabase(':memory:', MIGRATIONS_DIR)
})

afterEach(() => {
  db.close()
})

function companyCount(): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM company').get() as { n: number }
  return row.n
}

describe('getCompany', () => {
  it('returns null on a database where nothing was entered', () => {
    expect(companyCount()).toBe(0)
    expect(getCompany(db)).toBeNull()
  })
})

describe('saveCompany', () => {
  it('round-trips the values that were saved', () => {
    const saved = saveCompany(db, INPUT)
    const stored = getCompany(db)

    expect(stored).not.toBeNull()
    expect(stored).toEqual(saved)
    expect(stored).toEqual({
      id: 1,
      legalName: 'Atelier Millim SARL',
      taxId: '0430900X/A/M/000',
      address: '10 rue de l’Atelier, Tunis',
      phone: '+216 71 123 456',
      email: 'contact@millim.tn',
      rib: '04000000000000000000',
      logoPath: '/home/user/logo.png',
      vatRegime: 'real',
      currency: 'TND'
    } satisfies Company)
  })

  it('keeps exactly one row and the latest values when saved twice', () => {
    saveCompany(db, INPUT)
    const second = saveCompany(db, { ...INPUT, legalName: 'Atelier Millim SP', address: '5 avenue Habib Bourguiba, Sousse' })

    expect(companyCount()).toBe(1)
    expect(getCompany(db)).toEqual(second)
    expect(getCompany(db)?.legalName).toBe('Atelier Millim SP')
    expect(getCompany(db)?.address).toBe('5 avenue Habib Bourguiba, Sousse')
  })

  it('stores the tax ID in the normalized form', () => {
    expect(saveCompany(db, INPUT).taxId).toBe('0430900X/A/M/000')
    expect(getCompany(db)?.taxId).toBe('0430900X/A/M/000')
  })

  it('accepts a lowercase tax ID without separators and normalizes it', () => {
    const saved = saveCompany(db, { ...INPUT, taxId: ' 430900xam000 ' })

    expect(saved.taxId).toBe('0430900X/A/M/000')
    expect(getCompany(db)?.taxId).toBe('0430900X/A/M/000')
  })

  it('trims the text fields before storing them', () => {
    const saved = saveCompany(db, {
      ...INPUT,
      legalName: '  Atelier Millim SARL  ',
      address: '  10 rue de l’Atelier, Tunis  ',
      phone: '  +216 71 123 456  '
    })

    expect(saved.legalName).toBe('Atelier Millim SARL')
    expect(saved.address).toBe('10 rue de l’Atelier, Tunis')
    expect(saved.phone).toBe('+216 71 123 456')
  })

  it('rejects the real VAT regime when the tax ID has VAT code N', () => {
    expect(() => saveCompany(db, NON_VAT_INPUT)).toThrow(ZodError)
    expect(companyCount()).toBe(0)
  })

  it('reports the VAT code N problem on the taxId field', () => {
    try {
      saveCompany(db, NON_VAT_INPUT)
      expect.unreachable('a real regime with a non VAT-registered matricule must be rejected')
    } catch (error) {
      expect(error).toBeInstanceOf(ZodError)
      const issues = (error as ZodError).issues.filter((issue) => issue.path.join('.') === 'taxId')
      expect(issues).toHaveLength(1)
      expect(issues[0]?.message).toContain('not subject to VAT')
      expect(issues[0]?.message).toContain('real VAT regime')
    }
  })

  it('accepts the flat-rate regime with a VAT code N tax ID', () => {
    const saved = saveCompany(db, { ...NON_VAT_INPUT, vatRegime: 'flat_rate' })

    expect(saved.vatRegime).toBe('flat_rate')
    expect(saved.taxId).toBe('0430900X/N/M/000')
    expect(getCompany(db)?.taxId).toBe('0430900X/N/M/000')
  })

  it.each([
    ['legal name', { legalName: '' }, 'legalName'],
    ['legal name', { legalName: '   ' }, 'legalName'],
    ['address', { address: '' }, 'address'],
    ['address', { address: '   ' }, 'address']
  ] as const)('rejects an empty %s', (_label, patch, field) => {
    expect(() => saveCompany(db, { ...INPUT, ...patch })).toThrow(ZodError)
    expect(companyCount()).toBe(0)
    try {
      saveCompany(db, { ...INPUT, ...patch })
      expect.unreachable('an empty required field must be rejected')
    } catch (error) {
      expect((error as ZodError).issues.some((issue) => issue.path.join('.') === field)).toBe(true)
    }
  })

  it('rejects an invalid tax ID', () => {
    expect(() => saveCompany(db, { ...INPUT, taxId: '430900X/A/M/00' })).toThrow(ZodError)
    expect(() => saveCompany(db, { ...INPUT, taxId: '' })).toThrow(ZodError)
    expect(() => saveCompany(db, { ...INPUT, taxId: '430900X/A/Z/000' })).toThrow(ZodError)
    expect(companyCount()).toBe(0)
  })

  it('rejects an invalid email', () => {
    expect(() => saveCompany(db, { ...INPUT, email: 'not-an-email' })).toThrow(ZodError)
    expect(companyCount()).toBe(0)
  })

  it('stores blank and absent optional fields as null', () => {
    const saved = saveCompany(db, {
      legalName: 'Atelier Millim SARL',
      taxId: '430900X A/M/000',
      address: '10 rue de l’Atelier, Tunis',
      phone: '   ',
      email: '',
      rib: '  ',
      vatRegime: 'real'
    })

    expect(saved.phone).toBeNull()
    expect(saved.email).toBeNull()
    expect(saved.rib).toBeNull()
    expect(saved.logoPath).toBeNull()
    expect(getCompany(db)).toEqual({ ...saved, id: 1, currency: 'TND' })
  })

  it('leaves the stored company unchanged when a later save is invalid', () => {
    const first = saveCompany(db, INPUT)

    expect(() => saveCompany(db, { ...INPUT, email: 'broken' })).toThrow(ZodError)
    expect(() => saveCompany(db, { ...INPUT, vatRegime: 'real', taxId: '430900X N/M/000' })).toThrow(ZodError)
    expect(() => saveCompany(db, { ...INPUT, legalName: ' ' })).toThrow(ZodError)
    expect(() => saveCompany(db, 'not an object')).toThrow(ZodError)

    expect(companyCount()).toBe(1)
    expect(getCompany(db)).toEqual(first)
  })

  it('rejects a vatRegime outside real and flat_rate', () => {
    expect(() => saveCompany(db, { ...INPUT, vatRegime: 'none' })).toThrow(ZodError)
    expect(companyCount()).toBe(0)
  })
})
