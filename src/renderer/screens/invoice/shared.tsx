/** Pieces the invoice list, editor, read-only view, VAT report, delivery-note and quote screens share. */
import { useMemo, useState, type JSX } from 'react'
import { todayLocal } from '@shared/dates'
import type { ClientSnapshot, CompanySnapshot, InvoiceDocument, InvoiceListFilter, InvoiceSummary, QuoteAmounts } from '@shared/documents'
import type { VatGroup } from '@shared/invoice-calc'
import { call } from '../../api'
import { money, percent, date } from '../../format'
import { useQuery } from '../../hooks'
import { useI18n } from '../../i18n'
import { useRouter } from '../../router'
import { Badge, Card, ConfirmDialog, ui, useToast } from '../../ui'
import styles from './invoice.module.css'

/**
 * Confirms and deletes `doc`, saying whether its number goes back to the sequence (the
 * latest one) or leaves a gap. Opens the invoice list once deleted; a refusal goes to
 * `onFailed`.
 */
export function DeleteDocumentDialog({
  doc,
  onCancel,
  onFailed
}: {
  doc: InvoiceDocument
  onCancel(): void
  onFailed(error: unknown): void
}): JSX.Element {
  const { t } = useI18n()
  const { navigate } = useRouter()
  const { notify } = useToast()
  const [busy, setBusy] = useState(false)
  const number = doc.numberText ?? t('editor.titleDraft')
  let message: string
  if (doc.status === 'draft') message = t('invoices.deleteDraft')
  else message = t(doc.isLatestNumber ? 'invoices.deleteLatest' : 'invoices.deleteGap', { number })

  async function remove(): Promise<void> {
    setBusy(true)
    try {
      await call('invoices:delete', { id: doc.id })
      notify(t('invoices.deleted'))
      navigate({ name: 'invoices' })
    } catch (failure) {
      setBusy(false)
      onFailed(failure)
    }
  }

  return (
    <ConfirmDialog
      title={t('invoices.deleteTitle', { number })}
      message={message}
      confirmLabel={t('invoiceView.delete')}
      danger
      busy={busy}
      onConfirm={() => void remove()}
      onCancel={onCancel}
    />
  )
}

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
 * The current year and every year an invoice of `filter` belongs to (the year of its
 * date, creation year for a draft without one), newest first.
 */
export function useInvoiceYears(filter: InvoiceListFilter): number[] {
  const { data } = useQuery('invoices:list', filter)
  return useMemo(() => {
    const years = new Set([currentYear()])
    for (const row of data ?? []) years.add(Number((row.date ?? row.createdAt).slice(0, 4)))
    return [...years].sort((a, b) => b - a)
  }, [data])
}

type StatusFields = Pick<InvoiceSummary, 'kind' | 'status' | 'paidAt' | 'creditNoteId'>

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

/**
 * VAT per rate, the three totals, the stamp duty and the withholding (only when they
 * apply, task 5.4) and the net to pay. Every figure comes from `calcDocument` or from
 * the stored amounts: nothing is added up here. `null` shows dashes.
 */
