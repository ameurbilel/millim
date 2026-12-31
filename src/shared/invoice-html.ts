/**
 * Printable invoice and credit note (tasks 6.1 and 6.3): one standalone French HTML
 * document with every Article 18 mention (docs/PLAN.md 15-25), the VAT recap per
 * rate, the logo, the bank details, the payment terms and the amount in words. Pure:
 * src/main/services/pdf.ts loads it in a window with JavaScript off and prints it to
 * an A4 PDF, so the page holds no script and no external resource (the logo arrives
 * as a data URL). Every interpolated text goes through `escapeHtml`.
 */

import { numberToFrenchWords } from './amount-words'
import { formatDateFr } from './dates'
import type { ClientSnapshot, CompanySnapshot, DocumentLine, InvoiceDocument, PaymentMethod } from './documents'
import type { VatGroup } from './invoice-calc'
import { basisPointsToPercent, formatMillimes } from './money'

export type InvoiceHtmlOptions = { copy: boolean; logoDataUrl: string | null }

const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  transfer: 'Virement',
  cheque: 'Chèque',
  cash: 'Espèces',
  card: 'Carte bancaire',
  bill_of_exchange: 'Traite',
  other: 'Autre'
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}

/** Text for an element body or a quoted attribute value. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character)
}

/** Escaped, with the line breaks the user typed (addresses, RIB) kept. */
export const multiline = (value: string): string => escapeHtml(value.trim()).replace(/\r?\n/g, '<br>')

const percent = (basisPoints: number): string => `${basisPointsToPercent(basisPoints)}&nbsp;%`

/** Thousandths as a French quantity: 2000 -> `2`, 1500 -> `1,5`, -250 -> `-0,25`. */
export function quantity(thousandths: number): string {
  const sign = thousandths < 0 ? '-' : ''
  const abs = Math.abs(thousandths)
  const fraction = String(abs % 1000).padStart(3, '0').replace(/0+$/, '')
  const whole = String(Math.trunc(abs / 1000))
  return fraction === '' ? `${sign}${whole}` : `${sign}${whole},${fraction}`
}

/** The page style shared by every printed document (invoice, credit note, delivery note). */
export const STYLE = `
@page { size: A4; margin: 0 }
* { box-sizing: border-box }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact }
body { margin: 0; color: #000; background: #fff; font: 10pt/1.4 "Helvetica Neue", Arial, "Liberation Sans", sans-serif }
.page { padding: 16mm 16mm 22mm; -webkit-box-decoration-break: clone; box-decoration-break: clone }
.head { display: flex; justify-content: space-between; gap: 10mm; align-items: flex-start; padding-block-end: 6mm; border-block-end: 1.5pt solid #000 }
.supplier { flex: 1 1 55% }
.logo { display: block; max-block-size: 22mm; max-inline-size: 60mm; margin-block-end: 3mm }
.supplier-name { font-size: 13pt; font-weight: 700; margin-block-end: 1mm }
.doc { flex: 1 1 45%; text-align: end }
h1 { margin: 0 0 2mm; font-size: 16pt; letter-spacing: 0.5pt }
.copy-label { display: inline-block; margin-block-end: 2mm; padding: 0.5mm 3mm; border: 1.2pt solid #000; font-weight: 700; letter-spacing: 2pt }
.reference { margin: 0 0 2mm; font-weight: 700 }
.dates { margin: 0; display: grid; grid-template-columns: auto auto; justify-content: end; column-gap: 3mm }
.dates dt { color: #333 }
.dates dd { margin: 0; font-weight: 700 }
.client { margin-block: 6mm; margin-inline-start: auto; inline-size: 50%; padding: 3mm 4mm; border: 0.8pt solid #000 }
.client h2, .recap h2 { margin: 0 0 1mm; font-size: 8pt; font-weight: 700; text-transform: uppercase; letter-spacing: 1pt; color: #333 }
.client-name { font-weight: 700; font-size: 11pt }
table { inline-size: 100%; border-collapse: collapse }
tr { break-inside: avoid; page-break-inside: avoid }
th, td { padding: 1.6mm 2mm; text-align: start; vertical-align: top }
th { font-size: 8.5pt; font-weight: 700; background: #eee; border-block: 0.8pt solid #000 }
.lines td { border-block-end: 0.4pt solid #999 }
.num { text-align: end; white-space: nowrap }
.summary { display: flex; justify-content: space-between; align-items: flex-start; gap: 8mm; margin-block-start: 6mm; break-inside: avoid }
.recap { flex: 1 1 50% }
.recap td { border-block-end: 0.4pt solid #999 }
.totals { flex: 0 0 45%; margin-inline-start: auto }
.totals th { background: none; border: 0; font-size: 10pt; font-weight: 400 }
.totals td, .totals th { border-block-end: 0.4pt solid #999 }
.totals .net th, .totals .net td { font-weight: 700; font-size: 11pt; border-block: 1.2pt solid #000; background: #eee }
.words { margin-block: 6mm 0; break-inside: avoid }
.words strong { font-weight: 700 }
.info { margin-block-start: 5mm; break-inside: avoid }
.info p { margin: 0 0 1mm }
.label { color: #333 }
.note { margin-block-start: 5mm; padding: 2mm 3mm; border: 0.6pt dashed #000; break-inside: avoid }
.footer { position: fixed; inset-block-end: 8mm; inset-inline: 16mm; padding-block-start: 2mm; border-block-start: 0.6pt solid #000; text-align: center; font-size: 8pt; color: #333 }
.watermark { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; z-index: 10 }
.watermark span { transform: rotate(-35deg); font-size: 110pt; font-weight: 700; letter-spacing: 8pt; color: #000; opacity: 0.08 }
.signatures { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5mm; margin-block-start: 8mm; break-inside: avoid; page-break-inside: avoid }
.signature { min-block-size: 30mm; padding: 2mm 3mm; border: 0.8pt solid #000 }
.signature h2 { margin: 0; font-size: 9pt; font-weight: 700 }
`

