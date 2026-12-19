/**
 * Invoice calculation (docs/PLAN.md 101-128), as pure functions with no UI, no
 * Electron and no database (RULES.md 22).
 *
 * Order of the steps is fixed: line total excl. VAT, then grouping by VAT rate,
 * then the VAT of each group, then the three totals. Rounding happens once per
 * group, never per line. Stamp duty and withholding are not applied here (task
 * 1.2 keeps both unverified); they come after phase 1.
 *
 * Every amount is an integer in millimes, every rate an integer in basis points
 * (19% = 1900). Quantities are thousandths: 2 units are 2000. Products such as
 * quantityThousandths x unitPriceMillimes x 10000 overflow a double, so each
 * line and each group VAT is multiplied and divided in BigInt (RULES.md 5).
 */

import { divRoundHalfUpBig } from './money'
import { isValidVatRate } from './tax-rules'

export type InvoiceLineInput = {
  quantityThousandths: number
  unitPriceMillimes: number
  discountBp: number
  vatRateBp: number
}

export type InvoiceTotals = {
  lines: { totalHt: number }[]
  /** One entry per rate present in the invoice, sorted by rateBp descending. */
  vatGroups: { rateBp: number; baseHt: number; vat: number }[]
  totalHt: number
  totalVat: number
  totalTtc: number
}

const THOUSANDTHS = 1000n
const BASIS_POINTS = 10000n
/** thousandths x basis points: the denominator of a line total. */
const LINE_DENOMINATOR = THOUSANDTHS * BASIS_POINTS
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER)

/** Rejects a product no amount of rounding could store in a double. */
function toSafeMillimes(value: bigint, what: string): number {
  if (value > MAX_SAFE) {
    throw new RangeError(`${what} is ${value} millimes, above Number.MAX_SAFE_INTEGER (${MAX_SAFE})`)
  }
  return Number(value)
}

/** Step 1, after rejecting an invalid line. */
function lineTotalHt(line: InvoiceLineInput, where: string): number {
  const { quantityThousandths, unitPriceMillimes, discountBp, vatRateBp } = line
  if (!Number.isInteger(quantityThousandths) || quantityThousandths <= 0) {
    throw new RangeError(
      `${where}: quantityThousandths must be a positive integer, got ${String(quantityThousandths)}`,
    )
  }
  if (!Number.isInteger(unitPriceMillimes) || unitPriceMillimes < 0) {
    throw new RangeError(
      `${where}: unitPriceMillimes must be a non-negative integer, got ${String(unitPriceMillimes)}`,
    )
  }
  if (!Number.isInteger(discountBp) || discountBp < 0 || discountBp > 10000) {
    throw new RangeError(
      `${where}: discountBp must be an integer between 0 and 10000, got ${String(discountBp)}`,
    )
  }
  if (!isValidVatRate(vatRateBp)) {
    throw new RangeError(
      `${where}: vatRateBp ${String(vatRateBp)} is not a VAT rate of tax-rules.ts (1900, 1300 or 700)`,
    )
  }
  const numerator =
    BigInt(quantityThousandths) * BigInt(unitPriceMillimes) * (BASIS_POINTS - BigInt(discountBp))
  return toSafeMillimes(divRoundHalfUpBig(numerator, LINE_DENOMINATOR), `${where} total excl. VAT`)
}

/**
 * Steps 1-4. `lines` keeps the input order, so a caller can pair each entry
 * with its input line. Throws RangeError for an empty invoice, an invalid line
 * or an amount above Number.MAX_SAFE_INTEGER.
 */
export function calcInvoice(lines: InvoiceLineInput[]): InvoiceTotals {
  if (lines.length === 0) throw new RangeError('calcInvoice: an invoice must have at least one line')

  const lineTotals: { totalHt: number }[] = []
  const basesByRate = new Map<number, number>()

  lines.forEach((line, index) => {
    const where = `calcInvoice: line ${index + 1}`
    const totalHt = lineTotalHt(line, where)
    lineTotals.push({ totalHt })
    const baseHt = (basesByRate.get(line.vatRateBp) ?? 0) + totalHt
    if (!Number.isSafeInteger(baseHt)) {
      throw new RangeError(
        `calcInvoice: the group at ${line.vatRateBp} bp totals ${baseHt} millimes, above Number.MAX_SAFE_INTEGER (${MAX_SAFE})`,
      )
    }
    basesByRate.set(line.vatRateBp, baseHt)
  })

  // Step 3: one rounding per group, on the summed base.
  const vatGroups = [...basesByRate.entries()]
    .map(([rateBp, baseHt]) => ({
      rateBp,
      baseHt,
      vat: toSafeMillimes(
        divRoundHalfUpBig(BigInt(baseHt) * BigInt(rateBp), BASIS_POINTS),
        `calcInvoice: VAT of the group at ${rateBp} bp`,
      ),
    }))
    .sort((a, b) => b.rateBp - a.rateBp)

  // Step 4.
  const totalHt = toSafeMillimes(
    vatGroups.reduce((sum, group) => sum + BigInt(group.baseHt), 0n),
    'calcInvoice: total excl. VAT',
  )
  const totalVat = toSafeMillimes(
    vatGroups.reduce((sum, group) => sum + BigInt(group.vat), 0n),
    'calcInvoice: total VAT',
  )
  const totalTtc = toSafeMillimes(BigInt(totalHt) + BigInt(totalVat), 'calcInvoice: total incl. VAT')

  return { lines: lineTotals, vatGroups, totalHt, totalVat, totalTtc }
}
