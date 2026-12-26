import { useState, type JSX } from 'react'
import { todayLocal } from '@shared/dates'
import type { InvoiceDocument } from '@shared/documents'
import { call } from '../../api'
import { date, displayQuantity, money, percent } from '../../format'
import { useQuery } from '../../hooks'
import { useI18n } from '../../i18n'
import { useRouter } from '../../router'
import { Badge, Banner, Button, Card, Checkbox, ConfirmDialog, ErrorBanner, PageHeader, TextInput, ui, useToast } from '../../ui'
import { DeleteDocumentDialog, DueDate, KindBadge, StatusBadge, TotalsPanel } from './shared'
import styles from './invoice.module.css'

/** The printable HTML of the document, shown in a sandboxed frame (no script runs). */
function Preview({ id, copy }: { id: number; copy: boolean }): JSX.Element {
  const { t } = useI18n()
  const html = useQuery('invoices:previewHtml', { id, copy })
  if (html.error !== null) return <ErrorBanner error={html.error} />
  if (html.data === undefined) return <div className={styles.muted}>{t('common.loading')}</div>
  return <iframe className={styles.previewFrame} sandbox="" srcDoc={html.data} title={t('invoiceView.preview')} />
}

/**
 * An issued invoice or credit note, read-only: it can be marked paid, previewed,
 * exported to PDF, and an invoice can be cancelled by a credit note (task 7.2).
 */
