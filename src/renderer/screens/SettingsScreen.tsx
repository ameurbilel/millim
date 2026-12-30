import { useMemo, useState, type JSX } from 'react'
import { todayLocal } from '@shared/dates'
import type { AppInfo } from '@shared/ipc'
import { formatDocumentNumber, type NumberFormat } from '@shared/numbering'
import { basisPointsToPercent } from '@shared/money'
import { numberFormatSchema, taxConfigSchema } from '@shared/schemas'
import type { TaxConfig } from '@shared/tax-rules'
import { call, fieldErrors } from '../api'
import { useAppData } from '../app-data'
import { percent, parsePercent } from '../format'
import { useQuery } from '../hooks'
import { useI18n, type Translate } from '../i18n'
import {
  Banner,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  ErrorBanner,
  Field,
  MoneyInput,
  PageHeader,
  TextInput,
  errorMessage,
  ui,
  useToast
} from '../ui'
import { CompanyForm } from './CompanyForm'
import styles from './SettingsScreen.module.css'

/** Server field errors, each translated generically with its raw detail. */
function serverFieldErrors(failure: unknown, t: Translate): Record<string, string> {
  const errors: Record<string, string> = {}
  for (const [key, message] of Object.entries(fieldErrors(failure))) {
    errors[key] = t('settings.fieldInvalid', { detail: message })
  }
  return errors
}