export function TotalsPanel({
  totals,
  noVat,
  withoutHt = false
}: {
  totals: Totals | null
  noVat: boolean
  /** Client not subject to VAT: the total is labelled without "HT". */
  withoutHt?: boolean
}): JSX.Element {
  const { t } = useI18n()
  const show = (value: number): string => (totals === null ? '—' : money(value))
  return (
    <div className={styles.totals}>
      {!noVat && totals !== null && <VatGroupsTable groups={totals.vatGroups} />}
      <dl className={styles.totalRows}>
        <dt>{withoutHt ? t('invoices.noVatLabels.total') : t('invoices.totals.totalHt')}</dt>
        <dd>{show(totals?.totalHt ?? 0)}</dd>
        {noVat ? (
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

/** Base and VAT per rate; nothing when there is no group. */
function VatGroupsTable({ groups }: { groups: VatGroup[] }): JSX.Element | null {
  const { t } = useI18n()
  if (groups.length === 0) return null
  return (
    <table className={styles.vatTable}>
      <thead>
        <tr>
          <th>{t('invoices.totals.rate')}</th>
          <th className={styles.end}>{t('invoices.totals.base')}</th>
          <th className={styles.end}>{t('invoices.totals.vat')}</th>
        </tr>
      </thead>
      <tbody>
        {groups.map((group) => (
          <tr key={group.rateBp}>
            <td>{percent(group.rateBp)}</td>
            <td className={styles.end}>{money(group.baseHt)}</td>
            <td className={styles.end}>{money(group.vat)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/**
 * A quote's totals: VAT per rate, Total HT, Total TVA and Total TTC when it charges VAT,
 * a single Total otherwise. No stamp duty, no withholding: the total due is the TTC.
 * Every figure comes from `calcInvoice` or the stored amounts. `null` shows dashes.
 */
export function QuoteTotalsPanel({
  totals,
  chargesVat
}: {
  totals: (QuoteAmounts & { vatGroups: VatGroup[] }) | null
  chargesVat: boolean
}): JSX.Element {
  const { t } = useI18n()
  const show = (value: number): string => (totals === null ? '—' : money(value))
  return (
    <div className={styles.totals}>
      {chargesVat && totals !== null && <VatGroupsTable groups={totals.vatGroups} />}
      <dl className={styles.totalRows}>
        {chargesVat ? (
          <>
            <dt>{t('invoices.totals.totalHt')}</dt>
            <dd>{show(totals?.totalHt ?? 0)}</dd>
            <dt>{t('invoices.totals.totalVat')}</dt>
            <dd>{show(totals?.totalVat ?? 0)}</dd>
            <dt className={styles.net}>{t('invoices.totals.totalTtc')}</dt>
            <dd className={styles.net}>{show(totals?.totalTtc ?? 0)}</dd>
          </>
        ) : (
          <>
            <dt className={styles.net}>{t('invoices.noVatLabels.total')}</dt>
            <dd className={styles.net}>{show(totals?.totalTtc ?? 0)}</dd>
          </>
        )}
      </dl>
    </div>
  )
}

/** The supplier and client cards of a document, as printed on it. */
export function PartyCards({ company, client }: { company: CompanySnapshot | null; client: ClientSnapshot | null }): JSX.Element {
  const { t } = useI18n()
  return (
    <div className={ui.grid2}>
      <Card title={t('invoiceView.supplier')}>
        {company === null ? (
          <span className={styles.muted}>—</span>
        ) : (
          <>
            <p className={styles.partyName}>
              <bdi>{company.legalName}</bdi>
            </p>
            <dl className={styles.party}>
              <dt>{t('invoiceView.taxId')}</dt>
              <dd>
                <bdi>{company.taxId}</bdi>
              </dd>
              <dt>{t('invoiceView.address')}</dt>
              <dd>
                <bdi>{company.address}</bdi>
              </dd>
              {company.phone !== null && (
                <>
                  <dt>{t('invoiceView.phone')}</dt>
                  <dd>
                    <bdi>{company.phone}</bdi>
                  </dd>
                </>
              )}
              {company.email !== null && (
                <>
                  <dt>{t('invoiceView.email')}</dt>
                  <dd>
                    <bdi>{company.email}</bdi>
                  </dd>
                </>
              )}
              {company.rib !== null && (
                <>
                  <dt>{t('invoiceView.rib')}</dt>
                  <dd>
                    <bdi>{company.rib}</bdi>
                  </dd>
                </>
              )}
              <dt>{t('invoiceView.vatRegime')}</dt>
              <dd>{t(`vatRegimes.${company.vatRegime}`)}</dd>
            </dl>
          </>
        )}
      </Card>
      <Card title={t('invoiceView.client')}>
        {client === null ? (
          <span className={styles.muted}>—</span>
        ) : (
          <>
            <p className={styles.partyName}>
              <bdi>{client.name}</bdi>
            </p>
            <dl className={styles.party}>
              <dt>{t('invoiceView.clientType')}</dt>
              <dd>{t(`clientTypes.${client.type}`)}</dd>
              {client.taxId !== null && (
                <>
                  <dt>{t('invoiceView.taxId')}</dt>
                  <dd>
                    <bdi>{client.taxId}</bdi>
                  </dd>
                </>
              )}
              <dt>{t('invoiceView.address')}</dt>
              <dd>
                <bdi>{client.address}</bdi>
              </dd>
              {client.phone !== null && (
                <>
                  <dt>{t('invoiceView.phone')}</dt>
                  <dd>
                    <bdi>{client.phone}</bdi>
                  </dd>
                </>
              )}
              {client.email !== null && (
                <>
                  <dt>{t('invoiceView.email')}</dt>
                  <dd>{client.email}</dd>
                </>
              )}
              {client.withholdingAgent && (
                <>
                  <dt>{t('invoiceView.withholding')}</dt>
                  <dd>{t('invoiceView.withholdingAgent')}</dd>
                </>
              )}
            </dl>
          </>
        )}
      </Card>
    </div>
  )
}
