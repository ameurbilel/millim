import { useState, type JSX } from 'react'
import type { VatSummaryPeriod } from '@shared/reports'
import { call } from '../api'
import { money, percent } from '../format'
import { useQuery } from '../hooks'
import { useI18n } from '../i18n'
import { Banner, Button, EmptyState, ErrorBanner, Field, PageHeader, Select, errorMessage, ui, useToast } from '../ui'
import { currentYear, useInvoiceYears } from './invoice/shared'
import styles from './invoice/invoice.module.css'

type PeriodRowsProps = { period: VatSummaryPeriod; label: string; totalLabel: string; className: string | undefined }

/** Base and VAT per rate, then the untaxed base when there is one, then the period total. */
function PeriodRows({ period, label, totalLabel, className }: PeriodRowsProps): JSX.Element {
  const { t } = useI18n()
  return (
    <>
      {period.groups.map((group, index) => (
        <tr key={group.rateBp}>
          <td>{index === 0 ? label : ''}</td>
          <td>{percent(group.rateBp)}</td>
          <td className={ui.num}>{money(group.baseHt)}</td>
          <td className={ui.num}>{money(group.vat)}</td>
          <td />
        </tr>
      ))}
      {period.untaxedHt !== 0 && (
        <tr>
          <td>{period.groups.length === 0 ? label : ''}</td>
          <td>{t('reports.untaxed')}</td>
          <td className={ui.num}>{money(period.untaxedHt)}</td>
          <td className={ui.num}>{money(0)}</td>
          <td />
        </tr>
      )}
      <tr className={className}>
        <td>{totalLabel}</td>
        <td>{t('reports.documents', { count: period.documentCount })}</td>
        <td className={ui.num}>{money(period.totalHt)}</td>
        <td className={ui.num}>{money(period.totalVat)}</td>
        <td className={ui.num}>{money(period.totalTtc)}</td>
      </tr>
    </>
  )
}

/** Monthly VAT summary of the issued documents and its CSV export (task 7.3). */
export function VatReportScreen(): JSX.Element {
  const { t } = useI18n()
  const { notify } = useToast()
  const [year, setYear] = useState(currentYear)
  const [exporting, setExporting] = useState(false)
  const years = useInvoiceYears({ status: 'issued' })
  const summary = useQuery('reports:vatSummary', { year })

  async function exportCsv(): Promise<void> {
    setExporting(true)
    try {
      const path = await call('reports:exportVatCsv', { year })
      if (path !== null) notify(t('reports.exported', { path }))
    } catch (error) {
      notify(errorMessage(error, t), 'error')
    } finally {
      setExporting(false)
    }
  }

  const monthLabel = (period: string): string => `${t(`reports.months.${period.slice(5, 7)}`)} ${period.slice(0, 4)}`

  return (
    <div className={ui.stack}>
      <PageHeader
        title={t('reports.title')}
        actions={
          <Button variant="primary" disabled={exporting} onClick={() => void exportCsv()}>
            {t('reports.exportCsv')}
          </Button>
        }
      />
      <div className={ui.row}>
        <Field label={t('reports.year')}>
          {(id) => (
            <Select id={id} value={year} onChange={(event) => setYear(Number(event.target.value))}>
              {years.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <Banner tone="info">{t('reports.explanation')}</Banner>
      <ErrorBanner error={summary.error} />

      {summary.data !== undefined &&
        (summary.data.months.length === 0 ? (
          <EmptyState message={t('reports.empty', { year: summary.data.year })} />
        ) : (
          <div className={ui.tableWrap}>
            <table className={ui.table}>
              <thead>
                <tr>
                  <th>{t('reports.columns.period')}</th>
                  <th>{t('reports.columns.rate')}</th>
                  <th className={ui.num}>{t('reports.columns.base')}</th>
                  <th className={ui.num}>{t('reports.columns.vat')}</th>
                  <th className={ui.num}>{t('reports.columns.ttc')}</th>
                </tr>
              </thead>
              <tbody>
                {summary.data.months.map((month) => (
                  <PeriodRows
                    key={month.period}
                    period={month}
                    label={monthLabel(month.period)}
                    totalLabel={t('reports.monthTotal', { month: monthLabel(month.period) })}
                    className={styles.monthTotal}
                  />
                ))}
                <PeriodRows
                  period={summary.data.total}
                  label={t('reports.yearLabel', { year: summary.data.year })}
                  totalLabel={t('reports.yearTotal', { year: summary.data.year })}
                  className={styles.yearTotal}
                />
              </tbody>
            </table>
          </div>
        ))}
    </div>
  )
}