function TaxSection({ tax }: { tax: TaxConfig }): JSX.Element {
  const { t } = useI18n()
  const { reload } = useAppData()
  const { notify } = useToast()
  const [rates, setRates] = useState<number[]>(() => [...tax.vatRatesBp].sort((a, b) => b - a))
  const [rateText, setRateText] = useState('')
  const [rateError, setRateError] = useState<string>()
  const [stampOn, setStampOn] = useState(tax.stampDutyMillimes !== null)
  const [stamp, setStamp] = useState(tax.stampDutyMillimes)
  const [withholdingOn, setWithholdingOn] = useState(tax.withholding !== null)
  const [withholdingRate, setWithholdingRate] = useState(
    tax.withholding === null ? '' : basisPointsToPercent(tax.withholding.rateBp)
  )
  const [threshold, setThreshold] = useState(tax.withholding?.thresholdMillimes ?? null)
  const [submitted, setSubmitted] = useState(false)
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)

  const withholdingRateBp = parsePercent(withholdingRate)
  const localErrors: Record<string, string> = {}
  if (stampOn && stamp === null) localErrors.stampDutyMillimes = t('settings.tax.amountRequired')
  if (withholdingOn && (withholdingRateBp === null || withholdingRateBp === 0)) {
    localErrors['withholding.rateBp'] = t('settings.tax.withholdingRateInvalid')
  }
  if (withholdingOn && threshold === null) localErrors['withholding.thresholdMillimes'] = t('settings.tax.amountRequired')
  const errorOf = (key: string): string | undefined => serverErrors[key] ?? (submitted ? localErrors[key] : undefined)

  function addRate(): void {
    const bp = parsePercent(rateText)
    if (bp === null) return setRateError(t('settings.tax.rateInvalid'))
    if (rates.includes(bp)) return setRateError(t('settings.tax.rateDuplicate', { rate: percent(bp) }))
    setRates([...rates, bp].sort((a, b) => b - a))
    setRateText('')
    setRateError(undefined)
  }

  async function save(): Promise<void> {
    setSubmitted(true)
    if (Object.keys(localErrors).length > 0) return
    const config: TaxConfig = {
      vatRatesBp: rates,
      stampDutyMillimes: stampOn ? stamp : null,
      withholding:
        withholdingOn && withholdingRateBp !== null && threshold !== null
          ? { rateBp: withholdingRateBp, thresholdMillimes: threshold }
          : null
    }
    setServerErrors({})
    setError(null)
    const check = taxConfigSchema.safeParse(config)
    if (!check.success) {
      const errors: Record<string, string> = {}
      for (const issue of check.error.issues) {
        errors[issue.path.join('.')] ??= t('settings.fieldInvalid', { detail: issue.message })
      }
      setServerErrors(errors)
      return
    }
    setBusy(true)
    try {
      await call('settings:saveTax', check.data)
      await reload()
      notify(t('settings.tax.saved'))
    } catch (failure) {
      setServerErrors(serverFieldErrors(failure, t))
      setError(failure)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title={t('settings.tax.title')}>
      <div className={ui.stack}>
        <Banner tone="warning">{t('settings.tax.unverified')}</Banner>
        <ErrorBanner error={error} />
        <div className={styles.block}>
          <h3 className={styles.subTitle}>{t('settings.tax.vatRates')}</h3>
          <ul className={styles.rates}>
            {rates.map((bp) => (
              <li key={bp} className={styles.rate}>
                <span className={ui.num}>{percent(bp)}</span>
                <Button
                  size="small"
                  variant="ghost"
                  disabled={rates.length === 1}
                  title={rates.length === 1 ? t('settings.tax.lastRate') : undefined}
                  aria-label={t('settings.tax.removeRate', { rate: percent(bp) })}
                  onClick={() => setRates(rates.filter((rate) => rate !== bp))}
                >
                  {t('common.delete')}
                </Button>
              </li>
            ))}
          </ul>
          {serverErrors.vatRatesBp !== undefined && (
            <span className={styles.error} role="alert">
              {serverErrors.vatRatesBp}
            </span>
          )}
          <div className={styles.addRate}>
            <Field label={t('settings.tax.newRate')} error={rateError} hint={t('settings.tax.newRateHint')}>
              {(id, invalid) => (
                <TextInput
                  id={id}
                  invalid={invalid}
                  numeric
                  inputMode="decimal"
                  value={rateText}
                  onChange={(event) => {
                    setRateText(event.target.value)
                    setRateError(undefined)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      addRate()
                    }
                  }}
                />
              )}
            </Field>
            <Button className={styles.addButton} onClick={addRate} disabled={rateText.trim() === ''}>
              {t('settings.tax.addRate')}
            </Button>
          </div>
        </div>

        <div className={styles.block}>
          <h3 className={styles.subTitle}>{t('settings.tax.stampDuty')}</h3>
          <Checkbox label={t('settings.tax.stampDutyEnabled')} checked={stampOn} onChange={setStampOn} />
          {stampOn && (
            <div className={ui.grid3}>
              <Field label={t('settings.tax.stampDutyAmount')} error={errorOf('stampDutyMillimes')}>
                {(id, invalid) => <MoneyInput id={id} invalid={invalid} value={stamp} onChange={setStamp} />}
              </Field>
            </div>
          )}
          <span className={styles.note}>{t('settings.tax.stampDutyHint')}</span>
        </div>

        <div className={styles.block}>
          <h3 className={styles.subTitle}>{t('settings.tax.withholding')}</h3>
          <Checkbox label={t('settings.tax.withholdingEnabled')} checked={withholdingOn} onChange={setWithholdingOn} />
          {withholdingOn && (
            <div className={ui.grid3}>
              <Field label={t('settings.tax.withholdingRate')} error={errorOf('withholding.rateBp')}>
                {(id, invalid) => (
                  <TextInput
                    id={id}
                    invalid={invalid}
                    numeric
                    inputMode="decimal"
                    value={withholdingRate}
                    onChange={(event) => setWithholdingRate(event.target.value)}
                  />
                )}
              </Field>
              <Field label={t('settings.tax.withholdingThreshold')} error={errorOf('withholding.thresholdMillimes')}>
                {(id, invalid) => <MoneyInput id={id} invalid={invalid} value={threshold} onChange={setThreshold} />}
              </Field>
            </div>
          )}
          <span className={styles.note}>{t('settings.tax.withholdingHint')}</span>
        </div>

        <div className={styles.actions}>
          <Button variant="primary" disabled={busy} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </div>
      </div>
    </Card>
  )
}

