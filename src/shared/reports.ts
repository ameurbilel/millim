/**
 * Monthly VAT summary (task 7.3): base and VAT per rate for the documents issued in a
 * year, credit notes included (their amounts are negative), and its CSV export for
 * the accountant. Pure: the query lives in src/main/services/reports.ts.
 */

export type VatSummaryGroup = { rateBp: number; baseHt: number; vat: number }

export type VatSummaryPeriod = {
  /** `YYYY-MM`, or `total` for the whole year. */
  period: string
  documentCount: number
  groups: VatSummaryGroup[]
  /** Base of lines without VAT (flat-rate supplier, or a client not subject to VAT). */
  untaxedHt: number
  totalHt: number
  totalVat: number
  totalTtc: number
  stampDuty: number
  withholding: number
}

export type VatSummary = {
  year: number
  months: VatSummaryPeriod[]
  total: VatSummaryPeriod
}

/** Millimes as TND with a decimal comma, the way a French-locale spreadsheet reads them. */
export function millimesToCsvAmount(value: number): string {
  if (!Number.isSafeInteger(value)) throw new RangeError(`${value} is not a whole number of millimes`)
  const sign = value < 0 ? '-' : ''
  const digits = String(Math.abs(value)).padStart(4, '0')
  return `${sign}${digits.slice(0, -3)},${digits.slice(-3)}`
}

/** Basis points as a percentage with a decimal comma: 1900 -> `19`, 750 -> `7,5`. */
export function basisPointsToPercent(value: number): string {
  const whole = Math.trunc(value / 100)
  const rest = Math.abs(value % 100)
  if (rest === 0) return String(whole)
  return `${whole},${String(rest).padStart(2, '0').replace(/0$/, '')}`
}

const SEPARATOR = ';'

function csvField(value: string): string {
  return /[";\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/**
 * One row per (month, VAT rate), then one per month for the untaxed base, then the
 * year totals. Semicolon-separated with a UTF-8 BOM and CRLF line ends, so Excel opens
 * it correctly in a French locale.
 */
export function vatSummaryToCsv(summary: VatSummary): string {
  const header = ['Période', 'Taux TVA (%)', 'Base HT (TND)', 'TVA (TND)']
  const rows: string[][] = [header]
  for (const period of [...summary.months, summary.total]) {
    const label = period.period === 'total' ? `Total ${summary.year}` : period.period
    for (const group of period.groups) {
      rows.push([
        label,
        basisPointsToPercent(group.rateBp),
        millimesToCsvAmount(group.baseHt),
        millimesToCsvAmount(group.vat)
      ])
    }
    if (period.untaxedHt !== 0) {
      rows.push([label, 'Sans TVA', millimesToCsvAmount(period.untaxedHt), millimesToCsvAmount(0)])
    }
  }
  rows.push([])
  rows.push(['Période', 'Documents', 'Total HT', 'Total TVA', 'Total TTC', 'Timbre', 'Retenue'])
  for (const period of [...summary.months, summary.total]) {
    rows.push([
      period.period === 'total' ? `Total ${summary.year}` : period.period,
      String(period.documentCount),
      millimesToCsvAmount(period.totalHt),
      millimesToCsvAmount(period.totalVat),
      millimesToCsvAmount(period.totalTtc),
      millimesToCsvAmount(period.stampDuty),
      millimesToCsvAmount(period.withholding)
    ])
  }
  return `\uFEFF${rows.map((row) => row.map(csvField).join(SEPARATOR)).join('\r\n')}\r\n`
}
