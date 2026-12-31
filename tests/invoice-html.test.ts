import { describe, expect, it } from 'vitest'
import type { InvoiceDocument } from '../src/shared/documents'
import { escapeHtml, renderInvoiceHtml } from '../src/shared/invoice-html'

/** Test case 1 of docs/PLAN.md, issued. */
function issuedInvoice(): InvoiceDocument {
  return {
    id: 7,
    kind: 'invoice',
    status: 'issued',
    year: 2026,
    number: 1,
    numberText: '2026/0001',
    date: '2026-12-20',
    paymentMethod: 'transfer',
    applyStampDuty: true,
    clientId: 3,
    company: {
      legalName: 'Atelier Millim SARL',
      taxId: '1234567X/A/M/000',
      address: '12 rue de Marseille\n1000 Tunis',
      phone: '+216 71 000 000',
      email: 'contact@millim.tn',
      rib: '08 006 0123456789012 34',
      logoPath: '/data/logo.png',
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
    vatRegime: 'real',
    chargesVat: true,
    lines: [
      { position: 1, description: 'Ligne A conseil', quantityThousandths: 2000, unitPriceMillimes: 150000, discountBp: 0, vatRateBp: 1900, lineTotalHt: 300000 },
      { position: 2, description: 'Ligne B livres', quantityThousandths: 1000, unitPriceMillimes: 80500, discountBp: 1000, vatRateBp: 700, lineTotalHt: 72450 },
      { position: 3, description: 'Ligne C fournitures', quantityThousandths: 3000, unitPriceMillimes: 12333, discountBp: 0, vatRateBp: 1900, lineTotalHt: 36999 }
    ],
    vatGroups: [
      { rateBp: 1900, baseHt: 336999, vat: 64030 },
      { rateBp: 700, baseHt: 72450, vat: 5072 }
    ],
    amounts: { totalHt: 409449, totalVat: 69102, totalTtc: 478551, stampDuty: 0, withholding: 0, netToPay: 478551 },
    originalInvoiceId: null,
    originalNumberText: null,
    originalIssueDate: null,
    isLatestNumber: true,
    creditNoteId: null,
    creditNoteNumberText: null,
    deliveryNoteId: null,
    deliveryNoteNumberText: null,
    paidAt: null,
    createdAt: '2026-12-20T09:00:00.000Z'
  }
}

const render = (document: InvoiceDocument, copy = false): string =>
  renderInvoiceHtml(document, { copy, logoDataUrl: null })

/** The text of the page without tags or line breaks, for phrases split by markup. */
const text = (html: string): string =>
  html
    .replace(/<style>[\s\S]*?<\/style>/, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')

describe('renderInvoiceHtml', () => {
  it('prints every Article 18 mention of test case 1', () => {
    const page = text(render(issuedInvoice()))
    expect(page).toContain('FACTURE N° 2026/0001')
    expect(page).toContain('Date : 20/12/2026')
    expect(page).not.toContain("Date d'émission")
    expect(page).not.toContain('échéance')
    expect(page).toContain('Société Carthage Services')
    expect(page).toContain('5 avenue Habib Bourguiba 4000 Sousse')
    expect(page).toContain('Matricule fiscal : 7654321Y/B/M/000')
    expect(page).toContain('Matricule fiscal : 1234567X/A/M/000')
    for (const description of ['Ligne A conseil', 'Ligne B livres', 'Ligne C fournitures']) {
      expect(page).toContain(description)
    }
    for (const unitPrice of ['150,000 TND', '80,500 TND', '12,333 TND']) expect(page).toContain(unitPrice)
    expect(page).toContain('Récapitulatif TVA')
    expect(page).toContain('19 % 336,999 TND 64,030 TND')
    expect(page).toContain('7 % 72,450 TND 5,072 TND')
    expect(page).toContain('Total HT 409,449 TND')
    expect(page).toContain('Total TVA 69,102 TND')
    expect(page).toContain('Total TTC 478,551 TND')
    expect(page).toContain('NET À PAYER 478,551 TND')
    expect(page).toContain(
      'Arrêtée la présente facture à la somme de : quatre cent soixante-dix-huit dinars et cinq cent cinquante et un millimes'
    )
  })

  it('prints the discount column, the payment terms, the RIB and the supplier contact', () => {
    const page = text(render(issuedInvoice()))
    expect(page).toContain('Remise')
    expect(page).toContain('10 %')
    expect(page).toContain('Mode de paiement : Virement')
    expect(page).toContain('Coordonnées bancaires (RIB) : 08 006 0123456789012 34')
    expect(page).toContain('Atelier Millim SARL')
    expect(page).toContain('12 rue de Marseille 1000 Tunis')
    expect(page).toContain('Tél. : +216 71 000 000')
    expect(page).toContain('E-mail : contact@millim.tn')
    expect(page).toContain('Atelier Millim SARL · Matricule fiscal 1234567X/A/M/000')
  })

  it('is a standalone French A4 page with no script and no external resource', () => {
    const html = renderInvoiceHtml(issuedInvoice(), { copy: false, logoDataUrl: 'data:image/png;base64,iVBORw0KGgo=' })
    expect(html.startsWith('<!doctype html>')).toBe(true)
    expect(html).toContain('<html lang="fr" dir="ltr">')
    expect(html).toContain('@page { size: A4; margin: 0 }')
    expect(html).toContain('<img class="logo" src="data:image/png;base64,iVBORw0KGgo=" alt="">')
    expect(html).not.toMatch(/<script|<link|https?:\/\//i)
  })

  it('omits the timbre and retenue rows when they are 0 and shows them otherwise', () => {
    expect(text(render(issuedInvoice()))).not.toMatch(/Timbre fiscal|Retenue à la source/)
    const document = issuedInvoice()
    document.amounts = { ...document.amounts, stampDuty: 1000, withholding: 7177, netToPay: 472374 }
    const page = text(render(document))
    expect(page).toContain('Timbre fiscal 1,000 TND')
    expect(page).toContain('Retenue à la source -7,177 TND')
    expect(page).toContain('NET À PAYER 472,374 TND')
    expect(page).toContain('à la somme de : quatre cent soixante-douze dinars et trois cent soixante-quatorze millimes')
  })

  it('titles a credit note and references the invoice it cancels', () => {
    const document = issuedInvoice()
    document.kind = 'credit_note'
    document.numberText = 'AV-2026/0001'
    document.originalInvoiceId = 7
    document.originalNumberText = '2026/0001'
    document.originalIssueDate = '2026-12-20'
    document.lines = document.lines.map((line) => ({
      ...line,
      quantityThousandths: -line.quantityThousandths,
      lineTotalHt: -line.lineTotalHt
    }))
    document.amounts = { totalHt: -409449, totalVat: -69102, totalTtc: -478551, stampDuty: 0, withholding: 0, netToPay: -478551 }
    const page = text(render(document))
    expect(page).toContain('AVOIR N° AV-2026/0001')
    expect(page).not.toContain('FACTURE N°')
    expect(page).toContain('Annule la facture N° 2026/0001 du 20/12/2026')
    expect(page).toContain('Ligne A conseil -2 150,000 TND')
    expect(page).toContain('NET À PAYER -478,551 TND')
    expect(page).toContain(
      'Arrêté le présent avoir à la somme de : quatre cent soixante-dix-huit dinars et cinq cent cinquante et un millimes'
    )
    expect(page).not.toContain('moins')
    expect(page).not.toContain('Signature')
  })

  it('ends with the three signature boxes, after the payment details', () => {
    const page = text(render(issuedInvoice()))
    expect(page).toMatch(/Coordonnées bancaires \(RIB\) : .* Signature client Signature livreur Signature Sce $/)
  })

  it('shows the DUPLICATA watermark and label only on a copy', () => {
    const copy = render(issuedInvoice(), true)
    expect(copy).toContain('<div class="watermark" aria-hidden="true"><span>DUPLICATA</span></div>')
    expect(copy).toContain('<div class="copy-label">DUPLICATA</div>')
    expect(render(issuedInvoice(), false)).not.toContain('DUPLICATA')
  })

  it('prints no VAT for a flat-rate supplier, with a neutral note', () => {
    const document = issuedInvoice()
    document.vatRegime = 'flat_rate'
    document.chargesVat = false
    document.lines = document.lines.map((line) => ({ ...line, vatRateBp: null }))
    document.vatGroups = []
    document.amounts = { totalHt: 409449, totalVat: 0, totalTtc: 409449, stampDuty: 0, withholding: 0, netToPay: 409449 }
    const page = text(render(document))
    expect(page).not.toMatch(/TVA\b(?! non facturée)/)
    expect(page).not.toContain('19 %')
    expect(page).toContain('Fournisseur soumis au régime forfaitaire : TVA non facturée.')
    expect(page).toContain('NET À PAYER 409,449 TND')
  })

  it('prints no VAT for a client not subject to VAT, without a note', () => {
    const document = issuedInvoice()
    if (document.client === null) throw new Error('the fixture has a client')
    document.client = { ...document.client, vatRegistered: false }
    document.chargesVat = false
    document.lines = document.lines.map((line) => ({ ...line, vatRateBp: null }))
    document.vatGroups = []
    document.amounts = { totalHt: 409449, totalVat: 0, totalTtc: 409449, stampDuty: 1000, withholding: 0, netToPay: 410449 }
    const page = text(render(document))
    expect(page).not.toContain('Récapitulatif TVA')
    expect(page).not.toContain('Total TTC')
    expect(page).not.toContain('19 %')
    expect(page).not.toContain('non facturée')
    expect(page).not.toContain('non assujetti')
    expect(page).not.toContain('HT')
    expect(page).toContain('Désignation Qté P.U. Remise Total')
    expect(page).toContain('Total 409,449 TND')
    expect(page).toContain('Timbre fiscal 1,000 TND')
    expect(page).toContain('NET À PAYER 410,449 TND')
  })

  it('omits the discount column when every discount is 0', () => {
    const document = issuedInvoice()
    document.lines = document.lines.map((line) => ({ ...line, discountBp: 0 }))
    const page = text(render(document))
    expect(page).not.toContain('Remise')
    expect(page).toContain('Désignation Qté P.U. HT TVA Total HT')
  })

  it('writes the client identifier of a foreign client', () => {
    const document = issuedInvoice()
    document.client = { ...document.client!, type: 'foreign', taxId: 'FR12345678901' }
    expect(text(render(document))).toContain('Identifiant : FR12345678901')
  })

  it('does not print the number of its delivery note', () => {
    const document = { ...issuedInvoice(), deliveryNoteId: 4, deliveryNoteNumberText: 'BL-2026/0001' }
    const page = text(render(document))
    expect(page).not.toContain('BL-2026/0001')
    expect(page).not.toContain('Bon de livraison')
  })

  it("prints the client's phone in the client box only when the client has one", () => {
    const document = issuedInvoice()
    for (const phone of [null, '', '   ']) {
      document.client = { ...document.client!, phone }
      // The supplier's own "Tél." line stays; the client box goes from address to matricule.
      expect(text(render(document))).toContain('4000 Sousse Matricule fiscal : 7654321Y/B/M/000')
    }
    document.client = { ...document.client!, phone: '71 234 567' }
    expect(text(render(document))).toContain('Société Carthage Services 5 avenue Habib Bourguiba 4000 Sousse Tél. : 71 234 567 Matricule fiscal')
  })

  it('escapes every interpolated text', () => {
    const document = issuedInvoice()
    document.client = { ...document.client!, name: '<script>alert("x")</script>' }
    document.lines = [{ ...document.lines[0]!, description: 'Câble <b> & "connecteur"' }]
    const html = render(document)
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;')
    expect(html).toContain('Câble &lt;b&gt; &amp; &quot;connecteur&quot;')
  })
})

describe('escapeHtml', () => {
  it('escapes the five HTML special characters', () => {
    expect(escapeHtml(`<a href="x">Tom & Jerry's</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;'
    )
  })
})