export function IssuedView({
  doc,
  onChange,
  onEdit
}: {
  doc: InvoiceDocument
  onChange(document: InvoiceDocument): void
  /** Opens the editor on this invoice. */
  onEdit(): void
}): JSX.Element {
  const { t } = useI18n()
  const { navigate } = useRouter()
  const { notify } = useToast()
  const [paidAt, setPaidAt] = useState(todayLocal)
  const [copy, setCopy] = useState(false)
  const [preview, setPreview] = useState(false)
  const [confirmCredit, setConfirmCredit] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const isInvoice = doc.kind === 'invoice'
  const { originalInvoiceId, creditNoteId } = doc
  // A credit note mirrors its invoice: the invoice it cancels is locked until it is deleted.
  const credited = isInvoice && creditNoteId !== null
  const vatNotChargedForClient = doc.vatRegime === 'real' && doc.client?.vatRegistered === false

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

  const setPaid = (value: string | null): Promise<void> =>
    run(async () => {
      onChange(await call('invoices:setPaid', { id: doc.id, paidAt: value }))
      notify(t(value === null ? 'invoiceView.markedUnpaid' : 'invoices.markedPaid'))
    })

  const createCreditNote = (): Promise<void> =>
    run(async () => {
      try {
        const credit = await call('invoices:createCreditNote', { id: doc.id })
        notify(t('invoiceView.creditNoteCreated', { number: credit.numberText ?? '' }))
        navigate({ name: 'invoice', id: credit.id })
      } finally {
        setConfirmCredit(false)
      }
    })

  const exportPdf = (): Promise<void> =>
    run(async () => {
      const path = await call('invoices:exportPdf', { id: doc.id, copy })
      if (path !== null) notify(t('invoiceView.exported', { path }))
    })

  const title = t(isInvoice ? 'invoiceView.titleInvoice' : 'invoiceView.titleCreditNote', { number: doc.numberText ?? '' })

  return (
    <div className={ui.stack}>
      <PageHeader
        title={title}
        actions={
          <>
            <Button onClick={() => navigate({ name: 'invoices' })}>{t('common.back')}</Button>
            {!credited && (
              <Button variant="danger" disabled={busy} onClick={() => setDeleting(true)}>
                {t('invoiceView.delete')}
              </Button>
            )}
            {isInvoice && !credited && (
              <Button disabled={busy} onClick={onEdit}>
                {t('invoiceView.edit')}
              </Button>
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
        <span className={styles.badges}>
          <KindBadge kind={doc.kind} />
          <StatusBadge doc={doc} />
        </span>
        <Checkbox label={t('invoiceView.duplicate')} checked={copy} onChange={setCopy} />
      </div>

      <ErrorBanner error={error} />
      {vatNotChargedForClient && <Banner tone="warning">{t('invoices.vatNotChargedWarning')}</Banner>}

      {originalInvoiceId !== null && (
        <Banner tone="info">
          <div className={ui.row}>
            <span>
              {t('invoiceView.cancelsInvoice', {
                number: doc.originalNumberText ?? '',
                date: date(doc.originalIssueDate)
              })}
            </span>
            <Button size="small" onClick={() => navigate({ name: 'invoice', id: originalInvoiceId })}>
              {t('invoiceView.openOriginal')}
            </Button>
          </div>
        </Banner>
      )}
      {creditNoteId !== null && (
        <Banner tone="warning">
          <div className={ui.row}>
            <span>
              {t('invoiceView.cancelledBy', { number: doc.creditNoteNumberText ?? '' })} {t('invoiceView.creditedLocked')}
            </span>
            <Button size="small" onClick={() => navigate({ name: 'invoice', id: creditNoteId })}>
              {t('invoiceView.openCreditNote')}
            </Button>
          </div>
        </Banner>
      )}

      {preview && (
        <Card>
          <Preview id={doc.id} copy={copy} />
        </Card>
      )}

      <Card>
        <dl className={styles.meta}>
          <div>
            <dt>{t('invoiceView.operationDate')}</dt>
            <dd>{doc.operationDate === null ? '—' : date(doc.operationDate)}</dd>
          </div>
          <div>
            <dt>{t('invoiceView.issueDate')}</dt>
            <dd>{doc.issueDate === null ? '—' : date(doc.issueDate)}</dd>
          </div>
          <div>
            <dt>{t('invoiceView.dueDate')}</dt>
            <dd>
              <DueDate doc={doc} />
            </dd>
          </div>
          <div>
            <dt>{t('invoiceView.paymentMethod')}</dt>
            <dd>{doc.paymentMethod === null ? '—' : t(`paymentMethods.${doc.paymentMethod}`)}</dd>
          </div>
        </dl>
      </Card>

      {isInvoice && (doc.creditNoteId === null || doc.paidAt !== null) && (
        <Card title={t('invoiceView.payment')}>
          {doc.paidAt === null ? (
            <div className={styles.payment}>
              <TextInput
                type="date"
                className={styles.dateInput}
                aria-label={t('invoiceView.paidOn')}
                value={paidAt}
                onChange={(event) => setPaidAt(event.target.value)}
              />
              <Button disabled={busy || paidAt === ''} onClick={() => void setPaid(paidAt)}>
                {t('invoices.markPaid')}
              </Button>
            </div>
          ) : (
            <div className={styles.payment}>
              <Badge tone="success">{t('invoices.status.paid', { date: date(doc.paidAt) })}</Badge>
              <Button disabled={busy} onClick={() => void setPaid(null)}>
                {t('invoiceView.markUnpaid')}
              </Button>
            </div>
          )}
        </Card>
      )}

      <div className={ui.grid2}>
        <Card title={t('invoiceView.supplier')}>
          {doc.company === null ? (
            <span className={styles.muted}>—</span>
          ) : (
            <>
              <p className={styles.partyName}>{doc.company.legalName}</p>
              <dl className={styles.party}>
                <dt>{t('invoiceView.taxId')}</dt>
                <dd>{doc.company.taxId}</dd>
                <dt>{t('invoiceView.address')}</dt>
                <dd>{doc.company.address}</dd>
                {doc.company.phone !== null && (
                  <>
                    <dt>{t('invoiceView.phone')}</dt>
                    <dd>{doc.company.phone}</dd>
                  </>
                )}
                {doc.company.email !== null && (
                  <>
                    <dt>{t('invoiceView.email')}</dt>
                    <dd>{doc.company.email}</dd>
                  </>
                )}
                {doc.company.rib !== null && (
                  <>
                    <dt>{t('invoiceView.rib')}</dt>
                    <dd>{doc.company.rib}</dd>
                  </>
                )}
                <dt>{t('invoiceView.vatRegime')}</dt>
                <dd>{t(`vatRegimes.${doc.company.vatRegime}`)}</dd>
              </dl>
            </>
          )}
        </Card>
        <Card title={t('invoiceView.client')}>
          {doc.client === null ? (
            <span className={styles.muted}>—</span>
          ) : (
            <>
              <p className={styles.partyName}>{doc.client.name}</p>
              <dl className={styles.party}>
                <dt>{t('invoiceView.clientType')}</dt>
                <dd>{t(`clientTypes.${doc.client.type}`)}</dd>
                {doc.client.taxId !== null && (
                  <>
                    <dt>{t('invoiceView.taxId')}</dt>
                    <dd>{doc.client.taxId}</dd>
                  </>
                )}
                <dt>{t('invoiceView.address')}</dt>
                <dd>{doc.client.address}</dd>
                {doc.client.phone !== null && (
                  <>
                    <dt>{t('invoiceView.phone')}</dt>
                    <dd>{doc.client.phone}</dd>
                  </>
                )}
                {doc.client.email !== null && (
                  <>
                    <dt>{t('invoiceView.email')}</dt>
                    <dd>{doc.client.email}</dd>
                  </>
                )}
                {doc.client.withholdingAgent && (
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

      <Card title={t('invoiceView.lines')}>
        <div className={ui.tableWrap}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th>{t('invoiceView.columns.position')}</th>
                <th>{t('invoiceView.columns.description')}</th>
                <th className={ui.num}>{t('invoiceView.columns.quantity')}</th>
                <th className={ui.num}>{t('invoiceView.columns.unitPrice')}</th>
                <th className={ui.num}>{t('invoiceView.columns.discount')}</th>
                <th className={ui.num}>{t('invoiceView.columns.vatRate')}</th>
                <th className={ui.num}>{t('invoiceView.columns.total')}</th>
              </tr>
            </thead>
            <tbody>
              {doc.lines.map((line) => (
                <tr key={line.position}>
                  <td>{line.position}</td>
                  <td>{line.description}</td>
                  <td className={ui.num}>{displayQuantity(line.quantityThousandths)}</td>
                  <td className={ui.num}>{money(line.unitPriceMillimes)}</td>
                  <td className={ui.num}>{line.discountBp === 0 ? '—' : percent(line.discountBp)}</td>
                  <td className={ui.num}>{line.vatRateBp === null ? t('invoices.totals.noVat') : percent(line.vatRateBp)}</td>
                  <td className={ui.num}>{money(line.lineTotalHt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className={styles.linesFooter}>
          <span />
          <TotalsPanel totals={{ ...doc.amounts, vatGroups: doc.vatGroups }} noVat={!doc.chargesVat} />
        </div>
      </Card>

      {isInvoice && doc.creditNoteId === null && (
        <div className={styles.actions}>
          <Button variant="danger" disabled={busy} onClick={() => setConfirmCredit(true)}>
            {t('invoiceView.createCreditNote')}
          </Button>
        </div>
      )}

      {deleting && (
        <DeleteDocumentDialog
          doc={doc}
          onCancel={() => setDeleting(false)}
          onFailed={(failure) => {
            setDeleting(false)
            setError(failure)
          }}
        />
      )}
      {confirmCredit && (
        <ConfirmDialog
          title={t('invoiceView.confirmCreditTitle')}
          message={t('invoiceView.confirmCreditMessage', { number: doc.numberText ?? '' })}
          confirmLabel={t('invoiceView.createCreditNote')}
          danger
          busy={busy}
          onConfirm={() => void createCreditNote()}
          onCancel={() => setConfirmCredit(false)}
        />
      )}
    </div>
  )
}
