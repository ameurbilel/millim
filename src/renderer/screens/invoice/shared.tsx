/** Pieces the invoice list, editor, read-only view and VAT report share. */
import { useMemo, type JSX } from 'react'
import { todayLocal } from '@shared/dates'
import type { InvoiceListFilter, InvoiceSummary } from '@shared/documents'
import type { VatGroup } from '@shared/invoice-calc'
import { money, percent, date } from '../../format'
import { useQuery } from '../../hooks'
import { useI18n } from '../../i18n'
import { Badge } from '../../ui'
import styles from './invoice.module.css'

/** What the totals panel shows: `DocumentTotals` of the editor or `DocumentAmounts` of an issued document. */
export type Totals = {
  vatGroups: VatGroup[]
  totalHt: number
  totalVat: number
  totalTtc: number
  stampDuty: number
  withholding: number
  netToPay: number
}

export const currentYear = (): number => Number(todayLocal().slice(0, 4))

/**
 * The current year and every year an invoice of `filter` belongs to (issue year once
 * issued, creation year for a draft), newest first.
 */
export function useInvoiceYears(filter: InvoiceListFilter): number[] {
  const { data } = useQuery('invoices:list', filter)
  return useMemo(() => {
    const years = new Set([currentYear()])
    for (const row of data ?? []) years.add(Number((row.issueDate ?? row.createdAt).slice(0, 4)))
    return [...years].sort((a, b) => b - a)
  }, [data])
}

type StatusFields = Pick<InvoiceSummary, 'kind' | 'status' | 'paidAt' | 'creditNoteId' | 'dueDate'>

/** An issued invoice still unpaid, not cancelled, whose due date is behind `today`. */
export function isOverdue(doc: StatusFields, today: string): boolean {
  return (
    doc.kind === 'invoice' &&
    doc.status === 'issued' &&
    doc.paidAt === null &&
    doc.creditNoteId === null &&
    doc.dueDate !== null &&
    doc.dueDate < today
  )
}

/** An issued invoice nobody paid and no credit note cancelled. */
export const isUnpaid = (doc: StatusFields): boolean =>
  doc.kind === 'invoice' && doc.status === 'issued' && doc.paidAt === null && doc.creditNoteId === null

export function KindBadge({ kind }: { kind: StatusFields['kind'] }): JSX.Element | null {
  const { t } = useI18n()
  return kind === 'credit_note' ? <Badge tone="info">{t('invoices.kind.credit_note')}</Badge> : null
}

/** Draft / Issued-unpaid / Paid on <date> / Cancelled by credit note (a credit note is simply issued). */
export function StatusBadge({ doc }: { doc: StatusFields }): JSX.Element {
  const { t } = useI18n()
  if (doc.status === 'draft') return <Badge>{t('invoices.status.draft')}</Badge>
  if (doc.kind === 'credit_note') return <Badge tone="info">{t('invoices.status.issued')}</Badge>
  if (doc.creditNoteId !== null) return <Badge tone="danger">{t('invoices.status.cancelled')}</Badge>
  if (doc.paidAt !== null) return <Badge tone="success">{t('invoices.status.paid', { date: date(doc.paidAt) })}</Badge>
  return <Badge tone="warning">{t('invoices.status.unpaid')}</Badge>
}

/** The due date, flagged red once it has passed on an unpaid invoice. */
export function DueDate({ doc }: { doc: StatusFields }): JSX.Element {
  const { t } = useI18n()
  if (doc.dueDate === null) return <span className={styles.muted}>—</span>
  if (isOverdue(doc, todayLocal())) {
    return (
      <span title={t('invoices.overdue')}>
        <Badge tone="danger">{date(doc.dueDate)}</Badge>
      </span>
    )
  }
  return <span>{date(doc.dueDate)}</span>
}

/**
 * VAT per rate, the three totals, the stamp duty and the withholding (only when they
 * apply, task 5.4) and the net to pay. Every figure comes from `calcDocument` or from
 * the stored amounts: nothing is added up here. `null` shows dashes.
 */
export function TotalsPanel({ totals, flatRate }: { totals: Totals | null; flatRate: boolean }): JSX.Element {
  const { t } = useI18n()
  const show = (value: number): string => (totals === null ? '—' : money(value))
  return (
    <div className={styles.totals}>
      {!flatRate && totals !== null && totals.vatGroups.length > 0 && (
        <table className={styles.vatTable}>
          <thead>
            <tr>
              <th>{t('invoices.totals.rate')}</th>
              <th className={styles.end}>{t('invoices.totals.base')}</th>
              <th className={styles.end}>{t('invoices.totals.vat')}</th>
            </tr>
          </thead>
          <tbody>
            {totals.vatGroups.map((group) => (
              <tr key={group.rateBp}>
                <td>{percent(group.rateBp)}</td>
                <td className={styles.end}>{money(group.baseHt)}</td>
                <td className={styles.end}>{money(group.vat)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <dl className={styles.totalRows}>
        <dt>{t('invoices.totals.totalHt')}</dt>
        <dd>{show(totals?.totalHt ?? 0)}</dd>
        {flatRate ? (
          <>
            <dt>{t('invoices.totals.totalVat')}</dt>
            <dd className={styles.muted}>{t('invoices.totals.noVat')}</dd>
          </>
        ) : (
          <>
            <dt>{t('invoices.totals.totalVat')}</dt>
            <dd>{show(totals?.totalVat ?? 0)}</dd>
          </>
        )}
        <dt>{t('invoices.totals.totalTtc')}</dt>
        <dd>{show(totals?.totalTtc ?? 0)}</dd>
        {totals !== null && totals.stampDuty !== 0 && (
          <>
            <dt>{t('invoices.totals.stampDuty')}</dt>
            <dd>{money(totals.stampDuty)}</dd>
          </>
        )}
        {totals !== null && totals.withholding !== 0 && (
          <>
            <dt>{t('invoices.totals.withholding')}</dt>
            <dd>{money(0 - totals.withholding)}</dd>
          </>
        )}
        <dt className={styles.net}>{t('invoices.totals.netToPay')}</dt>
        <dd className={styles.net}>{show(totals?.netToPay ?? 0)}</dd>
      </dl>
    </div>
  )
}
