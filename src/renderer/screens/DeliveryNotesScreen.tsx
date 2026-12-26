import { useMemo, useState, type JSX } from 'react'
import type { DeliveryNoteListFilter } from '@shared/documents'
import { date } from '../format'
import { useQuery } from '../hooks'
import { useI18n } from '../i18n'
import { useRouter } from '../router'
import { Badge, Button, EmptyState, ErrorBanner, Field, PageHeader, Select, TextInput, ui } from '../ui'
import { currentYear } from './invoice/shared'
import styles from './invoice/invoice.module.css'

/** Delivery-note list with its year and search filters. */
export function DeliveryNotesScreen(): JSX.Element {
  const { t } = useI18n()
  const { navigate } = useRouter()
  const [year, setYear] = useState<number | null>(currentYear)
  const [search, setSearch] = useState('')

  // The years to offer come from the unfiltered list: the filtered one only holds the chosen year.
  const all = useQuery('deliveryNotes:list', {})
  const years = useMemo(() => {
    const found = new Set([currentYear()])
    for (const row of all.data ?? []) found.add(Number(row.date.slice(0, 4)))
    return [...found].sort((a, b) => b - a)
  }, [all.data])

  const filter: DeliveryNoteListFilter = {}
  if (year !== null) filter.year = year
  if (search.trim() !== '') filter.search = search.trim()
  const list = useQuery('deliveryNotes:list', filter)

  return (
    <div className={ui.stack}>
      <PageHeader
        title={t('deliveryNotes.title')}
        actions={
          <Button variant="primary" onClick={() => navigate({ name: 'newDeliveryNote' })}>
            {t('deliveryNotes.new')}
          </Button>
        }
      />
      <div className={styles.filters}>
        <Field label={t('invoices.filters.year')}>
          {(id) => (
            <Select id={id} value={year ?? ''} onChange={(event) => setYear(event.target.value === '' ? null : Number(event.target.value))}>
              <option value="">{t('invoices.filters.allYears')}</option>
              {years.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('common.search')}>
          {(id) => (
            <TextInput
              id={id}
              type="search"
              maxLength={100}
              placeholder={t('deliveryNotes.searchPlaceholder')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          )}
        </Field>
      </div>

      <ErrorBanner error={list.error} />

      {list.data !== undefined && list.data.length === 0 ? (
        <EmptyState message={t('deliveryNotes.empty')} />
      ) : (
        <div className={ui.tableWrap}>
          <table className={`${ui.table} ${ui.clickable}`}>
            <thead>
              <tr>
                <th>{t('deliveryNotes.columns.number')}</th>
                <th>{t('deliveryNotes.columns.date')}</th>
                <th>{t('deliveryNotes.columns.client')}</th>
                <th>{t('deliveryNotes.columns.invoice')}</th>
              </tr>
            </thead>
            <tbody>
              {(list.data ?? []).map((row) => (
                <tr key={row.id} onClick={() => navigate({ name: 'deliveryNote', id: row.id })}>
                  <td>{row.numberText}</td>
                  <td>{date(row.date)}</td>
                  <td>{row.clientName}</td>
                  <td>
                    <span className={styles.badges}>
                      {row.invoiceNumberText}
                      {row.invoiceCancelled && <Badge tone="danger">{t('deliveryNotes.invoiceCancelled')}</Badge>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
