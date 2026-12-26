/** Monthly VAT summary query (task 7.3); the shape and the CSV live in src/shared/reports.ts. */

import type Database from 'better-sqlite3'
import type { VatSummary, VatSummaryPeriod } from '../../shared/reports'
import { assertDocumentYear } from '../../shared/numbering'

const GROUPS_BY_MONTH = `
  SELECT substr(i.issue_date, 1, 7) AS period, g.rate_bp, SUM(g.base_ht) AS base_ht, SUM(g.vat) AS vat
  FROM invoice i JOIN invoice_vat_group g ON g.invoice_id = i.id
  WHERE i.status = 'issued' AND substr(i.issue_date, 1, 4) = @year
  GROUP BY period, g.rate_bp
  ORDER BY period, g.rate_bp DESC
`

const TOTALS_BY_MONTH = `
  SELECT substr(i.issue_date, 1, 7) AS period, COUNT(*) AS document_count,
         SUM(i.total_ht) AS total_ht, SUM(i.total_vat) AS total_vat, SUM(i.total_ttc) AS total_ttc,
         SUM(i.stamp_duty) AS stamp_duty, SUM(i.withholding) AS withholding
  FROM invoice i
  WHERE i.status = 'issued' AND substr(i.issue_date, 1, 4) = @year
  GROUP BY period
  ORDER BY period
`

type GroupRow = { period: string; rate_bp: number; base_ht: number; vat: number }
type TotalRow = {
  period: string
  document_count: number
  total_ht: number
  total_vat: number
  total_ttc: number
  stamp_duty: number
  withholding: number
}

function emptyPeriod(period: string): VatSummaryPeriod {
  return {
    period,
    documentCount: 0,
    groups: [],
    untaxedHt: 0,
    totalHt: 0,
    totalVat: 0,
    totalTtc: 0,
    stampDuty: 0,
    withholding: 0
  }
}

/** Issued invoices and credit notes of `year`, by issue month, with the year total. */
export function vatSummary(db: Database.Database, year: number): VatSummary {
  assertDocumentYear(year)
  const params = { year: String(year) }
  const months = new Map<string, VatSummaryPeriod>()
  for (const row of db.prepare(TOTALS_BY_MONTH).all(params) as TotalRow[]) {
    months.set(row.period, {
      ...emptyPeriod(row.period),
      documentCount: row.document_count,
      totalHt: row.total_ht,
      totalVat: row.total_vat,
      totalTtc: row.total_ttc,
      stampDuty: row.stamp_duty,
      withholding: row.withholding
    })
  }
  for (const row of db.prepare(GROUPS_BY_MONTH).all(params) as GroupRow[]) {
    months.get(row.period)?.groups.push({ rateBp: row.rate_bp, baseHt: row.base_ht, vat: row.vat })
  }

  const total = emptyPeriod('total')
  const totalGroups = new Map<number, { baseHt: number; vat: number }>()
  for (const month of months.values()) {
    month.untaxedHt = month.totalHt - month.groups.reduce((sum, group) => sum + group.baseHt, 0)
    total.documentCount += month.documentCount
    total.untaxedHt += month.untaxedHt
    total.totalHt += month.totalHt
    total.totalVat += month.totalVat
    total.totalTtc += month.totalTtc
    total.stampDuty += month.stampDuty
    total.withholding += month.withholding
    for (const group of month.groups) {
      const sum = totalGroups.get(group.rateBp) ?? { baseHt: 0, vat: 0 }
      sum.baseHt += group.baseHt
      sum.vat += group.vat
      totalGroups.set(group.rateBp, sum)
    }
  }
  total.groups = [...totalGroups.entries()]
    .map(([rateBp, sum]) => ({ rateBp, ...sum }))
    .sort((a, b) => b.rateBp - a.rateBp)

  return { year, months: [...months.values()], total }
}
