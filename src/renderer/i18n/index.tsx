import { createContext, useCallback, useContext, useEffect, useMemo, useState, type JSX, type ReactNode } from 'react'
import type { Language } from '@shared/schemas'
import { call } from '../api'
import ar from './ar.json'
import fr from './fr.json'

type Messages = { [key: string]: string | Messages }

const MESSAGES: Record<Language, Messages> = { fr, ar }

/** Arabic is written right to left; the whole layout flips with `dir`. */
export const DIRECTION: Record<Language, 'ltr' | 'rtl'> = { fr: 'ltr', ar: 'rtl' }

function lookup(messages: Messages, key: string): string | undefined {
  let node: string | Messages | undefined = messages
  for (const part of key.split('.')) {
    if (typeof node !== 'object') return undefined
    node = node[part]
  }
  return typeof node === 'string' ? node : undefined
}

export type Translate = (key: string, params?: Record<string, string | number>) => string

/**
 * The message for `key` (dotted path) in `language`, with `{name}` placeholders
 * replaced. Falls back to French, then to the key itself so a missing string is visible.
 */
export function translate(language: Language, key: string, params?: Record<string, string | number>): string {
  const template = lookup(MESSAGES[language], key) ?? lookup(MESSAGES.fr, key) ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : match
  )
}

type I18nValue = { language: Language; setLanguage(language: Language): void; t: Translate }

const I18nContext = createContext<I18nValue | null>(null)

export function I18nProvider({ initial, children }: { initial: Language; children: ReactNode }): JSX.Element {
  const [language, setLanguageState] = useState<Language>(initial)

  useEffect(() => {
    document.documentElement.lang = language
    document.documentElement.dir = DIRECTION[language]
  }, [language])

  const setLanguage = useCallback((next: Language) => {
    setLanguageState(next)
    void call('settings:saveLanguage', next)
  }, [])

  const t = useCallback<Translate>((key, params) => translate(language, key, params), [language])
  const value = useMemo(() => ({ language, setLanguage, t }), [language, setLanguage, t])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext)
  if (value === null) throw new Error('useI18n outside I18nProvider')
  return value
}
