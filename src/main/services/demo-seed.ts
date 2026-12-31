/**
 * Sample data for the demonstration build (`electron-vite build --mode demo`). On an
 * empty database it creates a fictitious company, clients, products, issued invoices
 * over the last weeks (some paid, one cancelled by a credit note) and one dated today,
 * and a few quotes (one to a client not subject to VAT, one without client).
 *
 * Everything goes through the real repositories and services, so numbers, snapshots,
 * and totals are exactly what real use produces. Every identifier is fictitious.
 * Tax settings stay at their defaults: no stamp duty or withholding figure is invented.
 */

import type Database from 'better-sqlite3'
import { isCalendarDate } from '../../shared/dates'
import type { InvoiceInput, PaymentMethod, QuoteInput } from '../../shared/documents'
import type { Product } from '../../shared/schemas'
import { createClient } from '../repositories/client'
import { getCompany, saveCompany } from '../repositories/company'
import { createProduct } from '../repositories/product'
import { createCreditNote, createInvoice, setInvoicePaid } from './invoices'
import { createQuote } from './quotes'

/** `iso` moved by `days` calendar days (UTC arithmetic, no time-zone drift). */
function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

type DemoLine = { product: string; quantityThousandths: number; discountBp?: number }

type DemoInvoice = {
  client: string
  /** Days before today; also the operation date. Listed oldest first so numbers follow dates. */
  daysAgo: number
  paymentMethod: PaymentMethod
  lines: DemoLine[]
  paidAfterDays?: number
  cancelledAfterDays?: number
}

const COMPANY = {
  legalName: 'Atelier Numérique Carthage SARL (démo)',
  taxId: '1234567A/A/M/000',
  address: 'Rue du Lac Biwa, Les Berges du Lac\n1053 Tunis',
  phone: '+216 71 000 000',
  email: 'contact@demo.millim.tn',
  rib: '00 000 0000000000000 00',
  vatRegime: 'real'
} as const

const CLIENTS = [
  { type: 'company', name: 'Société Alfa Distribution SA', address: '10 avenue Habib Bourguiba\n3000 Sfax', taxId: '0430900X/A/M/000', email: 'achats@alfa.example', phone: '+216 74 000 001' },
  { type: 'company', name: 'Office Régional du Centre', address: 'Boulevard de l’Environnement\n4000 Sousse', taxId: '1585111C/B/C/001', withholdingAgent: true },
  { type: 'company', name: 'Pharmacie El Amal', address: '5 rue de la République\n8000 Nabeul', taxId: '0876543P/A/C/000', phone: '+216 72 000 002' },
  { type: 'individual', name: 'Mme Leïla Ben Salah', address: '12 rue Ibn Khaldoun\n7000 Bizerte' },
  { type: 'foreign', name: 'Ferro Import GmbH', address: 'Hafenstrasse 4\n20457 Hamburg, Allemagne', taxId: 'DE812445019', email: 'ordering@ferro.example', vatRegistered: false }
] as const

const PRODUCTS = [
  { label: 'Développement application web', unit: 'jour', unitPriceMillimes: 450000, vatRateBp: 1900 },
  { label: 'Maintenance applicative mensuelle', unit: 'mois', unitPriceMillimes: 300000, vatRateBp: 1900 },
  { label: 'Hébergement annuel', unit: 'an', unitPriceMillimes: 240000, vatRateBp: 1900 },
  { label: 'Licence logiciel de caisse', unit: 'poste', unitPriceMillimes: 1200000, vatRateBp: 1300 },
  { label: 'Formation des utilisateurs', unit: 'jour', unitPriceMillimes: 600000, vatRateBp: 700 },
  { label: 'Frais de déplacement', unit: 'forfait', unitPriceMillimes: 80000, vatRateBp: 1900 }
] as const

const INVOICES: DemoInvoice[] = [
  { client: 'Société Alfa Distribution SA', daysAgo: 75, paymentMethod: 'transfer', paidAfterDays: 20, lines: [{ product: 'Développement application web', quantityThousandths: 8000 }, { product: 'Frais de déplacement', quantityThousandths: 2000 }] },
  { client: 'Pharmacie El Amal', daysAgo: 62, paymentMethod: 'cheque', paidAfterDays: 10, lines: [{ product: 'Licence logiciel de caisse', quantityThousandths: 2000 }, { product: 'Formation des utilisateurs', quantityThousandths: 1500 }] },
  { client: 'Office Régional du Centre', daysAgo: 48, paymentMethod: 'transfer', lines: [{ product: 'Développement application web', quantityThousandths: 15000, discountBp: 500 }, { product: 'Hébergement annuel', quantityThousandths: 1000 }] },
  { client: 'Mme Leïla Ben Salah', daysAgo: 35, paymentMethod: 'cash', paidAfterDays: 0, lines: [{ product: 'Formation des utilisateurs', quantityThousandths: 500 }] },
  { client: 'Société Alfa Distribution SA', daysAgo: 28, paymentMethod: 'transfer', cancelledAfterDays: 3, lines: [{ product: 'Maintenance applicative mensuelle', quantityThousandths: 3000 }] },
  { client: 'Ferro Import GmbH', daysAgo: 21, paymentMethod: 'transfer', lines: [{ product: 'Développement application web', quantityThousandths: 4500 }] },
  { client: 'Société Alfa Distribution SA', daysAgo: 14, paymentMethod: 'bill_of_exchange', lines: [{ product: 'Maintenance applicative mensuelle', quantityThousandths: 3000, discountBp: 1000 }, { product: 'Hébergement annuel', quantityThousandths: 1000 }] },
  { client: 'Pharmacie El Amal', daysAgo: 6, paymentMethod: 'card', lines: [{ product: 'Frais de déplacement', quantityThousandths: 1000 }, { product: 'Formation des utilisateurs', quantityThousandths: 1000 }] }
]

