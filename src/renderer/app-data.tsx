import { createContext, useCallback, useContext, useMemo, useState, type JSX, type ReactNode } from 'react'
import type { AppSettings } from '@shared/ipc'
import type { Company } from '@shared/schemas'
import { call } from './api'

/** App-wide data every screen may need: the company profile and the settings. */
type AppData = {
  company: Company | null
  settings: AppSettings
  /** Re-read both from the main process, after Settings saves or a restore. */
  reload(): Promise<void>
}

const AppDataContext = createContext<AppData | null>(null)

export function AppDataProvider({
  initialCompany,
  initialSettings,
  children
}: {
  initialCompany: Company | null
  initialSettings: AppSettings
  children: ReactNode
}): JSX.Element {
  const [company, setCompany] = useState(initialCompany)
  const [settings, setSettings] = useState(initialSettings)
  const reload = useCallback(async () => {
    const [nextCompany, nextSettings] = await Promise.all([call('company:get'), call('settings:get')])
    setCompany(nextCompany)
    setSettings(nextSettings)
  }, [])
  const value = useMemo(() => ({ company, settings, reload }), [company, settings, reload])
  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>
}

export function useAppData(): AppData {
  const value = useContext(AppDataContext)
  if (value === null) throw new Error('useAppData outside AppDataProvider')
  return value
}
