import { describe, expect, it } from 'vitest'
import type { Quote } from '../src/shared/documents'
import { formatMillimes } from '../src/shared/money'
import { renderQuoteHtml } from '../src/shared/quote-html'

function quote(over: Partial<Quote> = {}): Quote {
  return {
    id: 3,
    year: 2026,
    number: 1,
    numberText: 'DV-2026/0001',
    date: '2026-12-20',
    clientId: 1,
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
      name: 'Société <Carthage> & Fils',
      taxId: '7654321Y/B/M/000',
      address: '5 avenue Habib Bourguiba\n4000 Sousse',
      email: null,
      phone: '+216 73 000 000',
      withholdingAgent: false,
      vatRegistered: true
    },
    vatRegime: 'real',
    chargesVat: true,
    lines: [
      { position: 1, description: 'Chaises <bois>', quantityThousandths: 4000, unitPriceMillimes: 50000, vatRateBp: 1900, lineTotalHt: 200000 },
      { position: 2, description: 'Câble', quantityThousandths: 2500, unitPriceMillimes: 3000, vatRateBp: 700, lineTotalHt: 7500 }
    ],
    vatGroups: [
      { rateBp: 1900, baseHt: 200000, vat: 38000 },
      { rateBp: 700, baseHt: 7500, vat: 525 }
    ],
    amounts: { totalHt: 207500, totalVat: 38525, totalTtc: 246025 },
    isLatestNumber: true,
    createdAt: '2026-12-20T09:00:00.000Z',
    ...over
  }
}

/** The text of the page without style, tags or line breaks. */
const text = (html: string): string =>
  html
    .replace(/<style>[\s\S]*?<\/style>/, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

const NO_VAT: Partial<Quote> = {
  chargesVat: false,
  lines: quote().lines.map((line) => ({ ...line, vatRateBp: null })),
  vatGroups: [],
  amounts: { totalHt: 207500, totalVat: 0, totalTtc: 207500 }
}

describe('renderQuoteHtml', () => {
  it('prints the title, the date and exactly the four columns with HT when VAT is charged', () => {
    const html = renderQuoteHtml(quote(), { logoDataUrl: null })
    expect(html).toContain('DEVIS N° DV-2026/0001')
    expect(text(html)).toContain('Date : 20/12/2026')
    const head = /<table class="lines">\s*<thead><tr>([\s\S]*?)<\/tr><\/thead>/.exec(html)?.[1] ?? ''
    expect([...head.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((match) => match[1])).toEqual([
      'Article',
      'Quantité',
      'Prix unitaire HT',
      'Prix total HT'
    ])
  })

  it('prints each line with its quantity, unit price and total', () => {
    const page = text(renderQuoteHtml(quote(), { logoDataUrl: null }))
    expect(page).toContain(`Chaises &lt;bois&gt; 4 ${formatMillimes(50000)} ${formatMillimes(200000)}`)
    expect(page).toContain(`Câble 2,5 ${formatMillimes(3000)} ${formatMillimes(7500)}`)
  })

  it('prints the VAT recap and Total HT, Total TVA, Total TTC as the amount due', () => {
    const html = renderQuoteHtml(quote(), { logoDataUrl: null })
    const page = text(html)
    expect(page).toContain('Récapitulatif TVA')
    expect(page).toContain(`19&nbsp;% ${formatMillimes(200000)} ${formatMillimes(38000)}`)
    expect(page).toContain(`7&nbsp;% ${formatMillimes(7500)} ${formatMillimes(525)}`)
    expect(page).toContain(`Total HT ${formatMillimes(207500)} Total TVA ${formatMillimes(38525)} Total TTC ${formatMillimes(246025)}`)
    expect(html).toContain(`<tr class="net"><th>Total TTC</th><td class="num">${formatMillimes(246025)}</td></tr>`)
    expect(page).toContain('Arrêté le présent devis à la somme de :')
    expect(page).toContain('Atelier Millim SARL · Matricule fiscal 1234567X/A/M/000')
  })

  it('prints a single bold Total and no HT or TVA wording without VAT', () => {
    const html = renderQuoteHtml(quote(NO_VAT), { logoDataUrl: null })
    const page = text(html)
    expect(html).toContain(`<tr class="net"><th>Total</th><td class="num">${formatMillimes(207500)}</td></tr>`)
    expect(html).toContain('<th class="num">Prix unitaire</th><th class="num">Prix total</th>')
    expect(page).not.toMatch(/\bHT\b|TVA|TTC/)
  })

  it('prints the client phone only when it is not blank', () => {
    expect(text(renderQuoteHtml(quote(), { logoDataUrl: null }))).toContain('Tél. : +216 73 000 000')
    const blank = quote({ client: { ...quote().client, phone: '  ' } })
    expect(renderQuoteHtml(blank, { logoDataUrl: null })).not.toContain('Tél. :')
  })

  it('escapes user text and prints nothing an invoice adds', () => {
    const html = renderQuoteHtml(quote(), { logoDataUrl: null })
    expect(html).toContain('Société &lt;Carthage&gt; &amp; Fils')
    expect(html).not.toContain('<Carthage>')
    for (const absent of ['Timbre', 'Net à payer', 'NET À PAYER', 'Retenue', 'Mode de paiement', 'DUPLICATA', '<script']) {
      expect(html).not.toContain(absent)
    }
  })
})
