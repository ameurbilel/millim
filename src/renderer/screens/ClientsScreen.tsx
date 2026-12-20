import { useEffect, useState, type JSX } from 'react'
import type { Client } from '@shared/schemas'
import { useQuery } from '../hooks'
import { useI18n } from '../i18n'
import { Badge, Button, EmptyState, ErrorBanner, PageHeader, TextInput, ui } from '../ui'
import { ClientForm } from './ClientForm'
import styles from './ClientsScreen.module.css'

/** `value`, updated only once it has stopped changing for `delayMs` (search boxes). */
export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

/** The form being shown: none, a new client, or an existing one. */
type Editing = { client: Client | null } | null

export function ClientsScreen(): JSX.Element {
  const { t } = useI18n()
  const [search, setSearch] = useState('')
  const term = useDebouncedValue(search.trim())
  const clients = useQuery('clients:list', term === '' ? {} : { search: term })
  const [editing, setEditing] = useState<Editing>(null)

  let content: JSX.Element | null
  if (clients.data === undefined) {
    content = clients.error === null ? <EmptyState message={t('common.loading')} /> : null
  } else if (clients.data.length === 0) {
    content = <EmptyState message={term === '' ? t('clients.empty') : t('clients.noMatch', { search: term })} />
  } else {
    content = (
      <div className={ui.tableWrap}>
        <table className={`${ui.table} ${ui.clickable}`}>
          <thead>
            <tr>
              <th>{t('clients.columns.name')}</th>
              <th>{t('clients.columns.type')}</th>
              <th>{t('clients.columns.taxId')}</th>
              <th>{t('clients.columns.address')}</th>
              <th>{t('clients.columns.phone')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {clients.data.map((client) => {
              const address = client.address.replace(/\s*\n\s*/g, ', ')
              return (
                <tr key={client.id} onClick={() => setEditing({ client })}>
                  <td>{client.name}</td>
                  <td className={styles.nowrap}>{t(`clientTypes.${client.type}`)}</td>
                  <td className={styles.nowrap}>{client.taxId ?? ''}</td>
                  <td className={styles.ellipsis} title={address}>
                    {address}
                  </td>
                  <td className={styles.nowrap}>{client.phone ?? ''}</td>
                  <td>{client.withholdingAgent && <Badge tone="info">{t('clients.withholdingBadge')}</Badge>}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <>
      <PageHeader
        title={t('clients.title')}
        actions={
          <Button variant="primary" onClick={() => setEditing({ client: null })}>
            {t('clients.new')}
          </Button>
        }
      />
      <div className={styles.toolbar}>
        <TextInput
          type="search"
          className={styles.search}
          placeholder={t('clients.searchPlaceholder')}
          maxLength={100}
          aria-label={t('common.search')}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <ErrorBanner error={clients.error} />
      {content}
      {editing !== null && (
        <ClientForm
          client={editing.client}
          onClose={() => setEditing(null)}
          onChanged={() => {
            setEditing(null)
            clients.reload()
          }}
        />
      )}
    </>
  )
}
