import { useEffect, useMemo, useState, type JSX } from 'react'
import { companyInputSchema, type Company } from '@shared/schemas'
import { parseTaxId } from '@shared/tax-id'
import { VAT_REGIMES, type VatRegime } from '@shared/tax-rules'
import { call, fieldErrors } from '../api'
import { useAppData } from '../app-data'
import { useI18n, type Translate } from '../i18n'
import { Button, ErrorBanner, Field, Select, TextArea, TextInput, ui, useToast } from '../ui'
import styles from './CompanyForm.module.css'

type Draft = {
  legalName: string
  taxId: string
  address: string
  phone: string
  email: string
  rib: string
  logoPath: string
  vatRegime: VatRegime
}

type TextField = Exclude<keyof Draft, 'vatRegime'>

const toDraft = (company: Company | null): Draft => ({
  legalName: company?.legalName ?? '',
  taxId: company?.taxId ?? '',
  address: company?.address ?? '',
  phone: company?.phone ?? '',
  email: company?.email ?? '',
  rib: company?.rib ?? '',
  logoPath: company?.logoPath ?? '',
  vatRegime: company?.vatRegime ?? VAT_REGIMES[0]
})

/** A translated sentence for a zod issue of the company schema, keeping its raw detail. */
function messageFor(field: string, detail: string, t: Translate): string {
  switch (field) {
    case 'legalName':
    case 'address':
      return t('settings.company.required')
    case 'email':
      return t('settings.company.emailInvalid')
    case 'taxId':
      return t('settings.company.taxIdRejected', { detail })
    default:
      return t('settings.fieldInvalid', { detail })
  }
}

/** Where the logo preview stands: still loading (`undefined`), unreadable (`null`) or a data URL. */
type LogoPreview = { path: string; url: string | null }

/**
 * The company profile form (task 3.3), shared by the first run and Settings. Saving
 * reloads the app data, which on the first run switches to the normal layout.
 */
