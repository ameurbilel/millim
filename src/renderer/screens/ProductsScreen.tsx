import { useState, type JSX } from 'react'
import type { Product } from '@shared/schemas'
import { isValidVatRate } from '@shared/tax-rules'
import { useAppData } from '../app-data'
import { money, percent } from '../format'
import { useQuery } from '../hooks'
import { useI18n } from '../i18n'
import { Badge, Button, EmptyState, ErrorBanner, PageHeader, TextInput, ui } from '../ui'
import { useDebouncedValue } from './ClientsScreen'
import { ProductForm } from './ProductForm'
import styles from './ProductsScreen.module.css'

/** The form being shown: none, a new product, or an existing one. */
type Editing = { product: Product | null } | null

export function ProductsScreen(): JSX.Element {
  const { t } = useI18n()
  const { settings } = useAppData()
  const [search, setSearch] = useState('')
  const term = useDebouncedValue(search.trim())
  const products = useQuery('products:list', term === '' ? {} : { search: term })
  const [editing, setEditing] = useState<Editing>(null)

  let content: JSX.Element | null
  if (products.data === undefined) {
    content = products.error === null ? <EmptyState message={t('common.loading')} /> : null
  } else if (products.data.length === 0) {
    content = <EmptyState message={term === '' ? t('products.empty') : t('products.noMatch', { search: term })} />
  } else {
    content = (
      <div className={ui.tableWrap}>
        <table className={`${ui.table} ${ui.clickable}`}>
          <thead>
            <tr>
              <th>{t('products.columns.label')}</th>
              <th>{t('products.columns.unit')}</th>
              <th className={ui.num}>{t('products.columns.unitPrice')}</th>
              <th className={ui.num}>{t('products.columns.vatRate')}</th>
            </tr>
          </thead>
          <tbody>
            {products.data.map((product) => (
              <tr key={product.id} onClick={() => setEditing({ product })}>
                <td>{product.label}</td>
                <td>{product.unit ?? ''}</td>
                <td className={ui.num}>{money(product.unitPriceMillimes)}</td>
                <td className={ui.num}>
                  <span className={styles.rate}>
                    {!isValidVatRate(product.vatRateBp, settings.tax.vatRatesBp) && (
                      <Badge tone="warning">{t('products.staleRateBadge')}</Badge>
                    )}
                    {percent(product.vatRateBp)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <>
      <PageHeader
        title={t('products.title')}
        actions={
          <Button variant="primary" onClick={() => setEditing({ product: null })}>
            {t('products.new')}
          </Button>
        }
      />
      <div className={styles.toolbar}>
        <TextInput
          type="search"
          className={styles.search}
          placeholder={t('products.searchPlaceholder')}
          maxLength={100}
          aria-label={t('common.search')}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <ErrorBanner error={products.error} />
      {content}
      {editing !== null && (
        <ProductForm
          product={editing.product}
          onClose={() => setEditing(null)}
          onChanged={() => {
            setEditing(null)
            products.reload()
          }}
        />
      )}
    </>
  )
}
