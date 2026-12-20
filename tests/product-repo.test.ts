import type Database from 'better-sqlite3'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import { openDatabase } from '../src/main/db'
import { createClient } from '../src/main/repositories/client'
import {
  createProduct,
  deleteProduct,
  getProduct,
  listProducts,
  updateProduct
} from '../src/main/repositories/product'
import { getVatRates } from '../src/shared/tax-rules'
import type { Product } from '../src/shared/schemas'

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url))

// A catalog entry as a form would submit it: a price of 45.000 TND is 45000 millimes.
const INPUT = {
  label: 'Frein à disque 220 mm',
  unit: 'pièce',
  unitPriceMillimes: 45000,
  vatRateBp: 1900
} as const

/** Labels holding the LIKE wildcards, so escaping has something to match. */
const WILDCARD_LABELS = ['Atelier 100% Diesel', 'Tractor_Parts SARL', 'Route \\ Basse'] as const

/** A client, because `invoice.client_id` is a `NOT NULL` foreign key. */
const CLIENT_INPUT = {
  type: 'company',
  name: 'Atelier Ferraille SARL',
  address: '12 avenue Hedi Chaker, Tunis',
  taxId: '430900X A/M/000'
} as const

let db: Database.Database

beforeEach(() => {
  db = openDatabase(':memory:', MIGRATIONS_DIR)
})

afterEach(() => {
  db.close()
})

function productCount(): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM product').get() as { n: number }).n
}

/**
 * A draft invoice with one line whose price was copied from a product: `invoice_line`
 * has no `product_id` (`migrations/001_init.sql` 75-85), and the invoice repository is
 * task 2.2d, so the rows are inserted straight into the table. A client is created first
 * because `invoice.client_id` is a foreign key.
 */
function insertInvoiceWithCopiedLine(): { invoiceId: number; lineId: number } {
  const clientId = createClient(db, CLIENT_INPUT).id
  const invoice = db
    .prepare(
      `INSERT INTO invoice (
         kind, status, year, number, operation_date, client_id,
         company_snapshot, client_snapshot, total_ht, total_vat, total_ttc, created_at
       )
       VALUES ('invoice', 'draft', NULL, NULL, '2026-12-20', @clientId, '{}', '{}', 0, 0, 0, @createdAt)`
    )
    .run({ clientId, createdAt: new Date().toISOString() })
  const line = db
    .prepare(
      `INSERT INTO invoice_line (
         invoice_id, position, description, quantity_thousandths, unit_price,
         discount_bp, vat_rate_bp, line_total_ht
       )
       VALUES (@invoiceId, 1, @description, 1000, @unitPrice, 0, 1900, @unitPrice)`
    )
    .run({
      invoiceId: Number(invoice.lastInsertRowid),
      description: 'Frein à disque 220 mm',
      unitPrice: INPUT.unitPriceMillimes
    })
  return {
    invoiceId: Number(invoice.lastInsertRowid),
    lineId: Number(line.lastInsertRowid)
  }
}

/** The product a test expects to exist: `null` here is a failure, not a value. */
function storedProduct(id: number): Product {
  const product = getProduct(db, id)
  if (product === null) throw new Error(`the test expected a product with id ${id}`)
  return product
}

/** The first issue message on `field`, or `null` when the field has no issue. */
function issueMessage(error: ZodError, field: string): string | null {
  const issue = error.issues.find((candidate) => candidate.path.join('.') === field)
  return issue === undefined ? null : issue.message
}

