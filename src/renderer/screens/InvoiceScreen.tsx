import { useState, type JSX } from 'react'
import type { InvoiceDocument } from '@shared/documents'
import { useQuery } from '../hooks'
import { useI18n } from '../i18n'
import { useRouter } from '../router'
import { Banner, Button, ErrorBanner, PageHeader, ui } from '../ui'
import { InvoiceEditorScreen } from './InvoiceEditorScreen'
import { IssuedView } from './invoice/IssuedView'

/**
 * One document: the read-only view, or the editor while "Modifier" is on (and always
 * for an unnumbered draft left by an older version).
 */
export function InvoiceScreen({ id }: { id: number }): JSX.Element {
  const { t } = useI18n()
  const { navigate } = useRouter()
  const query = useQuery('invoices:get', { id })
  // The document a save or a payment returned, newer than the loaded one.
  const [current, setCurrent] = useState<InvoiceDocument | null>(null)
  const [editing, setEditing] = useState(false)
  const doc = current ?? query.data

  if (doc === undefined || doc === null) {
    const back = <Button onClick={() => navigate({ name: 'invoices' })}>{t('common.back')}</Button>
    return (
      <div className={ui.stack}>
        <PageHeader title={t('invoiceView.title')} actions={back} />
        {query.error !== null ? (
          <ErrorBanner error={query.error} />
        ) : doc === null ? (
          <Banner tone="error">{t('errors.notFound')}</Banner>
        ) : (
          <div>{t('common.loading')}</div>
        )}
      </div>
    )
  }
  if (doc.status === 'draft' || editing) {
    return (
      <InvoiceEditorScreen
        document={doc}
        onSaved={(saved) => {
          setCurrent(saved)
          setEditing(false)
        }}
        onCancel={doc.status === 'draft' ? undefined : () => setEditing(false)}
      />
    )
  }
  return <IssuedView doc={doc} onChange={setCurrent} onEdit={() => setEditing(true)} />
}
