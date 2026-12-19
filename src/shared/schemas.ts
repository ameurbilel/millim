/**
 * zod schemas for every IPC payload and form (docs/PLAN.md 51). Validation lives
 * here, not in the repositories or the screens, so the same rules apply on both
 * sides of the IPC boundary.
 *
 * A schema only checks what `docs/PLAN.md` and `src/shared/tax-id.ts` already
 * state; it never invents a legal rule (RULES.md 14). Money fields are absent on
 * purpose: they are integers in millimes and belong to the invoice schemas.
 */

import { z } from 'zod'
import { parseTaxId } from './tax-id'

export const VAT_REGIMES = ['real', 'flat_rate'] as const
export type VatRegime = (typeof VAT_REGIMES)[number]

/**
 * A matricule fiscal, accepted in any of the written forms of `parseTaxId` and
 * output as its 13-character `normalized` form — that is what the database
 * stores, so a company saved as "430900x a/m/000" reads back as "0430900X/A/M/000".
 */
const taxIdSchema = z
  .string()
  .trim()
  .min(1, { message: 'matricule fiscal is required' })
  .superRefine((value, ctx) => {
    const parsed = parseTaxId(value)
    if (!parsed.ok) ctx.addIssue({ code: 'custom', message: parsed.error })
  })
  .transform((value) => {
    // Reaching this point means the refinement above accepted the value, so
    // `parseTaxId` is deterministic here: normalizing an already normalized
    // matricule returns the same 13 characters.
    const parsed = parseTaxId(value)
    return parsed.ok ? parsed.normalized : value
  })

/** Absent or blank optional text becomes `null`, never an empty string. */
const optionalText = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value === undefined || value === '' ? null : value))

const optionalEmail = z
  .string()
  .trim()
  .refine((value) => value === '' || z.email().safeParse(value).success, {
    message: 'email must be a valid address'
  })
  .optional()
  .transform((value) => (value === undefined || value === '' ? null : value))

/**
 * The company profile: the single supplier the app issues invoices for
 * (`company` table, `migrations/001_init.sql` 13-23). `currency` is not an input
 * — the column is fixed to 'TND'.
 */
export const companyInputSchema = z
  .object({
    legalName: z.string().trim().min(1, { message: 'legal name is required' }),
    taxId: taxIdSchema,
    address: z.string().trim().min(1, { message: 'address is required' }),
    phone: optionalText,
    email: optionalEmail,
    rib: optionalText,
    logoPath: optionalText,
    vatRegime: z.enum(VAT_REGIMES)
  })
  .superRefine((data, ctx) => {
    // Same rule as src/shared/mandatory-mentions.ts 112: an invoice under the
    // real VAT regime must show a VAT-registered supplier matricule, so the
    // profile itself cannot pair 'real' with a VAT code N matricule.
    if (data.vatRegime !== 'real') return
    const parsed = parseTaxId(data.taxId)
    if (parsed.ok && !parsed.vatRegistered) {
      ctx.addIssue({
        code: 'custom',
        path: ['taxId'],
        message:
          `matricule fiscal ${data.taxId} has VAT code "${parsed.vatCode}" (not subject to VAT), ` +
          'which cannot be used with the real VAT regime'
      })
    }
  })

/** What a caller may submit; optional fields may be absent or blank. */
export type CompanyInput = z.input<typeof companyInputSchema>

/** A company row as the app reads it: camelCase, `currency` always 'TND'. */
export type Company = {
  /** The profile is a singleton: the table only ever holds this row. */
  id: 1
  legalName: string
  /** Normalized matricule fiscal, 13 characters. */
  taxId: string
  address: string
  phone: string | null
  email: string | null
  rib: string | null
  logoPath: string | null
  vatRegime: VatRegime
  currency: 'TND'
}

/** Parsed output of `companyInputSchema`; identical to `Company` minus `id`/`currency`. */
export type CompanyFields = {
  legalName: string
  taxId: string
  address: string
  phone: string | null
  email: string | null
  rib: string | null
  logoPath: string | null
  vatRegime: VatRegime
}