describe('createProduct', () => {
  it('round-trips the values that were created', () => {
    const created = createProduct(db, INPUT)

    expect(created).toEqual({
      id: created.id,
      label: 'Frein à disque 220 mm',
      unit: 'pièce',
      unitPriceMillimes: 45000,
      vatRateBp: 1900
    })
    expect(Number.isInteger(created.id)).toBe(true)
    expect(created.id).toBeGreaterThan(0)
    expect(getProduct(db, created.id)).toEqual(created)
  })

  it('assigns an id of its own to every product', () => {
    const first = createProduct(db, INPUT)
    const second = createProduct(db, { ...INPUT, label: 'Filtre à air' })

    expect(second.id).not.toBe(first.id)
    expect(productCount()).toBe(2)
  })

  it('accepts a price of 0', () => {
    const created = createProduct(db, { ...INPUT, unitPriceMillimes: 0 })

    expect(created.unitPriceMillimes).toBe(0)
    expect(storedProduct(created.id).unitPriceMillimes).toBe(0)
  })

  it.each([1900, 1300, 700])('accepts the VAT rate %i of src/shared/tax-rules.ts', (vatRateBp) => {
    const created = createProduct(db, { ...INPUT, vatRateBp })
    expect(created.vatRateBp).toBe(vatRateBp)
  })

  it('stores an absent or blank unit as null', () => {
    const absent = createProduct(db, {
      label: 'Câble de commande',
      unitPriceMillimes: 12500,
      vatRateBp: 1900
    })
    const blank = createProduct(db, { ...INPUT, unit: '   ' })

    expect(absent.unit).toBeNull()
    expect(blank.unit).toBeNull()
    expect(storedProduct(absent.id).unit).toBeNull()
    expect(storedProduct(blank.id).unit).toBeNull()
  })

  it('trims the label and the unit before storing them', () => {
    const created = createProduct(db, {
      ...INPUT,
      label: '  Frein à disque 220 mm  ',
      unit: '\n pièce \t'
    })

    expect(created.label).toBe('Frein à disque 220 mm')
    expect(created.unit).toBe('pièce')
  })

  it('keeps the unit as free text', () => {
    for (const unit of ['pièce', 'heure', 'jour', 'litre']) {
      const created = createProduct(db, { ...INPUT, unit })
      expect(storedProduct(created.id).unit).toBe(unit)
    }
  })

  it.each([
    ['an empty label', { label: '' }],
    ['a blank label', { label: '   ' }]
  ] as const)('rejects %s', (_label, patch) => {
    expect(() => createProduct(db, { ...INPUT, ...patch })).toThrow(ZodError)
    expect(productCount()).toBe(0)
    try {
      createProduct(db, { ...INPUT, ...patch })
      expect.unreachable('an empty label must be rejected')
    } catch (error) {
      expect(issueMessage(error as ZodError, 'label')).toBe('product label is required')
    }
  })

  it('rejects a negative price', () => {
    expect(() => createProduct(db, { ...INPUT, unitPriceMillimes: -1 })).toThrow(ZodError)
    expect(() => createProduct(db, { ...INPUT, unitPriceMillimes: -45000 })).toThrow(ZodError)
    expect(productCount()).toBe(0)
    try {
      createProduct(db, { ...INPUT, unitPriceMillimes: -1 })
      expect.unreachable('a negative price must be rejected')
    } catch (error) {
      expect(issueMessage(error as ZodError, 'unitPriceMillimes')).toBe(
        'unit price cannot be negative'
      )
    }
  })

  it('rejects a price that is not a whole number of millimes', () => {
    for (const unitPriceMillimes of [12.5, 45000.5, 0.001]) {
      expect(() => createProduct(db, { ...INPUT, unitPriceMillimes })).toThrow(ZodError)
    }
    expect(productCount()).toBe(0)
  })

  it('rejects a price above Number.MAX_SAFE_INTEGER', () => {
    for (const unitPriceMillimes of [
      Number.MAX_SAFE_INTEGER + 1,
      Number.MAX_SAFE_INTEGER + 2,
      1e18,
      Number.POSITIVE_INFINITY
    ]) {
      expect(() => createProduct(db, { ...INPUT, unitPriceMillimes })).toThrow(ZodError)
    }
    expect(productCount()).toBe(0)
    try {
      createProduct(db, { ...INPUT, unitPriceMillimes: Number.MAX_SAFE_INTEGER + 1 })
      expect.unreachable('an unsafe price must be rejected')
    } catch (error) {
      expect(issueMessage(error as ZodError, 'unitPriceMillimes')).toContain(
        String(Number.MAX_SAFE_INTEGER)
      )
    }
  })

  it('accepts Number.MAX_SAFE_INTEGER, the largest exact integer', () => {
    const created = createProduct(db, { ...INPUT, unitPriceMillimes: Number.MAX_SAFE_INTEGER })
    expect(created.unitPriceMillimes).toBe(Number.MAX_SAFE_INTEGER)
  })

  it('rejects a VAT rate that tax-rules.ts does not declare', () => {
    for (const vatRateBp of [2000, 19, 19.5, 0, -1900, 700.5]) {
      expect(() => createProduct(db, { ...INPUT, vatRateBp })).toThrow(ZodError)
    }
    expect(productCount()).toBe(0)
  })

  it('lists only the real VAT rates in its error message', () => {
    try {
      createProduct(db, { ...INPUT, vatRateBp: 2000 })
      expect.unreachable('a 20 % VAT rate must be rejected')
    } catch (error) {
      const message = issueMessage(error as ZodError, 'vatRateBp')
      if (message === null) expect.unreachable('the rejection must name vatRateBp')
      expect(message).toContain(getVatRates().join(', '))
      // 2000 is not a Tunisian VAT rate, so the message must not offer it.
      expect(message).not.toContain('2000')
    }
  })

  it('rejects text where a number is expected', () => {
    expect(() => createProduct(db, { ...INPUT, unitPriceMillimes: '45000' })).toThrow(ZodError)
    expect(() => createProduct(db, { ...INPUT, vatRateBp: '1900' })).toThrow(ZodError)
    expect(productCount()).toBe(0)
  })

  it.each([
    ['unitPriceMillimes', { vatRateBp: 1900 }],
    ['vatRateBp', { unitPriceMillimes: 45000 }]
  ] as const)('rejects a payload without %s', (field, patch) => {
    const partial = { label: INPUT.label, ...patch }
    expect(() => createProduct(db, partial)).toThrow(ZodError)
    try {
      createProduct(db, partial)
      expect.unreachable(`a payload without ${field} must be rejected`)
    } catch (error) {
      expect(issueMessage(error as ZodError, field)).not.toBeNull()
    }
    expect(productCount()).toBe(0)
  })

  it('leaves the table unchanged after an invalid create', () => {
    const kept = createProduct(db, INPUT)

    const invalid = [
      { ...INPUT, label: '' },
      { ...INPUT, unitPriceMillimes: -1 },
      { ...INPUT, unitPriceMillimes: 12.5 },
      { ...INPUT, unitPriceMillimes: Number.MAX_SAFE_INTEGER + 1 },
      { ...INPUT, vatRateBp: 2000 },
      { label: 'Un produit' }
    ]
    for (const payload of invalid) {
      expect(() => createProduct(db, payload)).toThrow(ZodError)
    }

    expect(productCount()).toBe(1)
    expect(storedProduct(kept.id)).toEqual(kept)
  })
})