export function supplierBlock(company: CompanySnapshot | null, logoDataUrl: string | null): string {
  const logo = logoDataUrl === null ? '' : `<img class="logo" src="${escapeHtml(logoDataUrl)}" alt="">`
  if (company === null) return `<div class="supplier">${logo}</div>`
  const contact = [
    company.phone === null ? '' : `<div>Tél. : ${escapeHtml(company.phone)}</div>`,
    company.email === null ? '' : `<div>E-mail : ${escapeHtml(company.email)}</div>`
  ].join('')
  return `<div class="supplier">${logo}
  <div class="supplier-name">${escapeHtml(company.legalName)}</div>
  <div>${multiline(company.address)}</div>${contact}
  <div>Matricule fiscal : <strong>${escapeHtml(company.taxId)}</strong></div>
</div>`
}

function documentBlock(document: InvoiceDocument, copy: boolean): string {
  const creditNote = document.kind === 'credit_note'
  const title = `${creditNote ? 'AVOIR' : 'FACTURE'} N° ${escapeHtml(document.numberText ?? '')}`
  const reference =
    creditNote && document.originalNumberText !== null
      ? `<p class="reference">Annule la facture N° ${escapeHtml(document.originalNumberText)}${
          document.originalIssueDate === null ? '' : ` du ${formatDateFr(document.originalIssueDate)}`
        }</p>`
      : ''
  // One date is both the invoice date and the operation date (human decision: labelled "Date").
  const dates = document.date === null ? '' : `<dt>Date :</dt><dd>${formatDateFr(document.date)}</dd>`
  // The delivery note's number is not printed (human decision); the app still links them.
  return `<div class="doc">
  <h1>${title}</h1>${copy ? '\n  <div class="copy-label">DUPLICATA</div>' : ''}${reference}
  <dl class="dates">${dates}</dl>
</div>`
}

export function clientBlock(client: ClientSnapshot | null): string {
  if (client === null) return ''
  const idLabel = client.type === 'foreign' ? 'Identifiant' : 'Matricule fiscal'
  const taxId = client.taxId === null ? '' : `<div>${idLabel} : <strong>${escapeHtml(client.taxId)}</strong></div>`
  // No "Tél." line at all unless the client has a non-blank phone.
  const phoneNumber = client.phone?.trim() ?? ''
  const phone = phoneNumber === '' ? '' : `<div>Tél. : ${escapeHtml(phoneNumber)}</div>`
  return `<section class="client">
  <h2>Client</h2>
  <div class="client-name">${escapeHtml(client.name)}</div>
  <div>${multiline(client.address)}</div>${phone}${taxId}
</section>`
}

/** `ht` is the " HT" suffix of the amount labels, empty for a client not subject to VAT. */
function linesTable(lines: DocumentLine[], showDiscount: boolean, showVat: boolean, ht: string): string {
  const head = [
    '<th>Désignation</th>',
    '<th class="num">Qté</th>',
    `<th class="num">P.U.${ht}</th>`,
    showDiscount ? '<th class="num">Remise</th>' : '',
    showVat ? '<th class="num">TVA</th>' : '',
    `<th class="num">Total${ht}</th>`
  ].join('')
  const rows = lines
    .map((line) =>
      [
        '<tr>',
        `<td>${multiline(line.description)}</td>`,
        `<td class="num">${quantity(line.quantityThousandths)}</td>`,
        `<td class="num">${formatMillimes(line.unitPriceMillimes)}</td>`,
        showDiscount ? `<td class="num">${line.discountBp === 0 ? '' : percent(line.discountBp)}</td>` : '',
        showVat ? `<td class="num">${line.vatRateBp === null ? '' : percent(line.vatRateBp)}</td>` : '',
        `<td class="num">${formatMillimes(line.lineTotalHt)}</td>`,
        '</tr>'
      ].join('')
    )
    .join('\n')
  return `<table class="lines">
<thead><tr>${head}</tr></thead>
<tbody>
${rows}
</tbody>
</table>`
}

