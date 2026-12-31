import { describe, expect, it } from 'vitest'
import { renderDeliveryNoteHtml } from '../src/shared/delivery-note-html'
import type { DeliveryNote } from '../src/shared/documents'

function deliveryNote(): DeliveryNote {
  return {
    id: 4,
    invoiceId: 7,
    year: 2026,
    number: 1,
    numberText: 'BL-2026/0001',
    date: '2026-12-20',
    company: {
      legalName: 'Atelier Millim SARL',
      taxId: '1234567X/A/M/000',
      address: '12 rue de Marseille\n1000 Tunis',
      phone: null,
      email: null,
      rib: '08 006 0123456789012 34',
      logoPath: null,
      vatRegime: 'real'
    },
    client: {
      type: 'company',
      name: 'Société Carthage Services',
      taxId: '7654321Y/B/M/000',
      address: '5 avenue Habib Bourguiba\n4000 Sousse',
      email: null,
      phone: null,
      withholdingAgent: false,
      vatRegistered: true
    },
    lines: [
      { position: 1, description: 'Chaises <bois>', quantityThousandths: 4000 },
      { position: 2, description: 'Câble', quantityThousandths: 2500 }
    ],
    invoiceNumberText: '2026/0001',
    invoiceCancelled: false,
    isLatestNumber: true,
    createdAt: '2026-12-20T09:00:00.000Z'
  }
}

/** The text of the page without style, tags or line breaks. */
const text = (html: string): string =>
  html
    .replace(/<style>[\s\S]*?<\/style>/, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

describe('renderDeliveryNoteHtml', () => {
  it('ends with the three signature boxes, after the lines', () => {
    const page = text(renderDeliveryNoteHtml(deliveryNote(), { copy: false, logoDataUrl: null }))
    expect(page).toMatch(/Câble 2,5 Signature client Signature livreur Signature Sce $/)
  })

  it("prints the client's phone only when the client has one", () => {
    const note = deliveryNote()
    for (const phone of [null, '', '   ']) {
      note.client = { ...note.client!, phone }
      expect(text(renderDeliveryNoteHtml(note, { copy: false, logoDataUrl: null }))).not.toContain('Tél')
    }
    note.client = { ...note.client!, phone: '98 765 432' }
    expect(text(renderDeliveryNoteHtml(note, { copy: false, logoDataUrl: null }))).toContain('4000 Sousse Tél. : 98 765 432 Matricule fiscal : 7654321Y/B/M/000')
  })

  it('prints the mentions of CTVA art. 18 § III-3 and nothing else', () => {
    const page = text(renderDeliveryNoteHtml(deliveryNote(), { copy: false, logoDataUrl: null }))
    expect(page).toContain('BON DE LIVRAISON N° BL-2026/0001')
    expect(page).toContain('Date : 20/12/2026')
    expect(page).toContain('Atelier Millim SARL 12 rue de Marseille 1000 Tunis')
    expect(page).toContain('Matricule fiscal : 1234567X/A/M/000')
    expect(page).toContain('Société Carthage Services 5 avenue Habib Bourguiba 4000 Sousse')
    expect(page).toContain('Matricule fiscal : 7654321Y/B/M/000')
    expect(page).toContain('N° Désignation Quantité')
    expect(page).toContain('1 Chaises &lt;bois&gt; 4')
    expect(page).toContain('2 Câble 2,5')
    expect(page).not.toContain('Facture')
    expect(page).not.toContain('Reçu conforme')
    expect(page).not.toContain('DUPLICATA')
  })

  it('prints no price, VAT, total or net to pay, and no bank details', () => {
    const html = renderDeliveryNoteHtml(deliveryNote(), { copy: false, logoDataUrl: null })
    for (const word of ['TVA', 'Total', 'NET À PAYER', 'TND', 'RIB', 'P.U.']) expect(html).not.toContain(word)
  })

  it('marks a copy DUPLICATA and stays a standalone page with no script', () => {
    const html = renderDeliveryNoteHtml(deliveryNote(), { copy: true, logoDataUrl: null })
    expect(html.startsWith('<!doctype html>')).toBe(true)
    expect(text(html)).toContain('DUPLICATA')
    expect(html).not.toMatch(/<script|<link|https?:\/\//i)
  })
})
