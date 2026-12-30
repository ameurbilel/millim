import { useState, type JSX } from 'react'
import type { Quote } from '@shared/documents'
import { call } from '../api'
import { date, displayQuantity, money } from '../format'
import { useQuery } from '../hooks'
import { useI18n } from '../i18n'
import { useRouter } from '../router'
import { Banner, Button, Card, ConfirmDialog, ErrorBanner, PageHeader, ui, useToast } from '../ui'
import { InvoiceEditorScreen } from './InvoiceEditorScreen'
import { PartyCards, QuoteTotalsPanel } from './invoice/shared'
import styles from './invoice/invoice.module.css'

/** The printable HTML of the quote, shown in a sandboxed frame (no script runs). */
function Preview({ id }: { id: number }): JSX.Element {
  const { t } = useI18n()
  const html = useQuery('quotes:previewHtml', { id })
  if (html.error !== null) return <ErrorBanner error={html.error} />
  if (html.data === undefined) return <div className={styles.muted}>{t('common.loading')}</div>
  return <iframe className={styles.previewFrame} sandbox="" srcDoc={html.data} title={t('invoiceView.preview')} />
}

/** One quote: the read-only view, or the editor while "Modifier" is on. */
export function QuoteScreen({ id }: { id: number }): JSX.Element {
  const { t } = useI18n()
  const { navigate } = useRouter()
  const query = useQuery('quotes:get', { id })
  // The quote a save returned, newer than the loaded one.
  const [current, setCurrent] = useState<Quote | null>(null)
  const [editing, setEditing] = useState(false)
  const quote = current ?? query.data

  if (quote === undefined || quote === null) {
    const back = <Button onClick={() => navigate({ name: 'quotes' })}>{t('common.back')}</Button>
    return (
      <div className={ui.stack}>
        <PageHeader title={t('quoteView.title')} actions={back} />
        {query.error !== null ? (
          <ErrorBanner error={query.error} />
        ) : quote === null ? (
          <Banner tone="error">{t('errors.notFound')}</Banner>
        ) : (
          <div>{t('common.loading')}</div>
        )}
      </div>
    )
  }
  if (editing) {
    return (
      <InvoiceEditorScreen
        mode="quote"
        quote={quote}
        onQuoteSaved={(saved) => {
          setCurrent(saved)
          setEditing(false)
        }}
        onCancel={() => setEditing(false)}
      />
    )
  }
  return <QuoteView quote={quote} onEdit={() => setEditing(true)} />
}

function QuoteView({ quote, onEdit }: { quote: Quote; onEdit(): void }): JSX.Element {
  const { t } = useI18n()
  const { navigate } = useRouter()
  const { notify } = useToast()
  const [preview, setPreview] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const vatNotChargedForClient = quote.vatRegime === 'real' && !quote.client.vatRegistered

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
      const path = await call('quotes:exportPdf', { id: quote.id })
      if (path !== null) notify(t('invoiceView.exported', { path }))
    })

  const remove = (): Promise<void> =>
    run(async () => {
      try {
        await call('quotes:delete', { id: quote.id })
        notify(t('quoteView.deleted', { number: quote.numberText }))
        navigate({ name: 'quotes' })
      } finally {
        setDeleting(false)
      }
    })

  return (
    <div className={ui.stack}>
      <PageHeader
        title={t('quoteView.titleNumber', { number: quote.numberText })}
        actions={
          <>
            <Button onClick={() => navigate({ name: 'quotes' })}>{t('common.back')}</Button>
            <Button variant="danger" disabled={busy} onClick={() => setDeleting(true)}>
              {t('invoiceView.delete')}
            </Button>
            <Button disabled={busy} onClick={onEdit}>
              {t('invoiceView.edit')}
            </Button>
            <Button onClick={() => setPreview((value) => !value)}>
              {preview ? t('invoiceView.hidePreview') : t('invoiceView.preview')}
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => void exportPdf()}>
              {t('invoiceView.exportPdf')}
            </Button>
          </>
        }
      />

      <ErrorBanner error={error} />
      {vatNotChargedForClient && <Banner tone="warning">{t('invoices.vatNotChargedWarning')}</Banner>}

      {preview && (
        <Card>
          <Preview id={quote.id} />
        </Card>
      )}

      <Card>
        <dl className={styles.meta}>
          <div>
            <dt>{t('invoiceView.date')}</dt>
            <dd>{date(quote.date)}</dd>
          </div>
        </dl>
      </Card>

      <PartyCards company={quote.company} client={quote.client} />

      <Card title={t('invoiceView.lines')}>
        <div className={ui.tableWrap}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th>{t('quotes.columns.article')}</th>
                <th className={ui.num}>{t('quotes.columns.quantity')}</th>
                <th className={ui.num}>{t(quote.chargesVat ? 'quotes.columns.unitPriceHt' : 'quotes.columns.unitPrice')}</th>
                <th className={ui.num}>{t(quote.chargesVat ? 'quotes.columns.totalHt' : 'quotes.columns.total')}</th>
              </tr>
            </thead>
            <tbody>
              {quote.lines.map((line) => (
                <tr key={line.position}>
                  <td>{line.description}</td>
                  <td className={ui.num}>{displayQuantity(line.quantityThousandths)}</td>
                  <td className={ui.num}>{money(line.unitPriceMillimes)}</td>
                  <td className={ui.num}>{money(line.lineTotalHt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className={styles.linesFooter}>
          <span />
          <QuoteTotalsPanel totals={{ ...quote.amounts, vatGroups: quote.vatGroups }} chargesVat={quote.chargesVat} />
        </div>
      </Card>

      {deleting && (
        <ConfirmDialog
          title={t('invoices.deleteTitle', { number: quote.numberText })}
          message={t(quote.isLatestNumber ? 'quoteView.deleteLatest' : 'quoteView.deleteGap', { number: quote.numberText })}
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
