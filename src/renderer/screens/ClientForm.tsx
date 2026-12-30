import { useState, type JSX } from 'react'
import { CLIENT_TYPES, clientInputSchema, type Client, type ClientInput, type ClientType } from '@shared/schemas'
import { CLIENT_TAX_ID, parseTaxId } from '@shared/tax-id'
import { ApiError, call, fieldErrors } from '../api'
import { useAppData } from '../app-data'
import { useI18n } from '../i18n'
import {
  Banner,
  Button,
  Checkbox,
  ConfirmDialog,
  ErrorBanner,
  Field,
  Modal,
  Select,
  TextArea,
  TextInput,
  ui,
  useToast
} from '../ui'
import styles from './ClientsScreen.module.css'

type FormState = {
  type: ClientType
  name: string
  address: string
  taxId: string
  email: string
  phone: string
  withholdingAgent: boolean
  /** Proposed from the matricule's VAT code when one is typed; the user may change it. */
  vatRegistered: boolean
}

type Props = {
  /** `null` creates a new client. */
  client: Client | null
  onClose(): void
  /** Called after a create, update or delete succeeded. */
  onChanged(): void
}

/** Create or edit a client in a modal, validated with the schema of the database layer. */
export function ClientForm({ client, onClose, onChanged }: Props): JSX.Element {
  const { t } = useI18n()
  const { settings } = useAppData()
  const { notify } = useToast()
  const [form, setForm] = useState<FormState>(() => ({
    type: client?.type ?? 'company',
    name: client?.name ?? '',
    address: client?.address ?? '',
    taxId: client?.taxId ?? '',
    email: client?.email ?? '',
    phone: client?.phone ?? '',
    withholdingAgent: client?.withholdingAgent ?? false,
    vatRegistered: client?.vatRegistered ?? true
  }))
  /**
   * VAT code letter of the last valid matricule, seeded from the saved one: a status is
   * proposed only when that letter changes, so editing other parts of the matricule
   * keeps a status the user chose by hand.
   */
  const [proposedVatCode, setProposedVatCode] = useState<string | null>(() => {
    if (client === null || client.type === 'foreign' || client.taxId === null) return null
    const parsed = parseTaxId(client.taxId, CLIENT_TAX_ID)
    return parsed.ok ? parsed.vatCode : null
  })
  /** Fields the schema rejected; each shows its own translated message (`clients.errors.<field>`). */
  const [invalid, setInvalid] = useState<Set<string>>(new Set())
  const [failure, setFailure] = useState<unknown>(null)
  /** The backend refused the delete because an invoice or a quote references this client. */
  const [referenced, setReferenced] = useState(false)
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
    invalid.has(field) ? t(`clients.errors.${field}`) : undefined

  const tunisian = form.type !== 'foreign'
  const taxIdText = form.taxId.trim()
  const parsedTaxId = tunisian && taxIdText !== '' ? parseTaxId(taxIdText, CLIENT_TAX_ID) : null

  const taxIdError =
    parsedTaxId !== null && !parsedTaxId.ok ? t('clients.taxIdInvalid') : errorOf('taxId')
  let taxIdHint: JSX.Element | string
  if (!tunisian) taxIdHint = t('clients.foreignIdHint')
  else if (parsedTaxId !== null && parsedTaxId.ok)
    taxIdHint = t('clients.taxIdNormalized', { value: parsedTaxId.normalized })
  else if (form.type === 'company') taxIdHint = <span className={styles.warning}>{t('clients.taxIdRequiredForCompany')}</span>
  else taxIdHint = t('clients.taxIdFormat')

  /** The VAT status the matricule's code letter states; `null` for an unknown letter. */
  const vatFromTaxId =
    parsedTaxId !== null && parsedTaxId.ok && parsedTaxId.vatRegistered !== null
      ? { vatCode: parsedTaxId.vatCode, vatRegistered: parsedTaxId.vatRegistered }
      : null

  /**
   * A valid Tunisian matricule whose VAT code letter differs from the last one proposes
   * the status of that letter; the checkbox stays editable, so the user can override it.
   */
  const proposeVatStatus = (type: ClientType, taxId: string): void => {
    if (type === 'foreign' || taxId.trim() === '') return
    const parsed = parseTaxId(taxId, CLIENT_TAX_ID)
    if (!parsed.ok || parsed.vatCode === proposedVatCode) return
    setProposedVatCode(parsed.vatCode)
    // An unknown code letter states no status: the checkbox keeps the user's choice.
    if (parsed.vatRegistered !== null) set('vatRegistered', parsed.vatRegistered)
  }

  const save = async (): Promise<void> => {
    const input: ClientInput = {
      type: form.type,
      name: form.name,
      address: form.address,
      taxId: form.taxId,
      email: form.email,
      phone: form.phone,
      withholdingAgent: form.withholdingAgent,
      vatRegistered: form.vatRegistered
    }
    const parsed = clientInputSchema.safeParse(input)
    if (!parsed.success) {
      setInvalid(new Set(parsed.error.issues.map((issue) => issue.path.map(String).join('.'))))
      setFailure(null)
      return
    }
    setBusy(true)
    setFailure(null)
    setReferenced(false)
    try {
      if (client === null) await call('clients:create', input)
      else await call('clients:update', { id: client.id, data: input })
      notify(t(client === null ? 'clients.created' : 'clients.updated', { name: parsed.data.name }))
      onChanged()
    } catch (error) {
      setInvalid(new Set(Object.keys(fieldErrors(error))))
      setFailure(error)
    } finally {
      setBusy(false)
    }
  }

  const remove = async (): Promise<void> => {
    if (client === null) return
    setBusy(true)
    try {
      await call('clients:delete', { id: client.id })
      notify(t('clients.deleted', { name: client.name }))
      onChanged()
    } catch (error) {
      const conflict = error instanceof ApiError && error.code === 'CONFLICT'
      setReferenced(conflict)
      setFailure(conflict ? null : error)
      setConfirmingDelete(false)
    } finally {
      setBusy(false)
    }
  }

  if (confirmingDelete && client !== null) {
    return (
      <ConfirmDialog
        title={t('clients.deleteTitle')}
        message={t('clients.deleteMessage', { name: client.name })}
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
      title={client === null ? t('clients.newTitle') : t('clients.editTitle', { name: client.name })}
      onClose={onClose}
      footer={
        <>
          {client !== null && (
            <Button variant="danger" className={styles.footerStart} disabled={busy} onClick={() => setConfirmingDelete(true)}>
              {t('common.delete')}
            </Button>
          )}
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="client-form" disabled={busy}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form
        id="client-form"
        className={ui.stack}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <ErrorBanner error={failure} />
        {referenced && <Banner tone="error">{t('clients.deleteReferenced')}</Banner>}
        <div className={ui.grid2}>
          <Field label={t('clients.fields.type')} error={errorOf('type')} required>
            {(id, isInvalid) => (
              <Select
                id={id}
                invalid={isInvalid}
                value={form.type}
                onChange={(event) => {
                  const type = event.target.value as ClientType
                  set('type', type)
                  proposeVatStatus(type, form.taxId)
                }}
              >
                {CLIENT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {t(`clientTypes.${type}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('clients.fields.name')} error={errorOf('name')} required>
            {(id, isInvalid) => (
              <TextInput id={id} invalid={isInvalid} value={form.name} autoFocus onChange={(event) => set('name', event.target.value)} />
            )}
          </Field>
          <Field label={t('clients.fields.address')} error={errorOf('address')} hint={t('clients.addressHint')} required className={ui.span2}>
            {(id, isInvalid) => (
              <TextArea id={id} invalid={isInvalid} rows={3} value={form.address} onChange={(event) => set('address', event.target.value)} />
            )}
          </Field>
          <Field
            label={tunisian ? t('clients.fields.taxId') : t('clients.fields.foreignId')}
            error={taxIdError}
            hint={taxIdHint}
            className={ui.span2}
          >
            {(id, isInvalid) => (
              <TextInput
                id={id}
                invalid={isInvalid}
                value={form.taxId}
                onChange={(event) => {
                  set('taxId', event.target.value)
                  proposeVatStatus(form.type, event.target.value)
                }}
              />
            )}
          </Field>
          <Field label={t('clients.fields.email')} error={errorOf('email')}>
            {(id, isInvalid) => (
              <TextInput id={id} invalid={isInvalid} type="email" value={form.email} onChange={(event) => set('email', event.target.value)} />
            )}
          </Field>
          <Field label={t('clients.fields.phone')} error={errorOf('phone')}>
            {(id, isInvalid) => (
              <TextInput id={id} invalid={isInvalid} type="tel" value={form.phone} onChange={(event) => set('phone', event.target.value)} />
            )}
          </Field>
        </div>
        <div className={styles.checkboxField}>
          <Checkbox
            label={t('clients.fields.vatRegistered')}
            checked={form.vatRegistered}
            onChange={(value) => set('vatRegistered', value)}
          />
          <span className={styles.hint}>
            {vatFromTaxId === null
              ? t('clients.vatRegisteredHint')
              : t(vatFromTaxId.vatRegistered ? 'clients.vatRegisteredFromCode' : 'clients.vatNotRegisteredFromCode', {
                  code: vatFromTaxId.vatCode
                })}
          </span>
          {vatFromTaxId !== null && vatFromTaxId.vatRegistered !== form.vatRegistered && (
            <span className={styles.warning}>{t('clients.vatStatusDiffersFromCode', { code: vatFromTaxId.vatCode })}</span>
          )}
          {errorOf('vatRegistered') !== undefined && (
            <span className={styles.error} role="alert">
              {errorOf('vatRegistered')}
            </span>
          )}
        </div>
        <div className={styles.checkboxField}>
          <Checkbox
            label={t('clients.fields.withholdingAgent')}
            checked={form.withholdingAgent}
            onChange={(value) => set('withholdingAgent', value)}
          />
          <span className={styles.hint}>
            {t('clients.withholdingHint')}{' '}
            {settings.tax.withholding === null ? t('clients.withholdingOff') : t('clients.withholdingOn')}
          </span>
          {errorOf('withholdingAgent') !== undefined && (
            <span className={styles.error} role="alert">
              {errorOf('withholdingAgent')}
            </span>
          )}
        </div>
      </form>
    </Modal>
  )
}
