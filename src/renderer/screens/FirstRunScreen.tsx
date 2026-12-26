import type { JSX } from 'react'
import { LANGUAGES } from '@shared/schemas'
import { useI18n } from '../i18n'
import { Banner, Button, Card } from '../ui'
import { CompanyForm } from './CompanyForm'
import styles from './FirstRunScreen.module.css'

/**
 * Shown while no company profile exists (see `Shell` in App.tsx): saving the form
 * reloads the app data, and the normal layout replaces this screen.
 */
export function FirstRunScreen(): JSX.Element {
  const { t, language, setLanguage } = useI18n()
  return (
    <div className={styles.page}>
      <div className={styles.content}>
        <header className={styles.header}>
          <div>
            <h1 className={styles.title}>{t('firstRun.welcome', { app: t('app.name') })}</h1>
            <p className={styles.tagline}>{t('app.tagline')}</p>
          </div>
          <div className={styles.language} role="group" aria-label={t('nav.language')}>
            {LANGUAGES.map((code) => (
              <Button
                key={code}
                size="small"
                variant={language === code ? 'primary' : 'secondary'}
                aria-pressed={language === code}
                onClick={() => setLanguage(code)}
              >
                {t(`language.${code}`)}
              </Button>
            ))}
          </div>
        </header>
        <p className={styles.intro}>{t('firstRun.intro')}</p>
        <Banner tone="warning">
          <strong className={styles.noticeTitle}>{t('firstRun.eInvoicingTitle')}</strong>
          <p className={styles.noticeText}>{t('firstRun.eInvoicingBody')}</p>
          <p className={styles.noticeText}>{t('firstRun.eInvoicingAdvice')}</p>
        </Banner>
        <Card title={t('firstRun.companyTitle')}>
          <p className={styles.formIntro}>{t('firstRun.companyIntro')}</p>
          <CompanyForm company={null} />
        </Card>
      </div>
    </div>
  )
}
