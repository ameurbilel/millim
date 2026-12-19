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

/** VAT rates in basis points, for the product dropdown of task 4.2. */
export function getVatRates(): number[] {
  return vatRates.map((rule) => rule.value).filter((value): value is number => value !== null)
}

/** True only for a rate present in `vatRates`, so 2000 (20%) and 19 are rejected. */
export function isValidVatRate(bp: number): boolean {
  return getVatRates().includes(bp)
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
