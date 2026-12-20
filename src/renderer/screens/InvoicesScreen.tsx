import { useState, type JSX } from 'react'
import { todayLocal } from '@shared/dates'
import type { DocumentStatus, InvoiceListFilter } from '@shared/documents'
import type { DocumentKind } from '@shared/numbering'
import { call } from '../api'
import { date, money } from '../format'
import { useQuery } from '../hooks'
import { useI18n } from '../i18n'
import { useRouter } from '../router'
import { Badge, Button, Checkbox, EmptyState, ErrorBanner, Field, PageHeader, Select, TextInput, errorMessage, ui, useToast } from '../ui'
import { DueDate, KindBadge, StatusBadge, currentYear, isUnpaid, useInvoiceYears } from './invoice/shared'
import styles from './invoice/invoice.module.css'

/** Invoice list with its filters and the "mark as paid" shortcut (task 7.1). */
export function InvoicesScreen(): JSX.Element {
  const { t } = useI18n()
  const { navigate } = useRouter()
  const { notify } = useToast()
  const [year, setYear] = useState<number | null>(currentYear)
  const [status, setStatus] = useState<DocumentStatus | ''>('')
  const [kind, setKind] = useState<DocumentKind | ''>('')
  const [clientId, setClientId] = useState<number | null>(null)
  const [unpaid, setUnpaid] = useState(false)
  const [search, setSearch] = useState('')
  const [payingId, setPayingId] = useState<number | null>(null)

  const years = useInvoiceYears({})
  const clients = useQuery('clients:list', {})
  const filter: InvoiceListFilter = {}
  if (year !== null) filter.year = year
  if (status !== '') filter.status = status
  if (kind !== '') filter.kind = kind
  if (clientId !== null) filter.clientId = clientId
  if (unpaid) filter.unpaid = true
  if (search.trim() !== '') filter.search = search.trim()
  const list = useQuery('invoices:list', filter)

  async function markPaid(id: number): Promise<void> {
    setPayingId(id)
    try {
      await call('invoices:setPaid', { id, paidAt: todayLocal() })
      notify(t('invoices.markedPaid'))
      list.reload()
    } catch (error) {
      notify(errorMessage(error, t), 'error')
    } finally {
      setPayingId(null)
    }
  }

  return (
    <div className={ui.stack}>
      <PageHeader
        title={t('invoices.title')}
        actions={
          <Button variant="primary" onClick={() => navigate({ name: 'newInvoice' })}>
            {t('invoices.new')}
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
        <Field label={t('invoices.filters.status')}>
          {(id) => (
            <Select id={id} value={status} onChange={(event) => setStatus(event.target.value as DocumentStatus | '')}>
              <option value="">{t('common.all')}</option>
              <option value="draft">{t('invoices.filters.drafts')}</option>
              <option value="issued">{t('invoices.filters.issued')}</option>
            </Select>
          )}
        </Field>
        <Field label={t('invoices.filters.kind')}>
          {(id) => (
            <Select id={id} value={kind} onChange={(event) => setKind(event.target.value as DocumentKind | '')}>
              <option value="">{t('common.all')}</option>
              <option value="invoice">{t('invoices.kind.invoice')}</option>
              <option value="credit_note">{t('invoices.kind.credit_note')}</option>
            </Select>
          )}
        </Field>
        <Field label={t('invoices.filters.client')}>
          {(id) => (
            <Select id={id} value={clientId ?? ''} onChange={(event) => setClientId(event.target.value === '' ? null : Number(event.target.value))}>
              <option value="">{t('common.all')}</option>
              {(clients.data ?? []).map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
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
              placeholder={t('invoices.filters.searchPlaceholder')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          )}
        </Field>
        <div className={styles.checkboxCell}>
          <Checkbox label={t('invoices.filters.unpaidOnly')} checked={unpaid} onChange={setUnpaid} />
        </div>
      </div>

      <ErrorBanner error={list.error ?? clients.error} />

      {list.data !== undefined && list.data.length === 0 ? (
        <EmptyState message={t('invoices.empty')} />
      ) : (
        <div className={ui.tableWrap}>
          <table className={`${ui.table} ${ui.clickable}`}>
            <thead>
              <tr>
                <th>{t('invoices.columns.number')}</th>
                <th>{t('invoices.columns.client')}</th>
                <th>{t('invoices.columns.issueDate')}</th>
                <th>{t('invoices.columns.dueDate')}</th>
                <th className={ui.num}>{t('invoices.columns.totalTtc')}</th>
                <th className={ui.num}>{t('invoices.columns.netToPay')}</th>
                <th>{t('invoices.columns.status')}</th>
                <th>{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {(list.data ?? []).map((row) => (
                <tr key={row.id} onClick={() => navigate({ name: 'invoice', id: row.id })}>
                  <td>
                    <span className={styles.badges}>
                      {row.numberText ?? <Badge>{t('invoices.status.draft')}</Badge>}
                      <KindBadge kind={row.kind} />
                    </span>
                  </td>
                  <td>{row.clientName ?? <span className={styles.muted}>—</span>}</td>
                  <td>{row.issueDate === null ? <span className={styles.muted}>—</span> : date(row.issueDate)}</td>
                  <td>
                    <DueDate doc={row} />
                  </td>
                  <td className={ui.num}>{money(row.totalTtc)}</td>
                  <td className={ui.num}>{money(row.netToPay)}</td>
                  <td>
                    <StatusBadge doc={row} />
                  </td>
                  <td>
                    {isUnpaid(row) && (
                      <Button
                        size="small"
                        disabled={payingId === row.id}
                        onClick={(event) => {
                          event.stopPropagation()
                          void markPaid(row.id)
                        }}
                      >
                        {t('invoices.markPaid')}
                      </Button>
                    )}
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
