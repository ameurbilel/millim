/**
 * zod schemas for every IPC payload and form (docs/PLAN.md 51). Validation lives
 * here, not in the repositories or the screens, so the same rules apply on both
 * sides of the IPC boundary.
 *
 * A schema only checks what `docs/PLAN.md`, `src/shared/tax-id.ts` and
 * `src/shared/tax-rules.ts` already state; it never invents a legal rule (RULES.md 14).
 * Money appears only as an integer number of millimes, never as a float (RULES.md 5).
 */

import { z } from 'zod'
import { CLIENT_TAX_ID, parseTaxId } from './tax-id'
import { isValidVatRate, VAT_REGIMES, type VatRegime } from './tax-rules'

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
 * is normalized like the company's, with any letter accepted as VAT and category
 * code (`parseTaxId`'s `anyCodeLetters`); a foreign client keeps the identifier it
 * was given, trimmed but otherwise untouched, because no Tunisian rule describes
 * foreign numbers (RULES.md 14). A company client with no tax ID is accepted here on
 * purpose: `src/shared/mandatory-mentions.ts` is what refuses to issue such an
 * invoice, which is the moment the law actually applies.
 *
 * `vatRegistered` ("assujetti à la TVA", `migrations/003_client_vat_registered.sql`)
 * is what the user says. When absent it is read from a valid Tunisian matricule's
 * VAT code letter (A, B, D, P = subject; N = not subject), and is true without one or
 * with another letter. An explicit value always wins, even when it differs from the code.
 */
export const clientInputSchema = z
  .object({
    type: z.enum(CLIENT_TYPES),
    name: z.string().trim().min(1, { message: 'client name is required' }),
    address: z.string().trim().min(1, { message: 'address is required' }),
    taxId: optionalClientTaxId,
    email: optionalEmail,
    phone: optionalText,
    /** The client withholds tax at source (`TaxConfig.withholding`); absent means no. */
    withholdingAgent: z.boolean().optional().transform((value) => value === true),
    /** Subject to VAT; absent means the matricule's VAT code, or true without one. */
    vatRegistered: z.boolean().optional()
  })
  .superRefine((data, ctx) => {
    if (data.type === 'foreign' || data.taxId === null) return
    const parsed = parseTaxId(data.taxId, CLIENT_TAX_ID)
    if (!parsed.ok) ctx.addIssue({ code: 'custom', path: ['taxId'], message: parsed.error })
  })
  .transform((data): ClientFields => {
    const vatRegistered = data.vatRegistered ?? true
    if (data.type === 'foreign' || data.taxId === null) return { ...data, vatRegistered }
    // Reaching this point means the refinement accepted the value, so re-parsing is
    // deterministic, exactly as in `taxIdSchema`.
    const parsed = parseTaxId(data.taxId, CLIENT_TAX_ID)
    return parsed.ok
      ? { ...data, taxId: parsed.normalized, vatRegistered: data.vatRegistered ?? parsed.vatRegistered ?? true }
      : { ...data, vatRegistered }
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
  withholdingAgent: boolean
  /** Subject to VAT ("assujetti à la TVA"); proposed from the matricule's VAT code, editable. */
  vatRegistered: boolean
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
  withholdingAgent: boolean
  vatRegistered: boolean
}

/**
 * A unit price in millimes: an integer inside the range JavaScript represents exactly,
 * and never negative. `Number.isSafeInteger` is checked in one branch so a bad value
 * produces a single issue: a decimal says "whole number", a negative one says
 * "cannot be negative", an oversized one says "too large".
 */
const unitPriceMillimesSchema = z
  .number({ message: 'unit price must be a number of millimes' })
  .superRefine((value, ctx) => {
    if (!Number.isSafeInteger(value)) {
      ctx.addIssue({
        code: 'custom',
        message: `unit price must be a whole number of millimes between 0 and ${Number.MAX_SAFE_INTEGER}`
      })
    } else if (value < 0) {
      ctx.addIssue({ code: 'custom', message: 'unit price cannot be negative' })
    }
  })

/**
 * A VAT rate in basis points. Only the configured rates (`TaxConfig.vatRatesBp`, the
 * `tax.config` setting seeded from `src/shared/tax-rules.ts`) are accepted, and the
 * message lists exactly those, because no other rate exists to offer (RULES.md 14).
 */
export function vatRateBpSchema(vatRatesBp: readonly number[]) {
  return z.number({ message: 'VAT rate must be a number of basis points' }).superRefine((value, ctx) => {
    if (!Number.isSafeInteger(value)) {
      ctx.addIssue({ code: 'custom', message: 'VAT rate must be a whole number of basis points' })
    } else if (!isValidVatRate(value, vatRatesBp)) {
      ctx.addIssue({
        code: 'custom',
        message: `VAT rate must be one of the configured rates: ${vatRatesBp.join(', ')} basis points`
      })
    }
  })
}

/**
 * A product of the catalog (`product` table, `migrations/001_init.sql` 38-44). `unit`
 * is free text — "pièce", "heure", "jour" — because the plan lists examples and no
 * closed set; absent or blank becomes `null`. The unit price and the VAT rate belong to
 * the product so a line copied from it can be priced without a second question. The
 * rate is checked against the configured list, so the schema is built per list.
 */
export function productInputSchema(vatRatesBp: readonly number[]) {
  return z.object({
    label: z.string().trim().min(1, { message: 'product label is required' }),
    unit: optionalText,
    unitPriceMillimes: unitPriceMillimesSchema,
    vatRateBp: vatRateBpSchema(vatRatesBp)
  })
}

/** What a caller may submit; `unit` may be absent or blank. */
export type ProductInput = {
  label: string
  unit?: string
  unitPriceMillimes: number
  vatRateBp: number
}

/** A product row as the app reads it. */
export type Product = {
  id: number
  label: string
  unit: string | null
  /** Integer millimes, the value stored in `product.unit_price`. */
  unitPriceMillimes: number
  /** Integer basis points, the value stored in `product.vat_rate_bp`. */
  vatRateBp: number
}

/** Parsed output of `productInputSchema`; identical to `Product` minus `id`. */
export type ProductFields = {
  label: string
  unit: string | null
  unitPriceMillimes: number
  vatRateBp: number
}

const MAX_BP = 10000

/** A whole number of millimes, 0 or more, that JavaScript represents exactly. */
const millimesSchema = z
  .number({ message: 'amount must be a number of millimes' })
  .refine((value) => Number.isSafeInteger(value) && value >= 0, {
    message: 'amount must be a whole, non-negative number of millimes'
  })

/**
 * The `tax.config` setting (`TaxConfig` of `src/shared/tax-rules.ts`): the VAT rates
 * the app offers, the stamp duty added to each invoice and the withholding at source.
 * `null` switches the stamp duty or the withholding off. The human edits this in
 * Settings when a Finance Law changes a figure, so no figure lives in code.
 */
export const taxConfigSchema = z.object({
  vatRatesBp: z
    .array(
      z
        .number({ message: 'VAT rate must be a number of basis points' })
        .refine((value) => Number.isSafeInteger(value) && value >= 0 && value <= MAX_BP, {
          message: 'VAT rate must be a whole number of basis points between 0 and 10000'
        })
    )
    .min(1, { message: 'at least one VAT rate is required' })
    .refine((rates) => new Set(rates).size === rates.length, { message: 'VAT rates must be distinct' })
    .transform((rates) => [...rates].sort((a, b) => b - a)),
  stampDutyMillimes: millimesSchema.nullable(),
  withholding: z
    .object({
      rateBp: z
        .number({ message: 'withholding rate must be a number of basis points' })
        .refine((value) => Number.isSafeInteger(value) && value > 0 && value <= MAX_BP, {
          message: 'withholding rate must be a whole number of basis points between 1 and 10000'
        }),
      thresholdMillimes: millimesSchema
    })
    .nullable()
})

/** Prefixes are printed on the invoice and in the PDF file name: short, no control characters. */
const prefixSchema = z
  .string()
  .trim()
  .max(12, { message: 'prefix must be at most 12 characters' })
  .regex(/^[0-9A-Za-z_\-./ ]*$/, { message: 'prefix may only use letters, digits, spaces and - _ . /' })

/** The `numbering.format` setting (`NumberFormat` of `src/shared/numbering.ts`). */
export const numberFormatSchema = z
  .object({
    invoicePrefix: prefixSchema,
    creditNotePrefix: prefixSchema,
    /** Absent from formats saved before delivery notes existed: the default applies. */
    deliveryNotePrefix: prefixSchema.default('BL-'),
    /** Absent from formats saved before quotes existed: the default applies. */
    quotePrefix: prefixSchema.default('DV-'),
    digits: z
      .number({ message: 'digits must be a number' })
      .refine((value) => Number.isInteger(value) && value >= 1 && value <= 8, {
        message: 'digits must be a whole number between 1 and 8'
      })
  })
  .refine((format) => format.invoicePrefix !== format.creditNotePrefix, {
    path: ['creditNotePrefix'],
    message: 'invoices and credit notes need different prefixes so their numbers cannot be confused'
  })
  .refine(
    (format) =>
      format.deliveryNotePrefix !== format.invoicePrefix && format.deliveryNotePrefix !== format.creditNotePrefix,
    {
      path: ['deliveryNotePrefix'],
      message: 'delivery notes need a prefix of their own so their numbers cannot be confused with invoices'
    }
  )
  .refine(
    (format) =>
      ![format.invoicePrefix, format.creditNotePrefix, format.deliveryNotePrefix].includes(format.quotePrefix),
    {
      path: ['quotePrefix'],
      message: 'quotes need a prefix of their own so their numbers cannot be confused with other documents'
    }
  )

export const LANGUAGES = ['fr', 'ar'] as const
export type Language = (typeof LANGUAGES)[number]
export const languageSchema = z.enum(LANGUAGES)
