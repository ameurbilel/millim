import { useState, type JSX } from 'react'
import { productInputSchema, type Product, type ProductInput } from '@shared/schemas'
import { isValidVatRate } from '@shared/tax-rules'
import { call, fieldErrors } from '../api'
import { useAppData } from '../app-data'
import { percent } from '../format'
import { useI18n } from '../i18n'
import {
  Banner,
  Button,
  ConfirmDialog,
  ErrorBanner,
  Field,
  Modal,
  MoneyInput,
  Select,
  TextInput,
  ui,
  useToast
} from '../ui'
import styles from './ProductsScreen.module.css'

type FormState = {
  label: string
  unit: string
  /** `null` while the amount is empty or not a valid TND amount. */
  unitPriceMillimes: number | null
  /** `null` until a configured rate is chosen. */
  vatRateBp: number | null
}

type Props = {
  /** `null` creates a new product. */
  product: Product | null
  onClose(): void
  /** Called after a create, update or delete succeeded. */
  onChanged(): void
}

/** Create or edit a product; the VAT rate can only be one of the configured rates. */
export function ProductForm({ product, onClose, onChanged }: Props): JSX.Element {
  const { t } = useI18n()
  const { company, settings } = useAppData()
  const { notify } = useToast()
  const rates = settings.tax.vatRatesBp
  // A stored rate no longer in the table is not offered: the user must pick a configured one.
  const staleRate = product !== null && !isValidVatRate(product.vatRateBp, rates) ? product.vatRateBp : null
  const [form, setForm] = useState<FormState>(() => ({
    label: product?.label ?? '',
    unit: product?.unit ?? '',
    unitPriceMillimes: product?.unitPriceMillimes ?? null,
    vatRateBp: product === null ? (rates[0] ?? null) : staleRate === null ? product.vatRateBp : null
  }))
  /** Fields the schema rejected; each shows its own translated message (`products.errors.<field>`). */
  const [invalid, setInvalid] = useState<Set<string>>(new Set())
  const [failure, setFailure] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  const set = <K extends keyof FormState>(key: K, value: FormState[K]): void => {
    setForm((current) => ({ ...current, [key]: value }))
    setInvalid((current) => {
      if (!current.has(key)) return current
      const next = new Set(current)
      next.delete(key)
      return next
    })
  }

  const errorOf = (field: keyof FormState): string | undefined =>
    invalid.has(field) ? t(`products.errors.${field}`) : undefined

  const save = async (): Promise<void> => {
    const parsed = productInputSchema(rates).safeParse(form)
    if (!parsed.success) {
      setInvalid(new Set(parsed.error.issues.map((issue) => issue.path.map(String).join('.'))))
      setFailure(null)
      return
    }
    const { label, unit, unitPriceMillimes, vatRateBp } = parsed.data
    const input: ProductInput = { label, unitPriceMillimes, vatRateBp, ...(unit === null ? {} : { unit }) }
    setBusy(true)
    setFailure(null)
    try {
      if (product === null) await call('products:create', input)
      else await call('products:update', { id: product.id, data: input })
      notify(t(product === null ? 'products.created' : 'products.updated', { label }))
      onChanged()
    } catch (error) {
      setInvalid(new Set(Object.keys(fieldErrors(error))))
      setFailure(error)
    } finally {
      setBusy(false)
    }
  }

  const remove = async (): Promise<void> => {
    if (product === null) return
    setBusy(true)
    try {
      await call('products:delete', { id: product.id })
      notify(t('products.deleted', { label: product.label }))
      onChanged()
    } catch (error) {
      setFailure(error)
      setConfirmingDelete(false)
    } finally {
      setBusy(false)
    }
  }

  if (confirmingDelete && product !== null) {
    return (
      <ConfirmDialog
        title={t('products.deleteTitle')}
        message={t('products.deleteMessage', { label: product.label })}
        confirmLabel={t('common.delete')}
        danger
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setConfirmingDelete(false)}
      />
    )
  }

  return (
    <Modal
      title={product === null ? t('products.newTitle') : t('products.editTitle', { label: product.label })}
      onClose={onClose}
      footer={
        <>
          {product !== null && (
            <Button variant="danger" className={styles.footerStart} disabled={busy} onClick={() => setConfirmingDelete(true)}>
              {t('common.delete')}
            </Button>
          )}
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="product-form" disabled={busy}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form
        id="product-form"
        className={ui.stack}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <ErrorBanner error={failure} />
        {staleRate !== null && (
          <Banner tone="warning">{t('products.staleRateWarning', { rate: percent(staleRate) })}</Banner>
        )}
        <div className={ui.grid2}>
          <Field label={t('products.fields.label')} error={errorOf('label')} required className={ui.span2}>
            {(id, isInvalid) => (
              <TextInput id={id} invalid={isInvalid} value={form.label} autoFocus onChange={(event) => set('label', event.target.value)} />
            )}
          </Field>
          <Field label={t('products.fields.unit')} error={errorOf('unit')} hint={t('products.unitHint')}>
            {(id, isInvalid) => (
              <TextInput id={id} invalid={isInvalid} value={form.unit} onChange={(event) => set('unit', event.target.value)} />
            )}
          </Field>
          <Field label={t('products.fields.unitPrice')} error={errorOf('unitPriceMillimes')} hint={t('products.unitPriceHint')} required>
            {(id, isInvalid) => (
              <MoneyInput id={id} invalid={isInvalid} value={form.unitPriceMillimes} onChange={(value) => set('unitPriceMillimes', value)} />
            )}
          </Field>
          <Field
            label={t('products.fields.vatRate')}
            error={errorOf('vatRateBp')}
            hint={company?.vatRegime === 'flat_rate' ? t('products.flatRateHint') : t('products.vatRateHint')}
            required
          >
            {(id, isInvalid) => (
              <Select
                id={id}
                invalid={isInvalid}
                value={form.vatRateBp === null ? '' : String(form.vatRateBp)}
                onChange={(event) => set('vatRateBp', event.target.value === '' ? null : Number(event.target.value))}
              >
                {form.vatRateBp === null && <option value="">{t('products.chooseRate')}</option>}
                {rates.map((rate) => (
                  <option key={rate} value={rate}>
                    {percent(rate)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      </form>
    </Modal>
  )
}