describe('getProduct', () => {
  it('returns null for an id that does not exist', () => {
    createProduct(db, INPUT)

    expect(getProduct(db, 2)).toBeNull()
    expect(getProduct(db, 0)).toBeNull()
    expect(getProduct(db, -1)).toBeNull()
  })
})

describe('updateProduct', () => {
  it('replaces the stored values', () => {
    const created = createProduct(db, INPUT)

    const updated = updateProduct(db, created.id, {
      label: 'Frein à disque 240 mm',
      unit: 'pièce',
      unitPriceMillimes: 52500,
      vatRateBp: 1300
    })

    expect(updated).toEqual({
      id: created.id,
      label: 'Frein à disque 240 mm',
      unit: 'pièce',
      unitPriceMillimes: 52500,
      vatRateBp: 1300
    })
    expect(productCount()).toBe(1)
    expect(storedProduct(created.id)).toEqual(updated)
  })

  it('sets the unit to null when the payload has none', () => {
    const created = createProduct(db, INPUT)

    const updated = updateProduct(db, created.id, {
      label: 'Câble de commande',
      unitPriceMillimes: 12500,
      vatRateBp: 700
    })

    expect(updated.unit).toBeNull()
    expect(storedProduct(created.id).unit).toBeNull()
  })

  it('throws when the id does not exist', () => {
    createProduct(db, INPUT)

    for (const missing of [42, 0, -1]) {
      expect(() => updateProduct(db, missing, INPUT)).toThrow(`no product with id ${missing}`)
    }
    expect(productCount()).toBe(1)
  })

  it('throws on invalid input and leaves the row unchanged', () => {
    const created = createProduct(db, INPUT)

    for (const patch of [
      { label: '' },
      { unitPriceMillimes: -5 },
      { unitPriceMillimes: 12.5 },
      { vatRateBp: 2000 }
    ]) {
      expect(() => updateProduct(db, created.id, { ...INPUT, ...patch })).toThrow(ZodError)
    }

    expect(storedProduct(created.id)).toEqual(created)
  })

  it('rejects a payload that is not an object', () => {
    const created = createProduct(db, INPUT)

    for (const payload of [null, undefined, 'Frein', 42]) {
      expect(() => updateProduct(db, created.id, payload)).toThrow(ZodError)
    }
  })
})

