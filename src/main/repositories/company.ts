/**
 * Company repository (task 2.2a): the singleton profile of `company`
 * (`migrations/001_init.sql` 13-23). Every statement is prepared from a literal
 * SQL string with bound parameters; SQL is never assembled from values.
 *
 * `saveCompany` validates with `companyInputSchema` before touching the database,
 * so an invalid payload throws the zod error and leaves the stored profile
 * exactly as it was.
 */

import type Database from 'better-sqlite3'
import { companyInputSchema, type Company, type CompanyFields } from '../../shared/schemas'

/** Columns of `company`, in the order `SELECT_COMPANY` returns them. */
type CompanyRow = {
  /** `CHECK (id = 1)` in the migration, and the only row `SELECT_COMPANY` reads. */
  id: 1
  legal_name: string
  tax_id: string
  address: string
  phone: string | null
  email: string | null
  rib: string | null
  logo_path: string | null
  vat_regime: string
  currency: string
}

const SELECT_COMPANY =
  'SELECT id, legal_name, tax_id, address, phone, email, rib, logo_path, vat_regime, currency FROM company WHERE id = 1'

// Named @parameters match the schema output keys one for one, so a field added
// to `companyInputSchema` without a column here fails loudly instead of silently.
const UPSERT_COMPANY = `
  INSERT INTO company (id, legal_name, tax_id, address, phone, email, rib, logo_path, vat_regime)
  VALUES (1, @legalName, @taxId, @address, @phone, @email, @rib, @logoPath, @vatRegime)
  ON CONFLICT (id) DO UPDATE SET
    legal_name = @legalName,
    tax_id = @taxId,
    address = @address,
    phone = @phone,
    email = @email,
    rib = @rib,
    logo_path = @logoPath,
    vat_regime = @vatRegime
`

/** snake_case row -> camelCase field, the only place the two spellings meet. */
function toCompany(row: CompanyRow): Company {
  return {
    id: row.id,
    legalName: row.legal_name,
    taxId: row.tax_id,
    address: row.address,
    phone: row.phone,
    email: row.email,
    rib: row.rib,
    logoPath: row.logo_path,
    // CHECK (vat_regime IN ('real', 'flat_rate')) and DEFAULT 'TND' in the
    // migration are what make these two casts safe.
    vatRegime: row.vat_regime as Company['vatRegime'],
    currency: row.currency as Company['currency']
  }
}

/** The saved profile, or `null` when nothing has been entered yet. */
export function getCompany(db: Database.Database): Company | null {
  const row = db.prepare(SELECT_COMPANY).get() as CompanyRow | undefined
  return row === undefined ? null : toCompany(row)
}

/**
 * Validate `input` and store it as the single company row (id 1), inserting it
 * the first time and updating it afterwards. Throws `zod.ZodError` when the input
 * is invalid. Returns the row as the database now holds it.
 */
export function saveCompany(db: Database.Database, input: unknown): Company {
  const data: CompanyFields = companyInputSchema.parse(input)
  db.prepare(UPSERT_COMPANY).run(data)
  return toCompany(db.prepare(SELECT_COMPANY).get() as CompanyRow)
}
