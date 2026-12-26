/**
 * The shared UI kit: every screen builds from these so the app looks and behaves the
 * same everywhere, left to right in French and right to left in Arabic (the CSS uses
 * logical properties only).
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type InputHTMLAttributes,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes
} from 'react'
import { formatMillimes, parseMoney } from '@shared/money'
import { matchesWords, searchKey, searchWords } from '@shared/search'
import { ApiError } from '../api'
import { useI18n, type Translate } from '../i18n'
import styles from './ui.module.css'

export { styles as ui }

const cx = (...names: (string | false | null | undefined)[]): string => names.filter(Boolean).join(' ')

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost'
  size?: 'normal' | 'small'
}

export function Button({ variant = 'secondary', size = 'normal', className, type = 'button', ...rest }: ButtonProps): JSX.Element {
  return (
    <button
      type={type}
      className={cx(styles.button, variant !== 'secondary' && styles[variant], size === 'small' && styles.small, className)}
      {...rest}
    />
  )
}

type FieldProps = {
  label: string
  error?: string | undefined
  hint?: ReactNode
  required?: boolean
  className?: string
  children: (id: string, invalid: boolean) => ReactNode
}

/** Label, control, hint and error, wired by id for screen readers. */
export function Field({ label, error, hint, required, className, children }: FieldProps): JSX.Element {
  const id = useId()
  return (
    <div className={cx(styles.field, className)}>
      <label className={styles.label} htmlFor={id}>
        {label}
        {required === true && <span className={styles.requiredMark}>*</span>}
      </label>
      {children(id, error !== undefined)}
      {hint !== undefined && error === undefined && <span className={styles.hint}>{hint}</span>}
      {error !== undefined && (
        <span className={styles.error} role="alert">
          {error}
        </span>
      )}
    </div>
  )
}

type InputProps = InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean; numeric?: boolean }

/**
 * Free text takes its direction from what is typed (`dir="auto"`), so a French address
 * stays in order inside the Arabic interface; numeric fields follow the page.
 */
export function TextInput({ invalid, numeric, className, dir, ...rest }: InputProps): JSX.Element {
  return (
    <input
      dir={dir ?? (numeric === true ? undefined : 'auto')}
      className={cx(styles.input, invalid === true && styles.invalid, numeric === true && styles.number, className)}
      {...rest}
    />
  )
}

export function TextArea({ invalid, className, dir, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }): JSX.Element {
  return <textarea dir={dir ?? 'auto'} className={cx(styles.input, invalid === true && styles.invalid, className)} {...rest} />
}

export function Select({ invalid, className, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }): JSX.Element {
  return <select className={cx(styles.input, invalid === true && styles.invalid, className)} {...rest} />
}

export type ComboboxOption = {
  value: number
  label: string
  /** Shown after the label and searched with it (a matricule, a price). */
  detail?: string
}

type ComboboxProps = {
  id?: string
  options: readonly ComboboxOption[]
  /** The chosen option; `null` shows the placeholder (a picker that only fills other fields). */
  value: number | null
  onChange(value: number): void
  placeholder?: string
  invalid?: boolean
  'aria-label'?: string
}

const LIST_MAX_HEIGHT = 280

/**
 * A select that filters its options as you type (`src/shared/search.ts`). The list is
 * fixed to the viewport so a scrolling table around the field cannot clip it.
 */