describe('listProducts', () => {
  it('returns an empty array when there is no product', () => {
    expect(listProducts(db)).toEqual([])
    expect(listProducts(db, { search: 'rien' })).toEqual([])
  })

  it('orders by label case-insensitively, then by id', () => {
    const inserted = [
      'zeste de citron',
      'Ameuble d atelier',
      'Frein à disque 220 mm',
      'armoire'
    ].map((label) => createProduct(db, { ...INPUT, label }))

    expect(listProducts(db).map((product) => product.label)).toEqual([
      'Ameuble d atelier',
      'armoire',
      'Frein à disque 220 mm',
      'zeste de citron'
    ])

    // Two identical labels keep the order they were inserted in.
    const first = createProduct(db, { ...INPUT, label: 'Roulement 6204' })
    const second = createProduct(db, { ...INPUT, label: 'Roulement 6204', unitPriceMillimes: 9000 })
    const labels = listProducts(db)
      .map((product) => product.label)
      .filter((label) => label === 'Roulement 6204')
    expect(labels.length).toBe(2)
    expect(listProducts(db).findIndex((product) => product.id === first.id)).toBeLessThan(
      listProducts(db).findIndex((product) => product.id === second.id)
    )
    expect(inserted.length).toBe(4)
  })

  it('lists everything for an absent or blank search', () => {
    createProduct(db, INPUT)
    createProduct(db, { ...INPUT, label: 'Filtre à air' })

    expect(listProducts(db)).toHaveLength(2)
    expect(listProducts(db, {})).toHaveLength(2)
    expect(listProducts(db, { search: '   ' })).toHaveLength(2)
    expect(listProducts(db, { search: undefined })).toHaveLength(2)
  })

  it('searches a part of the label, case-insensitively', () => {
    const disk = createProduct(db, INPUT)
    createProduct(db, { ...INPUT, label: 'Filtre à air' })

    expect(listProducts(db, { search: 'frein' }).map((product) => product.id)).toEqual([disk.id])
    expect(listProducts(db, { search: 'FREIN' })).toHaveLength(1)
    expect(listProducts(db, { search: 'à dis' })).toHaveLength(1)
    expect(listProducts(db, { search: '  disque  ' })).toHaveLength(1)
    expect(listProducts(db, { search: 'inexist' })).toEqual([])
  })

  it('does not match everything when the search is only % or _', () => {
    createProduct(db, { ...INPUT, label: 'Frein à disque 220 mm' })
    createProduct(db, { ...INPUT, label: 'Filtre à air' })
    createProduct(db, { ...INPUT, label: 'Huile moteur 5W40' })

    // No label holds these characters, so an unescaped pattern would have matched all
    // three and an escaped one matches none.
    expect(listProducts(db, { search: '%' })).toEqual([])
    expect(listProducts(db, { search: '_' })).toEqual([])
    expect(listProducts(db, { search: '%air%' })).toEqual([])
    expect(listProducts(db, { search: 'filtre_à' })).toEqual([])
  })

  it('searches labels that hold % and _', () => {
    const diesel = createProduct(db, { ...INPUT, label: WILDCARD_LABELS[0] })
    const tractor = createProduct(db, { ...INPUT, label: WILDCARD_LABELS[1] })
    createProduct(db, { ...INPUT, label: 'Huile moteur 5W40' })

    // A lone wildcard is an ordinary character: it matches the label that contains a
    // real percent sign, and nothing else — not the three products of the table.
    expect(listProducts(db, { search: '%' })).toEqual([diesel])
    expect(listProducts(db, { search: '_' })).toEqual([tractor])
    expect(listProducts(db, { search: '100%' })).toEqual([diesel])
    expect(listProducts(db, { search: '100% Diesel' })).toEqual([diesel])
    expect(listProducts(db, { search: 'tractor_parts' })).toEqual([tractor])
    expect(listProducts(db, { search: 'Tractor_Parts' })).toEqual([tractor])

    // Everything else is still found, so the escaping did not break plain searches.
    expect(listProducts(db, { search: 'moteur' })).toHaveLength(1)
  })

  it('treats a backslash in the search as an ordinary character', () => {
    const road = createProduct(db, { ...INPUT, label: WILDCARD_LABELS[2] })

    expect(listProducts(db, { search: 'Route \\ Basse' })).toEqual([road])
    expect(listProducts(db, { search: '\\' })).toEqual([road])
  })

  it('searches labels only, not units or prices', () => {
    createProduct(db, { ...INPUT, label: 'Vis 8 mm', unit: 'jour' })

    expect(listProducts(db, { search: 'jour' })).toEqual([])
    expect(listProducts(db, { search: '45000' })).toEqual([])
  })
})