/** The "Récapitulatif TVA" table: one row per rate (also printed by the quote). */
export function vatRecap(vatGroups: VatGroup[]): string {
  const rows = vatGroups
    .map(
      (group) =>
        `<tr><td>${percent(group.rateBp)}</td><td class="num">${formatMillimes(group.baseHt)}</td><td class="num">${formatMillimes(group.vat)}</td></tr>`
    )
    .join('\n')
  return `<div class="recap">
  <h2>Récapitulatif TVA</h2>
  <table>
<thead><tr><th>Taux</th><th class="num">Base HT</th><th class="num">Montant TVA</th></tr></thead>
<tbody>
${rows}
</tbody>
  </table>
</div>`
}

/** One row of the totals table; `net` marks the bold amount due. */
export const totalRow = (label: string, value: number, className = ''): string =>
  `<tr${className === '' ? '' : ` class="${className}"`}><th>${label}</th><td class="num">${formatMillimes(value)}</td></tr>`

/** The totals table around `rows` (already rendered by `totalRow`, blanks skipped). */
export function totalsTableOf(rows: string[]): string {
  return `<table class="totals"><tbody>
${rows.filter((value) => value !== '').join('\n')}
</tbody></table>`
}

function totalsTable(document: InvoiceDocument, noVat: boolean, ht: string): string {
  const { amounts } = document
  return totalsTableOf([
    totalRow(`Total${ht}`, amounts.totalHt),
    noVat ? '' : totalRow('Total TVA', amounts.totalVat),
    noVat ? '' : totalRow('Total TTC', amounts.totalTtc),
    amounts.stampDuty === 0 ? '' : totalRow('Timbre fiscal', amounts.stampDuty),
    // Shown with its sign reversed so that the rows add up to the net to pay.
    amounts.withholding === 0 ? '' : totalRow('Retenue à la source', -amounts.withholding),
    totalRow('NET À PAYER', amounts.netToPay, 'net')
  ])
}

const SIGNATURE_LABELS = ['Signature client', 'Signature livreur', 'Signature Sce']

/** Three empty boxes, side by side, to sign the printed invoice or delivery note. */
export const signatureBlock = (): string =>
  `<section class="signatures">${SIGNATURE_LABELS.map((label) => `<div class="signature"><h2>${label}</h2></div>`).join('')}</section>`

function paymentBlock(document: InvoiceDocument): string {
  const rib = document.company?.rib ?? null
  const items = [
    document.paymentMethod === null
      ? ''
      : `<p><span class="label">Mode de paiement :</span> ${PAYMENT_LABELS[document.paymentMethod]}</p>`,
    rib === null ? '' : `<p><span class="label">Coordonnées bancaires (RIB) :</span> ${multiline(rib)}</p>`
  ].join('')
  return items === '' ? '' : `<section class="info">${items}</section>`
}

export function renderInvoiceHtml(document: InvoiceDocument, options: InvoiceHtmlOptions): string {
  const creditNote = document.kind === 'credit_note'
  const noVat = !document.chargesVat
  // Only the flat-rate supplier is explained on the page; a client not subject to VAT
  // gets no note (human decision), the app warns instead.
  const flatRateNote = document.vatRegime === 'flat_rate'
  // For a client not subject to VAT the amounts carry no "HT" (human decision).
  const ht = document.vatRegime === 'real' && document.client?.vatRegistered === false ? '' : ' HT'
  const showDiscount = document.lines.some((line) => line.discountBp !== 0)
  const title = `${creditNote ? 'Avoir' : 'Facture'} N° ${document.numberText ?? ''}`
  // A credit note's amounts are negative; its title already says it is a credit.
  const wordsIntro = creditNote
    ? 'Arrêté le présent avoir à la somme de :'
    : 'Arrêtée la présente facture à la somme de :'
  const company = document.company
  const footer =
    company === null
      ? ''
      : `<footer class="footer">${escapeHtml(company.legalName)} · Matricule fiscal ${escapeHtml(company.taxId)}</footer>`
  return `<!doctype html>
<html lang="fr" dir="ltr">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
${options.copy ? '<div class="watermark" aria-hidden="true"><span>DUPLICATA</span></div>\n' : ''}${footer}
<main class="page">
<header class="head">
${supplierBlock(document.company, options.logoDataUrl)}
${documentBlock(document, options.copy)}
</header>
${clientBlock(document.client)}
${linesTable(document.lines, showDiscount, !noVat, ht)}
<div class="summary">
${noVat ? '' : vatRecap(document.vatGroups)}
${totalsTable(document, noVat, ht)}
</div>
<p class="words">${wordsIntro} <strong>${numberToFrenchWords(Math.abs(document.amounts.netToPay))}</strong></p>
${paymentBlock(document)}
${flatRateNote ? '<p class="note">Fournisseur soumis au régime forfaitaire : TVA non facturée.</p>' : ''}
${creditNote ? '' : signatureBlock()}
</main>
</body>
</html>
`
}
