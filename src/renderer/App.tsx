import { useEffect, useState, type JSX } from 'react'
import type { AppSettings } from '@shared/ipc'
import type { Company } from '@shared/schemas'
import { call } from './api'
import { AppDataProvider, useAppData } from './app-data'
import { I18nProvider } from './i18n'
import { Layout } from './Layout'
import { RouterProvider, useRouter } from './router'
import { ClientsScreen } from './screens/ClientsScreen'
import { DashboardScreen } from './screens/DashboardScreen'
import { DeliveryNoteScreen } from './screens/DeliveryNoteScreen'
import { DeliveryNotesScreen } from './screens/DeliveryNotesScreen'
import { FirstRunScreen } from './screens/FirstRunScreen'
import { InvoiceEditorScreen } from './screens/InvoiceEditorScreen'
import { InvoiceScreen } from './screens/InvoiceScreen'
import { InvoicesScreen } from './screens/InvoicesScreen'
import { ProductsScreen } from './screens/ProductsScreen'
import { QuoteScreen } from './screens/QuoteScreen'
import { QuotesScreen } from './screens/QuotesScreen'
import { SettingsScreen } from './screens/SettingsScreen'
import { ToastProvider } from './ui'

function Screen(): JSX.Element {
  const { route } = useRouter()
  switch (route.name) {
    case 'dashboard':
      return <DashboardScreen />
    case 'invoices':
      return <InvoicesScreen />
    case 'newInvoice':
      return <InvoiceEditorScreen />
    case 'invoice':
      return <InvoiceScreen key={route.id} id={route.id} />
    case 'deliveryNotes':
      return <DeliveryNotesScreen />
    case 'newDeliveryNote':
      return <InvoiceEditorScreen mode="deliveryNote" />
    case 'deliveryNote':
      return <DeliveryNoteScreen key={route.id} id={route.id} />
    case 'quotes':
      return <QuotesScreen />
    case 'newQuote':
      return <InvoiceEditorScreen mode="quote" />
    case 'quote':
      return <QuoteScreen key={route.id} id={route.id} />
    case 'clients':
      return <ClientsScreen />
    case 'products':
      return <ProductsScreen />
    case 'settings':
      return <SettingsScreen />
  }
}

/** Until the company profile exists no invoice can be made, so the first run asks for it. */
function Shell(): JSX.Element {
  const { company } = useAppData()
  if (company === null) return <FirstRunScreen />
  return (
    <Layout>
      <Screen />
    </Layout>
  )
}

type Boot = { company: Company | null; settings: AppSettings } | { error: string }

export default function App(): JSX.Element {
  const [boot, setBoot] = useState<Boot | null>(null)

  useEffect(() => {
    Promise.all([call('company:get'), call('settings:get')])
      .then(([company, settings]) => setBoot({ company, settings }))
      .catch((error: unknown) => setBoot({ error: error instanceof Error ? error.message : String(error) }))
  }, [])

  if (boot === null) return <div className="boot">Millim…</div>
  if ('error' in boot) return <div className="boot boot-error">{boot.error}</div>
  return (
    <I18nProvider initial={boot.settings.language}>
      <AppDataProvider initialCompany={boot.company} initialSettings={boot.settings}>
        <ToastProvider>
          <RouterProvider>
            <Shell />
          </RouterProvider>
        </ToastProvider>
      </AppDataProvider>
    </I18nProvider>
  )
}
