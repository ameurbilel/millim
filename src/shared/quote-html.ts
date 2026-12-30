/**
 * Printable quote (devis): one standalone French HTML document, printed to an A4 PDF
 * like the invoice (src/shared/invoice-html.ts, whose style, blocks, VAT recap and
 * totals rows it reuses). Pure, no script and no external resource.
 *
 * A quote is not an invoice: four columns (Article, Quantité, Prix unitaire, Prix
 * total), then the VAT recap and totals as the invoice prints them, ending on the total
 * due (Total TTC, or a single Total when no VAT is charged). No stamp duty, no
 * withholding, no net to pay, no payment method and no duplicata.
 */

import { numberToFrenchWords } from './amount-words'
import { formatDateFr } from './dates'
import type { Quote } from './documents'
import {
  clientBlock,
  escapeHtml,
  multiline,
  quantity,
  STYLE,
  supplierBlock,
  totalRow,
  totalsTableOf,
  vatRecap
} from './invoice-html'
import { formatMillimes } from './money'

export type QuoteHtmlOptions = { logoDataUrl: string | null }

// The article column takes the spare width, so the numbers stay narrow.
const QUOTE_STYLE = `
.lines th:nth-child(1), .lines td:nth-child(1) { inline-size: 100% }
`

/** `ht` is the " HT" suffix of the price headers, empty when no VAT is charged. */
function linesTable(quote: Quote, ht: string): string {
  const rows = quote.lines
    .map(
      (line) =>
        `<tr><td>${multiline(line.description)}</td><td class="num">${quantity(line.quantityThousandths)}</td><td class="num">${formatMillimes(line.unitPriceMillimes)}</td><td class="num">${formatMillimes(line.lineTotalHt)}</td></tr>`
    )
    .join('\n')
  return `<table class="lines">
<thead><tr><th>Article</th><th class="num">Quantité</th><th class="num">Prix unitaire${ht}</th><th class="num">Prix total${ht}</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>`
}

function totalsTable(quote: Quote): string {
  const { amounts } = quote
  if (!quote.chargesVat) return totalsTableOf([totalRow('Total', amounts.totalTtc, 'net')])
  return totalsTableOf([
    totalRow('Total HT', amounts.totalHt),
    totalRow('Total TVA', amounts.totalVat),
    totalRow('Total TTC', amounts.totalTtc, 'net')
  ])
}

export function renderQuoteHtml(quote: Quote, options: QuoteHtmlOptions): string {
  const number = escapeHtml(quote.numberText)
  const ht = quote.chargesVat ? ' HT' : ''
  return `<!doctype html>
<html lang="fr" dir="ltr">
<head>
<meta charset="utf-8">
<title>Devis N° ${number}</title>
<style>${STYLE}${QUOTE_STYLE}</style>
</head>
<body>
<footer class="footer">${escapeHtml(quote.company.legalName)} · Matricule fiscal ${escapeHtml(quote.company.taxId)}</footer>
<main class="page">
<header class="head">
${supplierBlock(quote.company, options.logoDataUrl)}
<div class="doc">
  <h1>DEVIS N° ${number}</h1>
  <dl class="dates"><dt>Date :</dt><dd>${formatDateFr(quote.date)}</dd></dl>
</div>
</header>
${clientBlock(quote.client)}
${linesTable(quote, ht)}
<div class="summary">
${quote.chargesVat ? vatRecap(quote.vatGroups) : ''}
${totalsTable(quote)}
</div>
<p class="words">Arrêté le présent devis à la somme de : <strong>${numberToFrenchWords(quote.amounts.totalTtc)}</strong></p>
${quote.vatRegime === 'flat_rate' ? '<p class="note">Fournisseur soumis au régime forfaitaire : TVA non facturée.</p>' : ''}
</main>
</body>
</html>
`
}
