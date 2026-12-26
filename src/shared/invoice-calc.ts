/**
 * Invoice calculation (docs/PLAN.md 101-128), as pure functions with no UI, no
 * Electron and no database (RULES.md 22).
 *
 * Order of the steps is fixed: line total excl. VAT, then grouping by VAT rate,
 * then the VAT of each group, then the three totals (`calcInvoice`), then the stamp
 * duty and the withholding (`calcDocument`). Rounding happens once per group, never
 * per line.
 *
 * VAT rates are not read from code: the caller passes the configured list
 * (`TaxConfig.vatRatesBp`, stored in `setting`). A flat-rate supplier charges no VAT,
 * so its lines carry `vatRateBp: null`, there is no VAT group and the VAT is 0.
 *
 * Every amount is an integer in millimes, every rate an integer in basis points
 * (19% = 1900). Quantities are thousandths: 2 units are 2000. Products such as
 * quantityThousandths x unitPriceMillimes x 10000 overflow a double, so each
 * line and each group VAT is multiplied and divided in BigInt (RULES.md 5).
 */

import { divRoundHalfUpBig } from './money'
import { isValidVatRate, type TaxConfig, type VatRegime } from './tax-rules'

export type InvoiceLineInput = {
  quantityThousandths: number
  unitPriceMillimes: number
  discountBp: number
  /** A configured rate when VAT is charged; `null` when it is not (`documentChargesVat`). */
  vatRateBp: number | null
}

export type VatGroup = { rateBp: number; baseHt: number; vat: number }

export type InvoiceTotals = {
  lines: { totalHt: number }[]
  /** One entry per rate present in the invoice, sorted by rateBp descending; empty without VAT. */
  vatGroups: VatGroup[]
  totalHt: number
  totalVat: number
  totalTtc: number
}

export type CalcOptions = {
  /** `documentChargesVat(...)`: false means every line is untaxed and carries no rate. */
  chargesVat: boolean
  vatRatesBp: readonly number[]
}

/** Steps 1-6: the totals plus what is added and withheld, and the amount to pay. */
export type DocumentTotals = InvoiceTotals & {
  stampDuty: number
  withholding: number
  netToPay: number
}

export type DocumentContext = {
  /** `documentChargesVat(...)` for this document's supplier and client. */
  chargesVat: boolean
  tax: TaxConfig
  /** True when the client is flagged as a withholding agent (`client.withholding_agent`). */
  clientIsWithholdingAgent: boolean
  /** The invoice's "Timbre fiscal" checkbox: false leaves the configured stamp duty off. */
  applyStampDuty: boolean
}

/**
 * Whether a document charges VAT: the supplier is under the real regime and the
 * client is subject to VAT (`client.vatRegistered`). A flat-rate supplier never
 * charges VAT. Not charging VAT to a client who is not subject to it is the
 * human's decision (PROGRESS.md 2.2d): Tunisian law ties VAT to the operation and
 * the supplier, not to the buyer, so the UI warns on such documents.
 */
export function documentChargesVat(vatRegime: VatRegime, clientVatRegistered: boolean): boolean {
  return vatRegime === 'real' && clientVatRegistered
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
function lineTotalHt(line: InvoiceLineInput, where: string, options: CalcOptions): number {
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
  if (!options.chargesVat) {
    if (vatRateBp !== null) {
      throw new RangeError(`${where}: vatRateBp must be null when no VAT is charged, got ${String(vatRateBp)}`)
    }
  } else if (vatRateBp === null || !isValidVatRate(vatRateBp, options.vatRatesBp)) {
    throw new RangeError(
      `${where}: vatRateBp ${String(vatRateBp)} is not a configured VAT rate (${options.vatRatesBp.join(', ')})`,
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
export function calcInvoice(lines: InvoiceLineInput[], options: CalcOptions): InvoiceTotals {
  if (lines.length === 0) throw new RangeError('calcInvoice: an invoice must have at least one line')

  const lineTotals: { totalHt: number }[] = []
  const basesByRate = new Map<number, number>()
  let untaxedHt = 0n

  lines.forEach((line, index) => {
    const where = `calcInvoice: line ${index + 1}`
    const totalHt = lineTotalHt(line, where, options)
    lineTotals.push({ totalHt })
    if (line.vatRateBp === null) {
      untaxedHt += BigInt(totalHt)
      return
    }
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

  // Step 4. Untaxed lines carry no rate, so their base joins the total directly.
  const totalHt = toSafeMillimes(
    vatGroups.reduce((sum, group) => sum + BigInt(group.baseHt), untaxedHt),
    'calcInvoice: total excl. VAT',
  )
  const totalVat = toSafeMillimes(
    vatGroups.reduce((sum, group) => sum + BigInt(group.vat), 0n),
    'calcInvoice: total VAT',
  )
  const totalTtc = toSafeMillimes(BigInt(totalHt) + BigInt(totalVat), 'calcInvoice: total incl. VAT')

  return { lines: lineTotals, vatGroups, totalHt, totalVat, totalTtc }
}

/**
 * Steps 1-6. Step 5 adds the configured stamp duty (none when it is `null`). Step 6
 * withholds `withholding.rateBp` of the total incl. VAT, rounded half up, when the
 * client is a withholding agent and that total reaches the threshold. Net to pay =
 * total incl. VAT + stamp duty - withholding.
 */
export function calcDocument(lines: InvoiceLineInput[], context: DocumentContext): DocumentTotals {
  const totals = calcInvoice(lines, { chargesVat: context.chargesVat, vatRatesBp: context.tax.vatRatesBp })
  const stampDuty = context.applyStampDuty ? (context.tax.stampDutyMillimes ?? 0) : 0
  const rule = context.tax.withholding
  const withholding =
    rule !== null && context.clientIsWithholdingAgent && totals.totalTtc >= rule.thresholdMillimes
      ? toSafeMillimes(
          divRoundHalfUpBig(BigInt(totals.totalTtc) * BigInt(rule.rateBp), BASIS_POINTS),
          'calcDocument: withholding',
        )
      : 0
  const netToPay = toSafeMillimes(
    BigInt(totals.totalTtc) + BigInt(stampDuty) - BigInt(withholding),
    'calcDocument: net to pay',
  )
  return { ...totals, stampDuty, withholding, netToPay }
}

/** `0 - x` instead of `-x`, so a zero stays +0 and compares equal in tests and JSON. */
const negate = (value: number): number => 0 - value

/**
 * The totals of a credit note that cancels a document (task 2.5): every amount
 * negated, so the document plus its credit note add up to exactly 0.
 */
export function negateDocumentTotals(totals: DocumentTotals): DocumentTotals {
  return {
    lines: totals.lines.map((line) => ({ totalHt: negate(line.totalHt) })),
    vatGroups: totals.vatGroups.map((group) => ({
      rateBp: group.rateBp,
      baseHt: negate(group.baseHt),
      vat: negate(group.vat),
    })),
    totalHt: negate(totals.totalHt),
    totalVat: negate(totals.totalVat),
    totalTtc: negate(totals.totalTtc),
    stampDuty: negate(totals.stampDuty),
    withholding: negate(totals.withholding),
    netToPay: negate(totals.netToPay),
  }
}