export function CompanyForm({ company }: { company: Company | null }): JSX.Element {
  const { t } = useI18n()
  const { reload } = useAppData()
  const { notify } = useToast()
  const [draft, setDraft] = useState(() => toDraft(company))
  const [submitted, setSubmitted] = useState(false)
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [logo, setLogo] = useState<LogoPreview | null>(null)

  const taxId = useMemo(() => parseTaxId(draft.taxId), [draft.taxId])
  const check = useMemo(() => companyInputSchema.safeParse(draft), [draft])

  const localErrors = useMemo(() => {
    const errors: Record<string, string> = {}
    if (check.success) return errors
    for (const issue of check.error.issues) {
      const key = issue.path.join('.')
      errors[key] ??= messageFor(key, issue.message, t)
    }
    return errors
  }, [check, t])

  useEffect(() => {
    const path = draft.logoPath
    if (path === '') return
    let current = true
    call('company:logoDataUrl', { path })
      .then((url) => {
        if (current) setLogo({ path, url })
      })
      .catch(() => {
        if (current) setLogo({ path, url: null })
      })
    return () => {
      current = false
    }
  }, [draft.logoPath])

  const preview = logo !== null && logo.path === draft.logoPath ? logo.url : undefined

  const update = <K extends keyof Draft>(field: K, value: Draft[K]): void => {
    setDraft((current) => ({ ...current, [field]: value }))
    setServerErrors((current) => {
      if (!(field in current)) return current
      const next = { ...current }
      delete next[field]
      return next
    })
  }

  /** The matricule error shows live; every other local error only after a save attempt. */
  const errorOf = (field: keyof Draft): string | undefined => {
    if (field === 'taxId' && draft.taxId.trim() !== '' && !taxId.ok) {
      return t('settings.company.taxIdInvalid', { detail: taxId.error })
    }
    if (field === 'taxId' && taxId.ok && localErrors.taxId !== undefined) return localErrors.taxId
    return serverErrors[field] ?? (submitted ? localErrors[field] : undefined)
  }

  const taxIdHint = taxId.ok ? (
    <span className={styles.taxIdInfo}>
      <span>{t('settings.company.taxIdNormalized', { value: taxId.normalized })}</span>
      <span>
        {t('settings.company.vatCode', { code: taxId.vatCode, label: t(`settings.company.vatCodes.${taxId.vatCode}`) })}
      </span>
      <span>
        {t('settings.company.category', {
          code: taxId.categoryCode,
          label: t(`settings.company.categories.${taxId.categoryCode}`)
        })}
      </span>
    </span>
  ) : (
    t('settings.company.taxIdHint')
  )

  async function pickLogo(): Promise<void> {
    try {
      const path = await call('company:pickLogo')
      if (path !== null) update('logoPath', path)
    } catch (failure) {
      setError(failure)
    }
  }

  async function save(): Promise<void> {
    setSubmitted(true)
    if (!check.success) return
    setBusy(true)
    setError(null)
    setServerErrors({})
    try {
      await call('company:save', draft)
      await reload()
      notify(t('settings.company.saved'))
    } catch (failure) {
      const errors: Record<string, string> = {}
      for (const [key, message] of Object.entries(fieldErrors(failure))) errors[key] = messageFor(key, message, t)
      setServerErrors(errors)
      setError(failure)
    } finally {
      setBusy(false)
    }
  }

  const text = (field: TextField, label: string, required = false, className?: string): JSX.Element => (
    <Field label={label} required={required} error={errorOf(field)} className={className}>
      {(id, invalid) => (
        <TextInput id={id} invalid={invalid} value={draft[field]} onChange={(event) => update(field, event.target.value)} />
      )}
    </Field>
  )

  return (
    <form
      className={ui.stack}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <ErrorBanner error={error} />
      <div className={ui.grid2}>
        {text('legalName', t('settings.company.legalName'), true, ui.span2)}
        <Field
          label={t('settings.company.taxId')}
          required
          error={errorOf('taxId')}
          hint={taxIdHint}
          className={ui.span2}
        >
          {(id, invalid) => (
            <TextInput
              id={id}
              invalid={invalid}
              value={draft.taxId}
              placeholder={t('settings.company.taxIdPlaceholder')}
              dir="ltr"
              onChange={(event) => update('taxId', event.target.value)}
            />
          )}
        </Field>
        <Field label={t('settings.company.address')} required error={errorOf('address')} className={ui.span2}>
          {(id, invalid) => (
            <TextArea
              id={id}
              invalid={invalid}
              rows={3}
              value={draft.address}
              onChange={(event) => update('address', event.target.value)}
            />
          )}
        </Field>
        {text('phone', t('settings.company.phone'))}
        {text('email', t('settings.company.email'))}
        {text('rib', t('settings.company.rib'), false, ui.span2)}
        <Field
          label={t('settings.company.vatRegime')}
          error={errorOf('vatRegime')}
          hint={t('settings.company.vatRegimeHint')}
          className={ui.span2}
        >
          {(id, invalid) => (
            <Select
              id={id}
              invalid={invalid}
              value={draft.vatRegime}
              onChange={(event) => update('vatRegime', event.target.value as VatRegime)}
            >
              {VAT_REGIMES.map((regime) => (
                <option key={regime} value={regime}>
                  {t(`vatRegimes.${regime}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className={`${ui.span2} ${styles.logo}`}>
          <span className={styles.logoLabel}>{t('settings.company.logo')}</span>
          <div className={styles.logoBody}>
            <div className={styles.logoPreview}>
              {draft.logoPath === '' ? (
                <span className={styles.logoNote}>{t('settings.company.noLogo')}</span>
              ) : preview === undefined ? (
                <span className={styles.logoNote}>{t('common.loading')}</span>
              ) : preview === null ? (
                <span className={styles.logoError}>{t('settings.company.logoUnreadable')}</span>
              ) : (
                <img className={styles.logoImage} src={preview} alt={t('settings.company.logoAlt')} />
              )}
            </div>
            <div className={ui.row}>
              <Button size="small" onClick={() => void pickLogo()}>
                {t('settings.company.pickLogo')}
              </Button>
              {draft.logoPath !== '' && (
                <Button size="small" variant="ghost" onClick={() => update('logoPath', '')}>
                  {t('settings.company.removeLogo')}
                </Button>
              )}
            </div>
            {serverErrors.logoPath !== undefined && (
              <span className={styles.logoError} role="alert">
                {serverErrors.logoPath}
              </span>
            )}
          </div>
        </div>
      </div>
      <div className={styles.actions}>
        <Button type="submit" variant="primary" disabled={busy || !taxId.ok}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  )
}
