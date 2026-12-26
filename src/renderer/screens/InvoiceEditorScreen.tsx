import { useMemo, useState, type JSX } from 'react'
import { todayLocal } from '@shared/dates'
import { PAYMENT_METHODS, invoiceInputSchema, type InvoiceDocument, type InvoiceInput, type PaymentMethod } from '@shared/documents'
import { calcDocument, documentChargesVat, type DocumentTotals, type InvoiceLineInput } from '@shared/invoice-calc'
import { basisPointsToPercent } from '@shared/money'
import { call, fieldErrors } from '../api'
import { useAppData } from '../app-data'
import { money, parsePercent, parseQuantity, percent, quantity } from '../format'
import { useQuery } from '../hooks'
import { useI18n, type Translate } from '../i18n'
import { useRouter } from '../router'
import {
  Banner,
  Button,
  Card,
  Checkbox,
  ErrorBanner,
  Field,
  MoneyInput,
  PageHeader,
  Select,
  TextInput,
  ui,
  useToast
} from '../ui'
import { DeleteDocumentDialog, TotalsPanel } from './invoice/shared'
import styles from './invoice/invoice.module.css'

/** One line as typed: quantity and discount stay text until they parse. */
type LineForm = {
  key: number
  description: string
  quantity: string
  unitPrice: number | null
  discount: string
  vatRateBp: number | null
}

let lastLineKey = 0
const nextLineKey = (): number => ++lastLineKey

/** An empty discount means none. */
const parseDiscount = (text: string): number | null => (text.trim() === '' ? 0 : parsePercent(text))

/** Translated message per field name (last segment of the zod path); the raw message otherwise. */
const FIELD_MESSAGES: Record<string, string> = {
  clientId: 'editor.errors.client',
  date: 'editor.errors.date',
  paymentMethod: 'editor.errors.paymentMethod',
  lines: 'editor.errors.lines',
  description: 'editor.errors.description',
  quantityThousandths: 'editor.errors.quantity',
  unitPriceMillimes: 'editor.errors.unitPrice',
  discountBp: 'editor.errors.discount',
  vatRateBp: 'editor.errors.vatRate'
}

function translateErrors(errors: Record<string, string>, t: Translate): Record<string, string> {
  const translated: Record<string, string> = {}
  for (const [path, message] of Object.entries(errors)) {
    const key = FIELD_MESSAGES[path.split('.').at(-1) ?? '']
    translated[path] = key === undefined ? message : t(key)
  }
  return translated
}

type Props = {
  /** The invoice being edited; absent for a new invoice. */
  document?: InvoiceDocument
  /** Called with the saved document, so the parent can show it; a new invoice opens its own route otherwise. */
  onSaved?(document: InvoiceDocument): void
  /** Leaves the editor without saving; the list of the mode when absent. */
  onCancel?(): void
  /**
   * `deliveryNote`: a new delivery note, saved with `deliveryNotes:create`, which
   * creates its invoice from the same fields; the note opens once saved.
   */
  mode?: 'invoice' | 'deliveryNote'
}

/**
 * Invoice editor (tasks 5.1-5.4, 2.6): a new invoice or an existing one. Saving checks
 * every mandatory mention and numbers a new invoice at once. Totals come only from
 * `calcDocument`.
 */