/** Listed oldest first so the quote numbers follow the dates. */
const QUOTES: { client: string | null; daysAgo: number; lines: DemoLine[] }[] = [
  { client: 'Pharmacie El Amal', daysAgo: 20, lines: [{ product: 'Licence logiciel de caisse', quantityThousandths: 3000 }, { product: 'Formation des utilisateurs', quantityThousandths: 2000 }, { product: 'Frais de déplacement', quantityThousandths: 1000 }] },
  { client: 'Ferro Import GmbH', daysAgo: 9, lines: [{ product: 'Développement application web', quantityThousandths: 10000 }] },
  { client: null, daysAgo: 4, lines: [{ product: 'Licence logiciel de caisse', quantityThousandths: 1000 }, { product: 'Formation des utilisateurs', quantityThousandths: 1000 }] },
  { client: 'Mme Leïla Ben Salah', daysAgo: 2, lines: [{ product: 'Hébergement annuel', quantityThousandths: 1000 }, { product: 'Maintenance applicative mensuelle', quantityThousandths: 12000 }] }
]

/**
 * Seed the demo data on `today` (YYYY-MM-DD) when the database is empty — no company
 * profile and no invoice — and return `true`; otherwise change nothing and return
 * `false`, so a tester's own changes survive every restart. Runs in one transaction.
 */
export function seedDemoData(db: Database.Database, today: string): boolean {
  if (!isCalendarDate(today)) throw new RangeError(`today must be YYYY-MM-DD, got ${today}`)
  const invoices = db.prepare('SELECT COUNT(*) AS n FROM invoice').get() as { n: number }
  if (getCompany(db) !== null || invoices.n > 0) return false

  db.transaction(() => {
    saveCompany(db, COMPANY)
    const clientIds = new Map<string, number>(CLIENTS.map((client) => [client.name, createClient(db, client).id]))
    const products = new Map<string, Product>(PRODUCTS.map((product) => [product.label, createProduct(db, product)]))

    const productOf = (label: string): Product => {
      const product = products.get(label)
      if (product === undefined) throw new Error(`demo product missing: ${label}`)
      return product
    }
    const invoiceOf = (client: string, date: string, paymentMethod: PaymentMethod, lines: DemoLine[]): InvoiceInput => ({
      clientId: clientIds.get(client) ?? null,
      date,
      paymentMethod,
      lines: lines.map((line) => {
        const product = productOf(line.product)
        return {
          description: product.label,
          quantityThousandths: line.quantityThousandths,
          unitPriceMillimes: product.unitPriceMillimes,
          discountBp: line.discountBp ?? 0,
          vatRateBp: product.vatRateBp
        }
      })
    })
    const quoteOf = (client: string | null, date: string, lines: DemoLine[]): QuoteInput => {
      const clientId = client === null ? null : clientIds.get(client)
      if (clientId === undefined) throw new Error(`demo client missing: ${String(client)}`)
      return {
        clientId,
        date,
        lines: lines.map((line) => {
          const product = productOf(line.product)
          return {
            description: product.label,
            quantityThousandths: line.quantityThousandths,
            unitPriceMillimes: product.unitPriceMillimes
          }
        })
      }
    }

    // Issue in date order, so the gapless numbers also follow the dates; the credit
    // note and the payments come after, on their own dates.
    const followUps: { date: string; run(): void }[] = []
    for (const spec of INVOICES) {
      const date = addDays(today, -spec.daysAgo)
      const issued = createInvoice(db, invoiceOf(spec.client, date, spec.paymentMethod, spec.lines))
      if (spec.paidAfterDays !== undefined) {
        const paidAt = addDays(date, spec.paidAfterDays)
        followUps.push({ date: paidAt, run: () => setInvoicePaid(db, issued.id, paidAt) })
      }
      if (spec.cancelledAfterDays !== undefined) {
        const creditDate = addDays(date, spec.cancelledAfterDays)
        followUps.push({ date: creditDate, run: () => createCreditNote(db, issued.id, creditDate) })
      }
    }
    for (const followUp of followUps.sort((a, b) => a.date.localeCompare(b.date))) followUp.run()

    createInvoice(db, invoiceOf('Office Régional du Centre', today, 'transfer', [
      { product: 'Maintenance applicative mensuelle', quantityThousandths: 6000 },
      { product: 'Frais de déplacement', quantityThousandths: 1000 }
    ]))

    for (const spec of QUOTES) createQuote(db, quoteOf(spec.client, addDays(today, -spec.daysAgo), spec.lines))
  })()
  return true
}