export function Combobox({ id, options, value, onChange, placeholder, invalid, 'aria-label': ariaLabel }: ComboboxProps): JSX.Element {
  const { t } = useI18n()
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  // `null` while not typing: the field then shows the chosen option.
  const [query, setQuery] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [position, setPosition] = useState<CSSProperties>({})
  // Scroll the active option into view after a key or on opening, never after a hover:
  // revealing a half-visible hovered option would slide the next one under the mouse.
  const revealActive = useRef(false)

  const keys = useMemo(() => options.map((option) => searchKey(`${option.label} ${option.detail ?? ''}`)), [options])
  const matches = useMemo(() => {
    const words = searchWords(query ?? '')
    return words.length === 0 ? options : options.filter((_, index) => matchesWords(keys[index] ?? '', words))
  }, [options, keys, query])
  const selected = options.find((option) => option.value === value)
  const shown = query ?? selected?.label ?? ''

  const place = useCallback(() => {
    const input = inputRef.current
    if (input === null) return
    const rect = input.getBoundingClientRect()
    const below = window.innerHeight - rect.bottom
    const vertical = below < LIST_MAX_HEIGHT + 8 && rect.top > below ? { bottom: window.innerHeight - rect.top + 2 } : { top: rect.bottom + 2 }
    const horizontal =
      getComputedStyle(input).direction === 'rtl' ? { right: document.documentElement.clientWidth - rect.right } : { left: rect.left }
    setPosition({ ...vertical, ...horizontal, minWidth: rect.width })
  }, [])

  useEffect(() => {
    if (!open) return
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open, place])

  useEffect(() => {
    if (!open || !revealActive.current) return
    revealActive.current = false
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [open, active, listId])

  const openList = (): void => {
    revealActive.current = true
    setOpen(true)
    setActive(Math.max(0, options.findIndex((option) => option.value === value)))
  }
  const close = (): void => {
    setOpen(false)
    setQuery(null)
  }
  const choose = (option: ComboboxOption): void => {
    onChange(option.value)
    close()
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        if (open) {
          revealActive.current = true
          setActive((index) => Math.min(index + 1, matches.length - 1))
        } else openList()
        break
      case 'ArrowUp':
        event.preventDefault()
        revealActive.current = true
        setActive((index) => Math.max(index - 1, 0))
        break
      case 'Enter': {
        const option = matches[active]
        if (open && option !== undefined) {
          event.preventDefault()
          choose(option)
        }
        break
      }
      case 'Escape':
        if (open) {
          event.preventDefault()
          close()
        }
        break
    }
  }

  return (
    <div className={styles.combobox}>
      <input
        ref={inputRef}
        id={id}
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && matches[active] !== undefined ? `${listId}-${active}` : undefined}
        autoComplete="off"
        // Empty, `auto` would turn the placeholder left to right in Arabic: inherit then.
        dir={shown === '' ? undefined : 'auto'}
        className={cx(styles.input, invalid === true && styles.invalid)}
        placeholder={placeholder}
        value={shown}
        onFocus={(event) => {
          openList()
          event.target.select()
        }}
        onClick={() => {
          if (!open) openList()
        }}
        onChange={(event) => {
          revealActive.current = true
          setQuery(event.target.value)
          setOpen(true)
          setActive(0)
        }}
        onBlur={close}
        onKeyDown={onKeyDown}
      />
      {open && (
        <ul
          id={listId}
          role="listbox"
          className={styles.listbox}
          style={{ ...position, maxHeight: LIST_MAX_HEIGHT }}
          // Keep the focus in the field, so a press on an option, the scrollbar or the
          // empty row does not blur it and close the list first.
          onMouseDown={(event) => event.preventDefault()}
        >
          {matches.length === 0 ? (
            <li className={styles.optionEmpty}>{t('common.noResults')}</li>
          ) : (
            matches.map((option, index) => (
              <li
                key={option.value}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={option.value === value}
                className={cx(styles.option, index === active && styles.optionActive)}
                onClick={() => choose(option)}
                onMouseEnter={() => setActive(index)}
              >
                <span dir="auto">{option.label}</span>
                {option.detail !== undefined && <span className={styles.optionDetail}>{option.detail}</span>}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  )
}

export function Checkbox({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange(value: boolean): void; disabled?: boolean }): JSX.Element {
  return (
    <label className={styles.checkbox}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  )
}

/** Text of a millime amount without the currency, as typed back into a field: `12,500`. */
const amountText = (millimes: number | null): string =>
  millimes === null ? '' : formatMillimes(millimes).replace(/ TND$/, '').replace(/\s/g, '')

type MoneyInputProps = Omit<InputProps, 'value' | 'onChange' | 'type'> & {
  value: number | null
  /** `null` while the text is empty or not a valid amount. */
  onChange(millimes: number | null): void
}

/**
 * A TND amount typed with a comma or a dot (`12,5` or `12.500`) and reported in
 * millimes through `parseMoney`, never as a float. Reformatted on blur.
 */
export function MoneyInput({ value, onChange, invalid, onBlur, ...rest }: MoneyInputProps): JSX.Element {
  const [text, setText] = useState(amountText(value))
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focused) setText(amountText(value))
  }, [value, focused])
  const parsed = text.trim() === '' ? null : parseMoney(text)
  return (
    <TextInput
      {...rest}
      numeric
      inputMode="decimal"
      value={text}
      invalid={invalid === true || (parsed !== null && !parsed.ok)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        setFocused(false)
        setText(amountText(value))
        onBlur?.(event)
      }}
      onChange={(event) => {
        setText(event.target.value)
        const next = event.target.value.trim() === '' ? null : parseMoney(event.target.value)
        onChange(next !== null && next.ok ? next.value : null)
      }}
    />
  )
}

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }): JSX.Element {
  return (
    <div className={styles.pageHeader}>
      <h1 className={styles.pageTitle}>{title}</h1>
      {actions !== undefined && <div className={styles.pageActions}>{actions}</div>}
    </div>
  )
}

