import { useState, type JSX } from 'react'
import type { DeliveryNote } from '@shared/documents'
import { call } from '../api'
import { date, displayQuantity } from '../format'
import { useQuery } from '../hooks'
import { useI18n } from '../i18n'
import { useRouter } from '../router'
import { Banner, Button, Card, Checkbox, ConfirmDialog, ErrorBanner, PageHeader, ui, useToast } from '../ui'
import { InvoiceEditorScreen } from './InvoiceEditorScreen'
import { PartyCards } from './invoice/shared'
import styles from './invoice/invoice.module.css'

/** The printable HTML of the note, shown in a sandboxed frame (no script runs). */
function Preview({ id, copy }: { id: number; copy: boolean }): JSX.Element {
  const { t } = useI18n()
  const html = useQuery('deliveryNotes:previewHtml', { id, copy })
  if (html.error !== null) return <ErrorBanner error={html.error} />
  if (html.data === undefined) return <div className={styles.muted}>{t('common.loading')}</div>
  return <iframe className={styles.previewFrame} sandbox="" srcDoc={html.data} title={t('invoiceView.preview')} />
}

/** One delivery note: the read-only view, or the editor of its invoice while "Modifier" is on. */
export function DeliveryNoteScreen({ id }: { id: number }): JSX.Element {
  const { t } = useI18n()
  const { navigate } = useRouter()
  const query = useQuery('deliveryNotes:get', { id })
  const note = query.data

  if (note === undefined || note === null) {
    const back = <Button onClick={() => navigate({ name: 'deliveryNotes' })}>{t('common.back')}</Button>
    return (
      <div className={ui.stack}>
        <PageHeader title={t('deliveryNoteView.title')} actions={back} />
        {query.error !== null ? (
          <ErrorBanner error={query.error} />
        ) : note === null ? (
          <Banner tone="error">{t('errors.notFound')}</Banner>
        ) : (
          <div>{t('common.loading')}</div>
        )}
      </div>
    )
  }
  return <DeliveryNoteView note={note} onInvoiceSaved={query.reload} />
}

function DeliveryNoteView({ note, onInvoiceSaved }: { note: DeliveryNote; onInvoiceSaved(): void }): JSX.Element {
  const { t } = useI18n()
  const { navigate } = useRouter()
  const { notify } = useToast()
  // The note mirrors its invoice: editing it edits the invoice, and deleting it needs the invoice's number status.
  const invoice = useQuery('invoices:get', { id: note.invoiceId })
  const [editing, setEditing] = useState(false)
  const [copy, setCopy] = useState(false)
  const [preview, setPreview] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const { invoiceId } = note

  if (editing && invoice.data !== undefined && invoice.data !== null) {
    return (
      <InvoiceEditorScreen
        document={invoice.data}
        onSaved={() => {
          setEditing(false)
          invoice.reload()
          onInvoiceSaved()
        }}
        onCancel={() => setEditing(false)}
      />
    )
  }

  async function run(action: () => Promise<void>): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (failure) {
      setError(failure)
    } finally {
      setBusy(false)
    }
  }

  const exportPdf = (): Promise<void> =>
    run(async () => {
      const path = await call('deliveryNotes:exportPdf', { id: note.id, copy })
      if (path !== null) notify(t('invoiceView.exported', { path }))
    })

  const remove = (): Promise<void> =>
    run(async () => {
      try {
        await call('deliveryNotes:delete', { id: note.id })
        notify(t('deliveryNoteView.deleted'))
        navigate({ name: 'deliveryNotes' })
      } finally {
        setDeleting(false)
      }
    })

  const deleteMessage = [
    t('deliveryNoteView.deleteMessage', { number: note.numberText, invoice: note.invoiceNumberText }),
    t(note.isLatestNumber ? 'deliveryNoteView.deleteNoteLatest' : 'deliveryNoteView.deleteNoteGap', { number: note.numberText })
  ]
  if (invoice.data !== undefined && invoice.data !== null) {
    const key = invoice.data.isLatestNumber ? 'deliveryNoteView.deleteInvoiceLatest' : 'deliveryNoteView.deleteInvoiceGap'
    deleteMessage.push(t(key, { number: note.invoiceNumberText }))
  }

  return (
    <div className={ui.stack}>
      <PageHeader
        title={t('deliveryNoteView.titleNumber', { number: note.numberText })}
        actions={
          <>
            <Button onClick={() => navigate({ name: 'deliveryNotes' })}>{t('common.back')}</Button>
            {!note.invoiceCancelled && (
              <>
                <Button variant="danger" disabled={busy} onClick={() => setDeleting(true)}>
                  {t('invoiceView.delete')}
                </Button>
                <Button disabled={busy || invoice.data === undefined || invoice.data === null} onClick={() => setEditing(true)}>
                  {t('invoiceView.edit')}
                </Button>
              </>
            )}
            <Button onClick={() => setPreview((value) => !value)}>
              {preview ? t('invoiceView.hidePreview') : t('invoiceView.preview')}
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => void exportPdf()}>
              {t('invoiceView.exportPdf')}
            </Button>
          </>
        }
      />

      <div className={ui.row}>
        <Checkbox label={t('invoiceView.duplicate')} checked={copy} onChange={setCopy} />
      </div>

      <ErrorBanner error={error ?? invoice.error} />

      <Banner tone="info">
        <div className={ui.row}>
          <span>{t('deliveryNoteView.invoice', { number: note.invoiceNumberText })}</span>
          <Button size="small" onClick={() => navigate({ name: 'invoice', id: invoiceId })}>
            {t('deliveryNoteView.openInvoice')}
          </Button>
        </div>
      </Banner>
      {note.invoiceCancelled && (
        <Banner tone="warning">
          {t('deliveryNoteView.invoiceCancelled', { number: note.invoiceNumberText })} {t('deliveryNoteView.locked')}
        </Banner>
      )}

      {preview && (
        <Card>
          <Preview id={note.id} copy={copy} />
        </Card>
      )}

      <Card>
        <dl className={styles.meta}>
          <div>
            <dt>{t('invoiceView.date')}</dt>
            <dd>{date(note.date)}</dd>
          </div>
        </dl>
      </Card>

      <PartyCards company={note.company} client={note.client} />

      <Card title={t('invoiceView.lines')}>
        <div className={ui.stack}>
          <div className={ui.tableWrap}>
            <table className={ui.table}>
              <thead>
                <tr>
                  <th className={ui.num}>{t('invoiceView.columns.position')}</th>
                  <th>{t('invoiceView.columns.description')}</th>
                  <th className={ui.num}>{t('invoiceView.columns.quantity')}</th>
                </tr>
              </thead>
              <tbody>
                {note.lines.map((line) => (
                  <tr key={line.position}>
                    <td className={ui.num}>{line.position}</td>
                    <td>{line.description}</td>
                    <td className={ui.num}>{displayQuantity(line.quantityThousandths)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <span className={styles.muted}>{t('deliveryNoteView.noPrices')}</span>
        </div>
      </Card>

      {deleting && (
        <ConfirmDialog
          title={t('invoices.deleteTitle', { number: note.numberText })}
          message={deleteMessage.join(' ')}
          confirmLabel={t('invoiceView.delete')}
          danger
          busy={busy}
          onConfirm={() => void remove()}
          onCancel={() => setDeleting(false)}
        />
      )}
    </div>
  )
}
