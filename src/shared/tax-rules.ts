/**
 * Tax rules are data (docs/PLAN.md), not numbers hidden inside the calculation.
 * Rates are integers in basis points (19% = 1900), amounts integers in millimes.
 * `verifiedByAccountant` stays false until the human confirms the entry, and a
 * figure nobody has confirmed keeps `value: null` with a `TODO(LEGAL)` note
 * instead of an invented number (RULES.md 4).
 */

export type TaxRule<T> = {
  id: string
  label: string
  value: T | null
  source: string
  verifiedByAccountant: boolean
  note?: string
}

/** `real`: VAT-registered, VAT on every line. `flat_rate` (forfaitaire): no VAT charged. */
export const VAT_REGIMES = ['real', 'flat_rate'] as const
export type VatRegime = (typeof VAT_REGIMES)[number]

const PWC_TUNISIA = 'https://taxsummaries.pwc.com/Tunisia/Corporate/Other-taxes'
const UNSOURCED = 'TODO(LEGAL): no verified source yet'

export const vatRates: TaxRule<number>[] = [
  { id: 'vat-19', label: 'TVA 19 %', value: 1900, source: PWC_TUNISIA, verifiedByAccountant: false },
  { id: 'vat-13', label: 'TVA 13 %', value: 1300, source: PWC_TUNISIA, verifiedByAccountant: false },
  { id: 'vat-7', label: 'TVA 7 %', value: 700, source: PWC_TUNISIA, verifiedByAccountant: false },
]

export const stampDuty: TaxRule<number> = {
  id: 'stamp-duty',
  label: 'Timbre fiscal',
  value: null,
  source: UNSOURCED,
  verifiedByAccountant: false,
  note: 'TODO(LEGAL): amount and conditions not yet confirmed',
}

export const withholding: TaxRule<number> = {
  id: 'withholding',
  label: 'Retenue à la source',
  value: null,
  source: UNSOURCED,
  verifiedByAccountant: false,
  note: 'TODO(LEGAL): rates, thresholds and withholding agents not yet confirmed',
}

/**
 * The default VAT rates in basis points: the sourced entries above. The app never
 * reads these directly once a database exists — the live list is the `tax.config`
 * setting (src/main/repositories/settings.ts), seeded from this, and edited by the
 * human when a Finance Law changes a rate (docs/PLAN.md: "rates in an editable
 * table, never in code").
 */
export function getVatRates(): number[] {
  return vatRates.map((rule) => rule.value).filter((value): value is number => value !== null)
}

/** True only for a rate present in `rates`, so 2000 (20%) and 19 are rejected by the defaults. */
export function isValidVatRate(bp: number, rates: readonly number[]): boolean {
  return rates.includes(bp)
}

/**
 * Withholding at source as the human configures it.
 * TODO(LEGAL): the base is the total incl. VAT and the threshold compares that same
 * total; both are assumptions until the accountant confirms them (open point 3).
 */
export type WithholdingConfig = {
  /** Basis points of the total incl. VAT withheld by the client. */
  rateBp: number
  /** Withholding applies only when the total incl. VAT is at least this, in millimes. */
  thresholdMillimes: number
}

/**
 * The tax figures every calculation receives. `null` means "not applied": the stamp
 * duty and the withholding stay off until the human enters a figure in Settings,
 * because no confirmed value exists (RULES.md 4).
 */
export type TaxConfig = {
  vatRatesBp: readonly number[]
  stampDutyMillimes: number | null
  withholding: WithholdingConfig | null
}

/** The config a fresh database starts with: sourced VAT rates, nothing else applied. */
export function defaultTaxConfig(): TaxConfig {
  return {
    vatRatesBp: getVatRates(),
    stampDutyMillimes: stampDuty.value,
    withholding: null,
  }
}

/**
 * Ids of every rule that is unverified or has no value yet, in declaration
 * order: the three VAT rates, then the stamp duty, then the withholding.
 */
export function listUnverifiedRules(): string[] {
  return [...vatRates, stampDuty, withholding]
    .filter((rule) => !rule.verifiedByAccountant || rule.value === null)
    .map((rule) => rule.id)
}