export function Card({ title, children, className }: { title?: string; children: ReactNode; className?: string }): JSX.Element {
  return (
    <section className={cx(styles.card, className)}>
      {title !== undefined && <h2 className={styles.cardTitle}>{title}</h2>}
      {children}
    </section>
  )
}

export function EmptyState({ message }: { message: string }): JSX.Element {
  return <div className={styles.empty}>{message}</div>
}

export function Banner({ tone, children }: { tone: 'error' | 'warning' | 'info'; children: ReactNode }): JSX.Element {
  const toneClass = { error: styles.bannerError, warning: styles.bannerWarning, info: styles.bannerInfo }[tone]
  return (
    <div className={cx(styles.banner, toneClass)} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  )
}

/** A translated sentence for any failure an `ApiError` (or anything else) carries. */
export function errorMessage(error: unknown, t: Translate): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'VALIDATION':
        return t('errors.validation')
      case 'NOT_FOUND':
        return t('errors.notFound')
      case 'CONFLICT':
        return t('errors.conflict', { message: error.message })
      case 'NO_COMPANY':
        return t('errors.noCompany')
      case 'MISSING_MENTIONS':
        return t('errors.missingMentions')
      default:
        return t('errors.generic', { message: error.message })
    }
  }
  return t('errors.generic', { message: error instanceof Error ? error.message : String(error) })
}

/** One translated line per missing mention; line problems name the line number (1-based). */
export function mentionMessages(error: unknown, t: Translate): string[] {
  if (!(error instanceof ApiError)) return []
  return error.mentions.map((mention) => {
    const line = /^lines\[(\d+)\]/.exec(mention.field)?.[1]
    return t(`mentions.${mention.code}`, { line: line === undefined ? '' : Number(line) + 1 })
  })
}

export function ErrorBanner({ error }: { error: unknown }): JSX.Element | null {
  const { t } = useI18n()
  if (error === null || error === undefined) return null
  const mentions = mentionMessages(error, t)
  return (
    <Banner tone="error">
      {errorMessage(error, t)}
      {mentions.length > 0 && (
        <ul className={styles.bannerList}>
          {mentions.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
    </Banner>
  )
}

type ModalProps = {
  title: string
  onClose(): void
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
}

export function Modal({ title, onClose, children, footer, wide }: ModalProps): JSX.Element {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className={styles.overlay} onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className={cx(styles.modal, wide === true && styles.modalWide)} role="dialog" aria-modal="true" aria-label={title}>
        <div className={styles.modalHeader}>{title}</div>
        <div className={styles.modalBody}>{children}</div>
        {footer !== undefined && <div className={styles.modalFooter}>{footer}</div>}
      </div>
    </div>
  )
}

type ConfirmProps = {
  title: string
  message: ReactNode
  confirmLabel: string
  danger?: boolean
  busy?: boolean
  onConfirm(): void
  onCancel(): void
}

export function ConfirmDialog({ title, message, confirmLabel, danger, busy, onConfirm, onCancel }: ConfirmProps): JSX.Element {
  const { t } = useI18n()
  return (
    <Modal
      title={title}
      onClose={onCancel}
      footer={
        <>
          <Button onClick={onCancel} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant={danger === true ? 'danger' : 'primary'} onClick={onConfirm} disabled={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {message}
    </Modal>
  )
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info'; children: ReactNode }): JSX.Element {
  const toneClass = {
    neutral: undefined,
    success: styles.badgeSuccess,
    warning: styles.badgeWarning,
    danger: styles.badgeDanger,
    info: styles.badgeInfo
  }[tone]
  return <span className={cx(styles.badge, toneClass)}>{children}</span>
}

type Toast = { id: number; message: string; tone: 'info' | 'error' }
type ToastValue = { notify(message: string, tone?: 'info' | 'error'): void }

const ToastContext = createContext<ToastValue | null>(null)

export function ToastProvider({ children }: { children: ReactNode }): JSX.Element {
  const [toasts, setToasts] = useState<Toast[]>([])
  const notify = useCallback((message: string, tone: 'info' | 'error' = 'info') => {
    const id = Date.now() + Math.random()
    setToasts((current) => [...current, { id, message, tone }])
    setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 4000)
  }, [])
  const value = useMemo(() => ({ notify }), [notify])
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className={styles.toasts} aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={cx(styles.toast, toast.tone === 'error' && styles.toastError)}>
            {toast.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastValue {
  const value = useContext(ToastContext)
  if (value === null) throw new Error('useToast outside ToastProvider')
  return value
}
