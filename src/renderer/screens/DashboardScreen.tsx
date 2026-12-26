import type { JSX } from 'react'
import type { InvoiceSummary } from '@shared/documents'
import { date, money } from '../format'
import { useQuery } from '../hooks'
import { useI18n } from '../i18n'
import { useRouter } from '../router'
import { Button, Card, EmptyState, ErrorBanner, PageHeader, ui } from '../ui'
import { KindBadge, StatusBadge } from './invoice/shared'
import invoiceStyles from './invoice/invoice.module.css'
import styles from './Dashboard.module.css'

function Stat({ label, value, hint, warning }: { label: string; value: string; hint?: string; warning?: boolean }): JSX.Element {
  return (
    <div className={warning === true ? `${styles.stat} ${styles.warning}` : styles.stat}>
      <span className={styles.statLabel}>{label}</span>
      <span className={styles.statValue}>{value}</span>
      {hint !== undefined && <span className={styles.statHint}>{hint}</span>}
    </div>
  )
}

/** A short list of documents; a row opens the document. */
function DocumentList({ rows, empty }: { rows: InvoiceSummary[]; empty: string }): JSX.Element {
  const { t } = useI18n()
  const { navigate } = useRouter()
  if (rows.length === 0) return <EmptyState message={empty} />
  return (
    <div className={ui.tableWrap}>
      <table className={`${ui.table} ${ui.clickable}`}>
        <thead>
          <tr>
            <th>{t('invoices.columns.number')}</th>
            <th>{t('invoices.columns.client')}</th>
            <th>{t('invoices.columns.date')}</th>
            <th className={ui.num}>{t('invoices.columns.netToPay')}</th>
            <th>{t('invoices.columns.status')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} onClick={() => navigate({ name: 'invoice', id: row.id })}>
              <td>
                <span className={invoiceStyles.badges}>
                  {row.numberText}
                  <KindBadge kind={row.kind} />
                </span>
              </td>
              <td>
                <bdi>{row.clientName ?? '—'}</bdi>
              </td>
              <td>{row.date === null ? '—' : date(row.date)}</td>
              <td className={ui.num}>{money(row.netToPay)}</td>
              <td>
                <StatusBadge doc={row} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Home screen: this month's and this year's figures, unpaid invoices, and the latest documents. */
export function DashboardScreen(): JSX.Element {
  const { t } = useI18n()
  const { navigate } = useRouter()
  const summary = useQuery('dashboard:summary')
  const data = summary.data

  return (
    <div className={ui.stack}>
      <PageHeader
        title={t('dashboard.title')}
        actions={
          <>
            <Button onClick={() => navigate({ name: 'newDeliveryNote' })}>{t('deliveryNotes.new')}</Button>
            <Button variant="primary" onClick={() => navigate({ name: 'newInvoice' })}>
              {t('invoices.new')}
            </Button>
          </>
        }
      />
      <ErrorBanner error={summary.error} />
      {data === undefined ? (
        summary.error === null && <div>{t('common.loading')}</div>
      ) : (
        <>
          <div className={styles.stats}>
            <Stat label={t('dashboard.revenueMonth')} value={money(data.revenueMonthHt)} hint={t('dashboard.revenueHint')} />
            <Stat
              label={t('dashboard.revenueYear', { year: String(data.year) })}
              value={money(data.revenueYearHt)}
              hint={t('dashboard.revenueHint')}
            />
            <Stat label={t('dashboard.invoices', { year: String(data.year) })} value={String(data.invoiceCount)} />
            <Stat label={t('dashboard.deliveryNotes', { year: String(data.year) })} value={String(data.deliveryNoteCount)} />
            <Stat
              label={t('dashboard.unpaid')}
              value={String(data.unpaidCount)}
              hint={t('dashboard.unpaidAmount', { amount: money(data.unpaidNetToPay) })}
              warning={data.unpaidCount > 0}
            />
          </div>
          <div className={styles.lists}>
            <Card title={t('dashboard.recent')}>
              <DocumentList rows={data.recentInvoices} empty={t('dashboard.noInvoices')} />
            </Card>
            <Card title={t('dashboard.oldestUnpaid')}>
              <DocumentList rows={data.oldestUnpaid} empty={t('dashboard.noUnpaid')} />
            </Card>
          </div>
        </>
      )}
    </div>
  )
}
