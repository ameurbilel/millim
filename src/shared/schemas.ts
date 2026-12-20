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

export const CLIENT_TYPES = ['company', 'individual', 'foreign'] as const
export type ClientType = (typeof CLIENT_TYPES)[number]

/**
 * A client matricule fiscal: optional, because a client can be foreign or simply
 * unregistered, and blank/absent both become `null`. Normalization happens on the
 * whole object below, where the client type is known.
 */
const optionalClientTaxId = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value === undefined || value === '' ? null : value))

/**
 * A client (`client` table, `migrations/001_init.sql` 27-36). A Tunisian matricule
 * is normalized exactly like the company's; a foreign client keeps the identifier it
 * was given, trimmed but otherwise untouched, because no Tunisian rule describes
 * foreign numbers (RULES.md 14). A company client with no tax ID is accepted here on
 * purpose: `src/shared/mandatory-mentions.ts` is what refuses to issue such an
 * invoice, which is the moment the law actually applies.
 */
export const clientInputSchema = z
  .object({
    type: z.enum(CLIENT_TYPES),
    name: z.string().trim().min(1, { message: 'client name is required' }),
    address: z.string().trim().min(1, { message: 'address is required' }),
    taxId: optionalClientTaxId,
    email: optionalEmail,
    phone: optionalText
  })
  .superRefine((data, ctx) => {
    if (data.type === 'foreign' || data.taxId === null) return
    const parsed = parseTaxId(data.taxId)
    if (!parsed.ok) ctx.addIssue({ code: 'custom', path: ['taxId'], message: parsed.error })
  })
  .transform((data): ClientFields => {
    if (data.type === 'foreign' || data.taxId === null) return data
    // Reaching this point means the refinement accepted the value, so re-parsing is
    // deterministic, exactly as in `taxIdSchema`.
    const parsed = parseTaxId(data.taxId)
    return parsed.ok ? { ...data, taxId: parsed.normalized } : data
  })

/** What a caller may submit; `taxId`, `email` and `phone` may be absent or blank. */
export type ClientInput = z.input<typeof clientInputSchema>

/** A client row as the app reads it. */
export type Client = {
  id: number
  type: ClientType
  name: string
  /** Normalized matricule fiscal for a Tunisian client, free text for a foreign one. */
  taxId: string | null
  address: string
  email: string | null
  phone: string | null
  /** ISO-8601 UTC timestamp, written once by `createClient` and never updated. */
  createdAt: string
}

/** Parsed output of `clientInputSchema`; identical to `Client` minus `id`/`createdAt`. */
export type ClientFields = {
  type: ClientType
  name: string
  taxId: string | null
  address: string
  email: string | null
  phone: string | null
}
