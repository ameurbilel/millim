import type { JSX, ReactNode } from 'react'
import { LANGUAGES } from '@shared/schemas'
import { useAppData } from './app-data'
import { useQuery } from './hooks'
import { useI18n } from './i18n'
import { useRouter, type Route } from './router'
import styles from './Layout.module.css'

const NAV: { route: Route['name']; key: string }[] = [
  { route: 'dashboard', key: 'nav.dashboard' },
  { route: 'invoices', key: 'nav.invoices' },
  { route: 'deliveryNotes', key: 'nav.deliveryNotes' },
  { route: 'quotes', key: 'nav.quotes' },
  { route: 'clients', key: 'nav.clients' },
  { route: 'products', key: 'nav.products' },
  { route: 'settings', key: 'nav.settings' }
]

/** Invoice screens belong to the "Invoices" entry of the sidebar, delivery-note and quote screens to theirs. */
const SECTION: Record<Route['name'], Route['name']> = {
  dashboard: 'dashboard',
  invoices: 'invoices',
  invoice: 'invoices',
  newInvoice: 'invoices',
  deliveryNotes: 'deliveryNotes',
  deliveryNote: 'deliveryNotes',
  newDeliveryNote: 'deliveryNotes',
  quotes: 'quotes',
  quote: 'quotes',
  newQuote: 'quotes',
  clients: 'clients',
  products: 'products',
  settings: 'settings'
}

export function Layout({ children }: { children: ReactNode }): JSX.Element {
  const { t, language, setLanguage } = useI18n()
  const { route, navigate } = useRouter()
  const { company } = useAppData()
  const info = useQuery('app:info')
  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar}>
        <div className={styles.brand}>
          <div className={styles.brandName}>{t('app.name')}</div>
          <div className={styles.brandCompany}>{company?.legalName ?? t('app.tagline')}</div>
          {info.data?.demo === true && <div className={styles.demo}>{t('app.demo')}</div>}
        </div>
        <nav className={styles.nav}>
          {NAV.map((item) => (
            <button
              key={item.route}
              type="button"
              className={`${styles.navItem} ${SECTION[route.name] === item.route ? styles.active : ''}`}
              aria-current={SECTION[route.name] === item.route ? 'page' : undefined}
              onClick={() => navigate({ name: item.route } as Route)}
            >
              {t(item.key)}
            </button>
          ))}
        </nav>
        <div className={styles.spacer} />
        <div className={styles.language} role="group" aria-label={t('nav.language')}>
          {LANGUAGES.map((code) => (
            <button
              key={code}
              type="button"
              className={`${styles.langButton} ${language === code ? styles.langActive : ''}`}
              aria-pressed={language === code}
              onClick={() => setLanguage(code)}
            >
              {t(`language.${code}`)}
            </button>
          ))}
        </div>
      </aside>
      <main className={styles.main}>{children}</main>
    </div>
  )
}
