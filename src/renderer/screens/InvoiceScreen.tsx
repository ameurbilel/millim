// TEMPORARY placeholder, replaced by its feature task before delivery.
import type { JSX } from 'react'
import { PageHeader } from '../ui'

export function InvoiceScreen({ id }: { id: number }): JSX.Element {
  return <PageHeader title={`InvoiceScreen ${id}`} />
}