describe('deleteProduct', () => {
  it('removes the product, so a later get returns null', () => {
    const created = createProduct(db, INPUT)
    createProduct(db, { ...INPUT, label: 'Filtre à air' })

    expect(deleteProduct(db, created.id)).toBeUndefined()

    expect(getProduct(db, created.id)).toBeNull()
    expect(productCount()).toBe(1)
    expect(listProducts(db).map((product) => product.label)).toEqual(['Filtre à air'])
  })

  it('throws when the id does not exist', () => {
    createProduct(db, INPUT)

    for (const missing of [42, 0, -1]) {
      expect(() => deleteProduct(db, missing)).toThrow(`no product with id ${missing}`)
    }
    expect(productCount()).toBe(1)
  })

  it('leaves an invoice line that copied its price untouched', () => {
    const created = createProduct(db, INPUT)
    const { invoiceId, lineId } = insertInvoiceWithCopiedLine()

    deleteProduct(db, created.id)

    expect(getProduct(db, created.id)).toBeNull()
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM invoice_line WHERE id = @id').get({ id: lineId })
    ).toEqual({ n: 1 })
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM invoice WHERE id = @id').get({ id: invoiceId })
    ).toEqual({ n: 1 })
  })

  it('can be called twice on the same id and the second call throws', () => {
    const created = createProduct(db, INPUT)

    deleteProduct(db, created.id)
    expect(() => deleteProduct(db, created.id)).toThrow(`no product with id ${created.id}`)
  })
})