function NumberingSection({ numbering }: { numbering: NumberFormat }): JSX.Element {
  const { t } = useI18n()
  const { reload } = useAppData()
  const { notify } = useToast()
  const [invoicePrefix, setInvoicePrefix] = useState(numbering.invoicePrefix)
  const [creditNotePrefix, setCreditNotePrefix] = useState(numbering.creditNotePrefix)
  const [deliveryNotePrefix, setDeliveryNotePrefix] = useState(numbering.deliveryNotePrefix)
  const [quotePrefix, setQuotePrefix] = useState(numbering.quotePrefix)
  const [digits, setDigits] = useState(String(numbering.digits))
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)

  const check = useMemo(
    () =>
      numberFormatSchema.safeParse({
        invoicePrefix,
        creditNotePrefix,
        deliveryNotePrefix,
        quotePrefix,
        digits: /^\d+$/.test(digits.trim()) ? Number(digits.trim()) : Number.NaN
      }),
    [invoicePrefix, creditNotePrefix, deliveryNotePrefix, quotePrefix, digits]
  )

  const localErrors: Record<string, string> = {}
  if (!check.success) {
    const samePrefix = invoicePrefix.trim() === creditNotePrefix.trim()
    const deliveryNoteSame = [invoicePrefix.trim(), creditNotePrefix.trim()].includes(deliveryNotePrefix.trim())
    const quoteSame = [invoicePrefix.trim(), creditNotePrefix.trim(), deliveryNotePrefix.trim()].includes(quotePrefix.trim())
    for (const issue of check.error.issues) {
      const key = issue.path.join('.')
      if (key === 'digits') localErrors.digits ??= t('settings.numbering.digitsInvalid')
      else if (key === 'creditNotePrefix' && samePrefix) localErrors.creditNotePrefix ??= t('settings.numbering.prefixSame')
      else if (key === 'deliveryNotePrefix' && deliveryNoteSame) localErrors.deliveryNotePrefix ??= t('settings.numbering.deliveryNotePrefixSame')
      else if (key === 'quotePrefix' && quoteSame) localErrors.quotePrefix ??= t('settings.numbering.quotePrefixSame')
      else localErrors[key] ??= t('settings.numbering.prefixInvalid')
    }
  }
  const errorOf = (key: string): string | undefined => localErrors[key] ?? serverErrors[key]
  const year = Number(todayLocal().slice(0, 4))

  async function save(): Promise<void> {
    if (!check.success) return
    setBusy(true)
    setError(null)
    setServerErrors({})
    try {
      await call('settings:saveNumbering', check.data)
      await reload()
      notify(t('settings.numbering.saved'))
    } catch (failure) {
      setServerErrors(serverFieldErrors(failure, t))
      setError(failure)
    } finally {
      setBusy(false)
    }
  }

  const prefixInput = (value: string, onChange: (value: string) => void) =>
    function renderPrefix(id: string, invalid: boolean): JSX.Element {
      return (
        <TextInput
          id={id}
          invalid={invalid}
          dir="ltr"
          value={value}
          maxLength={12}
          onChange={(event) => {
            onChange(event.target.value)
            setServerErrors({})
          }}
        />
      )
    }

  return (
    <Card title={t('settings.numbering.title')}>
      <div className={ui.stack}>
        <ErrorBanner error={error} />
        <div className={ui.grid3}>
          <Field label={t('settings.numbering.invoicePrefix')} error={errorOf('invoicePrefix')}>
            {prefixInput(invoicePrefix, setInvoicePrefix)}
          </Field>
          <Field label={t('settings.numbering.creditNotePrefix')} error={errorOf('creditNotePrefix')}>
            {prefixInput(creditNotePrefix, setCreditNotePrefix)}
          </Field>
          <Field label={t('settings.numbering.deliveryNotePrefix')} error={errorOf('deliveryNotePrefix')}>
            {prefixInput(deliveryNotePrefix, setDeliveryNotePrefix)}
          </Field>
          <Field label={t('settings.numbering.quotePrefix')} error={errorOf('quotePrefix')}>
            {prefixInput(quotePrefix, setQuotePrefix)}
          </Field>
          <Field label={t('settings.numbering.digits')} error={errorOf('digits')} hint={t('settings.numbering.digitsHint')}>
            {(id, invalid) => (
              <TextInput
                id={id}
                invalid={invalid}
                type="number"
                min={1}
                max={8}
                numeric
                value={digits}
                onChange={(event) => {
                  setDigits(event.target.value)
                  setServerErrors({})
                }}
              />
            )}
          </Field>
        </div>
        <div className={styles.preview}>
          <span className={styles.previewLabel}>{t('settings.numbering.preview')}</span>
          {check.success ? (
            <span className={styles.previewValues}>
              <span>
                {t('settings.numbering.previewInvoice')}{' '}
                <code dir="ltr">{formatDocumentNumber('invoice', year, 1, check.data)}</code>
              </span>
              <span>
                {t('settings.numbering.previewCreditNote')}{' '}
                <code dir="ltr">{formatDocumentNumber('credit_note', year, 1, check.data)}</code>
              </span>
              <span>
                {t('settings.numbering.previewDeliveryNote')}{' '}
                <code dir="ltr">{formatDocumentNumber('delivery_note', year, 1, check.data)}</code>
              </span>
              <span>
                {t('settings.numbering.previewQuote')}{' '}
                <code dir="ltr">{formatDocumentNumber('quote', year, 1, check.data)}</code>
              </span>
            </span>
          ) : (
            <span className={styles.note}>{t('settings.numbering.previewUnavailable')}</span>
          )}
        </div>
        <span className={styles.note}>{t('settings.numbering.neverRewritten')}</span>
        <div className={styles.actions}>
          <Button variant="primary" disabled={busy || !check.success} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </div>
      </div>
    </Card>
  )
}