export function InvoiceEditorScreen({ document, onSaved, onCancel, mode = 'invoice' }: Props): JSX.Element {
  const { t } = useI18n()
  const { navigate } = useRouter()
  const { notify } = useToast()
  const { company, settings } = useAppData()
  const flatRate = company?.vatRegime === 'flat_rate'
  const rates = settings.tax.vatRatesBp
  const blankLine = (): LineForm => ({
    key: nextLineKey(),
    description: '',
    quantity: '1',
    unitPrice: null,
    discount: '',
    vatRateBp: flatRate ? null : (rates[0] ?? null)
  })

  const clients = useQuery('clients:list', {})
  const products = useQuery('products:list', {})

  const id = document?.id ?? null
  const [clientId, setClientId] = useState<number | null>(document?.clientId ?? null)
  const [invoiceDate, setInvoiceDate] = useState(document?.date ?? todayLocal())
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | null>(document?.paymentMethod ?? null)
  const [applyStampDuty, setApplyStampDuty] = useState(document?.applyStampDuty ?? true)
  const stampConfigured = settings.tax.stampDutyMillimes !== null
  const [lines, setLines] = useState<LineForm[]>(() =>
    document === undefined || document.lines.length === 0
      ? [blankLine()]
      : document.lines.map((line) => ({
          key: nextLineKey(),
          description: line.description,
          quantity: quantity(line.quantityThousandths),
          unitPrice: line.unitPriceMillimes,
          discount: basisPointsToPercent(line.discountBp),
          vatRateBp: line.vatRateBp
        }))
  )
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const client = clients.data?.find((item) => item.id === clientId) ?? null
  /** No VAT for a flat-rate supplier or a client not subject to VAT; line rates are kept but not applied. */
  const chargesVat = documentChargesVat(company?.vatRegime ?? 'real', client?.vatRegistered ?? true)
  const vatNotChargedForClient = !flatRate && client !== null && !client.vatRegistered

  /** The calculable lines (in order) and their totals; the others wait until complete. */
  const calc = useMemo(() => {
    const inputs: { index: number; input: InvoiceLineInput }[] = []
    lines.forEach((line, index) => {
      const quantityThousandths = parseQuantity(line.quantity)
      const discountBp = parseDiscount(line.discount)
      const vatRateBp = chargesVat ? line.vatRateBp : null
      if (quantityThousandths === null || discountBp === null || line.unitPrice === null) return
      if (chargesVat && (vatRateBp === null || !rates.includes(vatRateBp))) return
      inputs.push({ index, input: { quantityThousandths, unitPriceMillimes: line.unitPrice, discountBp, vatRateBp } })
    })
    if (inputs.length === 0) return null
    let totals: DocumentTotals
    try {
      totals = calcDocument(
        inputs.map((item) => item.input),
        {
          chargesVat,
          tax: settings.tax,
          clientIsWithholdingAgent: client?.withholdingAgent ?? false,
          applyStampDuty
        }
      )
    } catch (failure) {
      // An amount too large to compute exactly: show dashes rather than a wrong figure.
      if (failure instanceof RangeError) return null
      throw failure
    }
    const lineTotals = new Map(inputs.map((item, position) => [item.index, totals.lines[position]?.totalHt ?? 0]))
    return { totals, lineTotals, partial: inputs.length < lines.length }
  }, [lines, chargesVat, rates, settings.tax, client, applyStampDuty])

  const updateLine = (key: number, patch: Partial<LineForm>): void =>
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)))

  /** The payload, checked with the same zod schema as the main process; `null` with field errors set. */
  function payload(): InvoiceInput | null {
    const data: InvoiceInput = {
      clientId,
      date: invoiceDate,
      paymentMethod,
      applyStampDuty,
      lines: lines.map((line) => ({
        description: line.description,
        quantityThousandths: parseQuantity(line.quantity) ?? Number.NaN,
        unitPriceMillimes: line.unitPrice ?? Number.NaN,
        discountBp: parseDiscount(line.discount) ?? Number.NaN,
        vatRateBp: flatRate ? null : line.vatRateBp
      }))
    }
    const checked = invoiceInputSchema.safeParse(data)
    // A numbered invoice keeps its number, so its date must stay in the number's year.
    if (checked.success && document?.status === 'issued' && document.year !== null && Number(invoiceDate.slice(0, 4)) !== document.year) {
      setErrors({ date: t('editor.errors.dateYear', { year: String(document.year), number: document.numberText ?? '' }) })
      return null
    }
    if (checked.success) return data
    const local: Record<string, string> = {}
    for (const issue of checked.error.issues) local[issue.path.join('.')] ??= issue.message
    setErrors(translateErrors(local, t))
    return null
  }

  /**
   * Create or update the invoice. A refusal (missing mentions, invalid field) is shown
   * and nothing is saved; a saved invoice opens in the read-only view.
   */
  async function save(): Promise<void> {
    setError(null)
    const data = payload()
    if (data === null) return
    setErrors({})
    setBusy(true)
    try {
      if (mode === 'deliveryNote') {
        const note = await call('deliveryNotes:create', data)
        notify(t('editor.deliveryNoteCreated', { number: note.numberText, invoice: note.invoiceNumberText }))
        navigate({ name: 'deliveryNote', id: note.id })
        return
      }
      const saved = id === null ? await call('invoices:create', data) : await call('invoices:update', { id, data })
      const number = saved.numberText ?? ''
      if (saved.deliveryNoteNumberText !== null) {
        notify(t('editor.savedWithDeliveryNote', { number, deliveryNote: saved.deliveryNoteNumberText }))
      } else {
        notify(t(id === null ? 'editor.created' : 'editor.updated', { number }))
      }
      if (onSaved !== undefined) onSaved(saved)
      else navigate({ name: 'invoice', id: saved.id })
    } catch (failure) {
      setErrors(translateErrors(fieldErrors(failure), t))
      setError(failure)
    } finally {
      setBusy(false)
    }
  }

  const leave = (): void =>
    onCancel !== undefined ? onCancel() : navigate({ name: mode === 'deliveryNote' ? 'deliveryNotes' : 'invoices' })
  let title = t(mode === 'deliveryNote' ? 'editor.titleNewDeliveryNote' : 'editor.titleNew')
  if (document?.status === 'draft') title = t('editor.titleDraft')
  else if (document !== undefined) title = t('editor.titleEdit', { number: document.numberText ?? '' })

  const cellError = (path: string): JSX.Element | null =>
    errors[path] === undefined ? null : (
      <span className={styles.cellError} role="alert">
        {errors[path]}
      </span>
    )

  return (
    <div className={ui.stack}>
      <PageHeader title={title} actions={<Button onClick={leave}>{t('common.back')}</Button>} />
      {mode === 'deliveryNote' && <Banner tone="info">{t('editor.deliveryNoteInfo')}</Banner>}

      {error !== null ? (
        <ErrorBanner error={error} />
      ) : (
        Object.keys(errors).length > 0 && <Banner tone="error">{t('errors.validation')}</Banner>
      )}
      <ErrorBanner error={clients.error ?? products.error} />
      {vatNotChargedForClient && <Banner tone="warning">{t('invoices.vatNotChargedWarning')}</Banner>}

      <Card title={t('editor.details')}>
        <div className={ui.grid2}>
          <Field
            label={t('editor.client')}
            error={errors.clientId}
            hint={client?.withholdingAgent === true ? t('editor.withholdingAgentHint') : undefined}
          >
            {(fieldId, invalid) =>
              clients.data !== undefined && clients.data.length === 0 ? (
                <div className={ui.row}>
                  <span className={styles.muted}>{t('editor.noClients')}</span>
                  <Button size="small" onClick={() => navigate({ name: 'clients' })}>
                    {t('editor.goToClients')}
                  </Button>
                </div>
              ) : (
                <Select
                  id={fieldId}
                  invalid={invalid}
                  value={clientId ?? ''}
                  onChange={(event) => setClientId(event.target.value === '' ? null : Number(event.target.value))}
                >
                  <option value="">{t('editor.chooseClient')}</option>
                  {(clients.data ?? []).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              )
            }
          </Field>
          <Field label={t('editor.paymentMethod')} error={errors.paymentMethod}>
            {(fieldId, invalid) => (
              <Select
                id={fieldId}
                invalid={invalid}
                value={paymentMethod ?? ''}
                onChange={(event) => setPaymentMethod(event.target.value === '' ? null : (event.target.value as PaymentMethod))}
              >
                <option value="">{t('editor.notSpecified')}</option>
                {PAYMENT_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {t(`paymentMethods.${method}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('editor.date')} error={errors.date} hint={t('editor.dateHint')} required>
            {(fieldId, invalid) => (
              <TextInput id={fieldId} type="date" invalid={invalid} value={invoiceDate} onChange={(event) => setInvoiceDate(event.target.value)} />
            )}
          </Field>
          <div className={ui.stack}>
            <Checkbox
              label={t('editor.stampDuty')}
              checked={applyStampDuty}
              disabled={!stampConfigured}
              onChange={setApplyStampDuty}
            />
            <span className={styles.muted}>
              {stampConfigured
                ? t('editor.stampDutyHint', { amount: money(settings.tax.stampDutyMillimes ?? 0) })
                : t('editor.stampDutyOff')}
            </span>
          </div>
        </div>
      </Card>

      <Card title={t('editor.lines')}>
        {errors.lines !== undefined && <Banner tone="error">{errors.lines}</Banner>}
        <div className={ui.tableWrap}>
          <table className={`${ui.table} ${styles.lines}`}>
            <thead>
              <tr>
                <th>{t('editor.columns.description')}</th>
                <th className={ui.num}>{t('editor.columns.quantity')}</th>
                <th className={ui.num}>{vatNotChargedForClient ? t('invoices.noVatLabels.unitPrice') : t('editor.columns.unitPrice')}</th>
                <th className={ui.num}>{t('editor.columns.discount')}</th>
                <th>{t('editor.columns.vatRate')}</th>
                <th className={ui.num}>{vatNotChargedForClient ? t('invoices.noVatLabels.total') : t('editor.columns.total')}</th>
                <th>
                  <span className={styles.muted}>{t('common.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => {
                const path = `lines.${index}`
                const lineTotal = calc?.lineTotals.get(index)
                return (
                  <tr key={line.key}>
                    <td>
                      <div className={styles.descriptionCell}>
                        {(products.data?.length ?? 0) > 0 && (
                          <Select
                            aria-label={t('editor.product')}
                            value=""
                            onChange={(event) => {
                              const product = products.data?.find((item) => item.id === Number(event.target.value))
                              if (product === undefined) return
                              updateLine(line.key, {
                                description: product.label,
                                unitPrice: product.unitPriceMillimes,
                                vatRateBp: flatRate ? null : product.vatRateBp
                              })
                            }}
                          >
                            <option value="">{t('editor.fromProduct')}</option>
                            {(products.data ?? []).map((product) => (
                              <option key={product.id} value={product.id}>
                                {product.label}
                              </option>
                            ))}
                          </Select>
                        )}
                        <TextInput
                          aria-label={t('editor.columns.description')}
                          value={line.description}
                          invalid={errors[`${path}.description`] !== undefined}
                          onChange={(event) => updateLine(line.key, { description: event.target.value })}
                        />
                        {cellError(`${path}.description`)}
                      </div>
                    </td>
                    <td className={styles.qty}>
                      <TextInput
                        aria-label={t('editor.columns.quantity')}
                        numeric
                        inputMode="decimal"
                        value={line.quantity}
                        invalid={
                          (line.quantity.trim() !== '' && parseQuantity(line.quantity) === null) ||
                          errors[`${path}.quantityThousandths`] !== undefined
                        }
                        onChange={(event) => updateLine(line.key, { quantity: event.target.value })}
                        onBlur={() => {
                          const parsed = parseQuantity(line.quantity)
                          if (parsed !== null) updateLine(line.key, { quantity: quantity(parsed) })
                        }}
                      />
                      {cellError(`${path}.quantityThousandths`)}
                    </td>
                    <td className={styles.price}>
                      <MoneyInput
                        aria-label={vatNotChargedForClient ? t('invoices.noVatLabels.unitPrice') : t('editor.columns.unitPrice')}
                        value={line.unitPrice}
                        invalid={errors[`${path}.unitPriceMillimes`] !== undefined}
                        onChange={(unitPrice) => updateLine(line.key, { unitPrice })}
                      />
                      {cellError(`${path}.unitPriceMillimes`)}
                    </td>
                    <td className={styles.discount}>
                      <TextInput
                        aria-label={t('editor.columns.discount')}
                        numeric
                        inputMode="decimal"
                        placeholder="0"
                        value={line.discount}
                        invalid={parseDiscount(line.discount) === null || errors[`${path}.discountBp`] !== undefined}
                        onChange={(event) => updateLine(line.key, { discount: event.target.value })}
                        onBlur={() => {
                          const parsed = parseDiscount(line.discount)
                          if (parsed !== null && line.discount.trim() !== '') updateLine(line.key, { discount: basisPointsToPercent(parsed) })
                        }}
                      />
                      {cellError(`${path}.discountBp`)}
                    </td>
                    <td className={styles.vat}>
                      {!chargesVat ? (
                        <span className={styles.muted}>{t('editor.noVat')}</span>
                      ) : (
                        <Select
                          aria-label={t('editor.columns.vatRate')}
                          value={line.vatRateBp ?? ''}
                          invalid={errors[`${path}.vatRateBp`] !== undefined}
                          onChange={(event) => updateLine(line.key, { vatRateBp: event.target.value === '' ? null : Number(event.target.value) })}
                        >
                          {line.vatRateBp === null && <option value="">—</option>}
                          {line.vatRateBp !== null && !rates.includes(line.vatRateBp) && (
                            <option value={line.vatRateBp}>{t('editor.rateNotConfigured', { rate: percent(line.vatRateBp) })}</option>
                          )}
                          {rates.map((rate) => (
                            <option key={rate} value={rate}>
                              {percent(rate)}
                            </option>
                          ))}
                        </Select>
                      )}
                      {cellError(`${path}.vatRateBp`)}
                    </td>
                    <td className={`${ui.num} ${styles.total}`}>{lineTotal === undefined ? '—' : money(lineTotal)}</td>
                    <td>
                      <Button
                        size="small"
                        variant="ghost"
                        aria-label={t('editor.removeLine', { line: index + 1 })}
                        title={t('editor.removeLine', { line: index + 1 })}
                        onClick={() => {
                          // Cell errors are keyed by line position; removing a line shifts them.
                          setErrors({})
                          setLines((current) => current.filter((item) => item.key !== line.key))
                        }}
                      >
                        ✕
                      </Button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className={styles.linesFooter}>
          <Button onClick={() => setLines((current) => [...current, blankLine()])}>{t('editor.addLine')}</Button>
          <div className={ui.stack}>
            <TotalsPanel totals={calc?.totals ?? null} noVat={!chargesVat} withoutHt={vatNotChargedForClient} />
            {calc?.partial === true && <span className={styles.muted}>{t('editor.partialTotals')}</span>}
          </div>
        </div>
      </Card>

      <div className={styles.actions}>
        {document !== undefined && (
          <Button variant="danger" disabled={busy} onClick={() => setDeleting(true)}>
            {t('editor.delete')}
          </Button>
        )}
        <Button variant="primary" disabled={busy} onClick={() => void save()}>
          {t('editor.save')}
        </Button>
      </div>

      {deleting && document !== undefined && (
        <DeleteDocumentDialog
          doc={document}
          onCancel={() => setDeleting(false)}
          onFailed={(failure) => {
            setDeleting(false)
            setError(failure)
          }}
        />
      )}
    </div>
  )
}
