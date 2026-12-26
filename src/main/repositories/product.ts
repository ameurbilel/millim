/**
 * Product repository (task 2.2c): CRUD over the `product` table
 * (`migrations/001_init.sql` 38-44). Every statement is prepared from a literal SQL
 * string with bound parameters; SQL is never assembled from values, including the
 * search pattern, which `src/main/repositories/like.ts` escapes for `LIKE`.
 *
 * Validation runs through `productInputSchema` before any write, so an invalid payload
 * throws the zod error and leaves the table exactly as it was.
 *
 * The columns are named `unit_price` and `vat_rate_bp`; the app spells the same values
 * `unitPriceMillimes` and `vatRateBp` (RULES.md 5), and `toProduct` is the only place
 * the two spellings meet. `invoice_line` copies a price instead of referencing a
 * product, so deleting a product never touches an existing document.
 */

import type Database from 'better-sqlite3'
import { productInputSchema, type Product, type ProductFields } from '../../shared/schemas'
import { AppError } from '../errors'
import { likePattern } from './like'
import { getTaxConfig } from './settings'

/** Columns of `product`, in the order the statements below return them. */
type ProductRow = {
  id: number
  label: string
  unit: string | null
  unit_price: number
  vat_rate_bp: number
}

const COLUMNS = 'id, label, unit, unit_price, vat_rate_bp'

const SELECT_PRODUCT = `SELECT ${COLUMNS} FROM product WHERE id = @id`

const INSERT_PRODUCT = `
  INSERT INTO product (label, unit, unit_price, vat_rate_bp)
  VALUES (@label, @unit, @unitPriceMillimes, @vatRateBp)
`

// Named @parameters match the schema output keys one for one, so a field added to
// `productInputSchema` without a column here fails loudly.
const UPDATE_PRODUCT = `
  UPDATE product
  SET label = @label, unit = @unit, unit_price = @unitPriceMillimes, vat_rate_bp = @vatRateBp
  WHERE id = @id
`

// Products are listed ordered by label case-insensitively then id, so labels differing
// only by case appear together.
const SELECT_PRODUCTS = `
  SELECT ${COLUMNS} FROM product
  ORDER BY label COLLATE NOCASE, id
`

// SQLite's LIKE is already case-insensitive for ASCII; NOCASE is written on the
// compared column so the intent survives a change of collation. `%` and `_` in the
// user's query are escaped by `likePattern` and matched as ordinary characters.
const SELECT_PRODUCTS_SEARCH = `
  SELECT ${COLUMNS} FROM product
  WHERE (label COLLATE NOCASE) LIKE @pattern ESCAPE '\\'
  ORDER BY label COLLATE NOCASE, id
`

/** snake_case row -> camelCase field, the only place the two spellings meet. */
function toProduct(row: ProductRow): Product {
  return {
    id: row.id,
    label: row.label,
    unit: row.unit,
    unitPriceMillimes: row.unit_price,
    vatRateBp: row.vat_rate_bp
  }
}

/** `null` when the row does not exist. */
function readProduct(db: Database.Database, id: number): ProductRow | null {
  return (db.prepare(SELECT_PRODUCT).get({ id }) as ProductRow | undefined) ?? null
}

/** Read it again after a write, so the caller always sees what the database holds. */
function requireProduct(db: Database.Database, id: number): Product {
  const row = readProduct(db, id)
  if (row === null) throw new AppError('NOT_FOUND', `no product with id ${id}`)
  return toProduct(row)
}

/** The product with this id, or `null`. */
export function getProduct(db: Database.Database, id: number): Product | null {
  const row = readProduct(db, id)
  return row === null ? null : toProduct(row)
}

/**
 * Validate `input` and insert it as a new product. Throws `zod.ZodError` when the input
 * is invalid.
 */
export function createProduct(db: Database.Database, input: unknown): Product {
  const data: ProductFields = productInputSchema(getTaxConfig(db).vatRatesBp).parse(input)
  const info = db.prepare(INSERT_PRODUCT).run(data)
  return requireProduct(db, Number(info.lastInsertRowid))
}

/**
 * Validate `input` and replace the stored values of product `id`: a full replace, so a
 * `unit` absent from `input` becomes `null`. Throws `zod.ZodError` when the input is
 * invalid, and `Error` when no product has that id.
 */
export function updateProduct(db: Database.Database, id: number, input: unknown): Product {
  const data: ProductFields = productInputSchema(getTaxConfig(db).vatRatesBp).parse(input)
  db.prepare(UPDATE_PRODUCT).run({ ...data, id })
  // `requireProduct` is the existence check: an id that matched no row still matches none.
  return requireProduct(db, id)
}

/**
 * Every product, ordered by label case-insensitively then id. `options.search` keeps the
 * products whose label contains it, case-insensitively; `%` and `_` in the search are
 * ordinary characters, and a blank search lists everything.
 */
export function listProducts(db: Database.Database, options: { search?: string } = {}): Product[] {
  const pattern = likePattern(options.search)
  const rows =
    pattern === null
      ? (db.prepare(SELECT_PRODUCTS).all() as ProductRow[])
      : (db.prepare(SELECT_PRODUCTS_SEARCH).all({ pattern }) as ProductRow[])
  return rows.map(toProduct)
}

/**
 * Delete product `id`. `invoice_line` stores its own description and price rather than a
 * `product_id`, so no document depends on the row and nothing needs to be refused.
 * Throws `Error` when no product has that id.
 */
export function deleteProduct(db: Database.Database, id: number): void {
  requireProduct(db, id)
  db.prepare('DELETE FROM product WHERE id = @id').run({ id })
}