function BackupSection({ info }: { info: AppInfo | undefined }): JSX.Element {
  const { t, language, setLanguage } = useI18n()
  const { reload } = useAppData()
  const { notify } = useToast()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  async function create(): Promise<void> {
    setBusy(true)
    try {
      const path = await call('backup:create')
      if (path !== null) notify(t('backup.created', { path }))
    } catch (failure) {
      notify(errorMessage(failure, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function restore(): Promise<void> {
    setBusy(true)
    try {
      const restored = await call('backup:restore')
      setConfirming(false)
      if (!restored) return
      await reload()
      // The restored database carries its own language setting.
      const settings = await call('settings:get')
      if (settings.language !== language) setLanguage(settings.language)
      notify(t('backup.restored'))
    } catch (failure) {
      setConfirming(false)
      notify(errorMessage(failure, t), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title={t('backup.title')}>
      <div className={ui.stack}>
        <p className={styles.text}>{t('backup.intro')}</p>
        <div className={styles.pathRow}>
          <span className={styles.previewLabel}>{t('backup.databasePath')}</span>
          <code className={styles.path} dir="ltr">
            {info?.databasePath ?? t('common.loading')}
          </code>
        </div>
        <div className={ui.row}>
          <Button variant="primary" disabled={busy} onClick={() => void create()}>
            {t('backup.create')}
          </Button>
          <Button variant="danger" disabled={busy} onClick={() => setConfirming(true)}>
            {t('backup.restore')}
          </Button>
        </div>
      </div>
      {confirming && (
        <ConfirmDialog
          title={t('backup.restoreTitle')}
          danger
          busy={busy}
          confirmLabel={t('backup.restoreConfirm')}
          message={
            <div className={styles.confirm}>
              <p className={styles.text}>{t('backup.restoreWarning')}</p>
              <p className={styles.text}>
                {t('backup.restoreKept', { file: `${info?.databasePath ?? t('backup.currentFile')}.before-restore` })}
              </p>
            </div>
          }
          onConfirm={() => void restore()}
          onCancel={() => setConfirming(false)}
        />
      )}
    </Card>
  )
}

export function SettingsScreen(): JSX.Element {
  const { t } = useI18n()
  const { company, settings } = useAppData()
  const info = useQuery('app:info')
  return (
    <div className={ui.stack}>
      <PageHeader title={t('settings.title')} />
      <Card title={t('settings.company.title')}>
        {/* Remounted when the stored profile changes (save or restore), so the form shows it. */}
        <CompanyForm key={JSON.stringify(company)} company={company} />
      </Card>
      <TaxSection key={JSON.stringify(settings.tax)} tax={settings.tax} />
      <NumberingSection key={JSON.stringify(settings.numbering)} numbering={settings.numbering} />
      <BackupSection info={info.data} />
      <Card title={t('settings.about.title')}>
        <div className={ui.stack}>
          <ErrorBanner error={info.error} />
          <p className={styles.text}>
            {t('settings.about.version', { app: t('app.name'), version: info.data?.version ?? t('common.loading') })}
          </p>
          <Banner tone="warning">{t('settings.about.eInvoicing')}</Banner>
        </div>
      </Card>
    </div>
  )
}
