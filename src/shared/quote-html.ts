/**
 * Printable quote (devis): one standalone French HTML document, printed to an A4 PDF
 * like the invoice (src/shared/invoice-html.ts, whose style, blocks and totals rows it
 * reuses). Pure, no script and no external resource.
 *
 * A quote is not an invoice: four columns (Article, Quantité, Prix unitaire, Prix
 * total) and one total, the sum of the lines. Prices are labelled HT when the invoice
 * of the sale would add VAT (`Quote.pricesExclVat`). No VAT, no amount in words, no
 * stamp duty, no withholding, no net to pay, no payment method and no duplicata; no
 * client box for a quote without client.
 */

import { formatDateFr } from './dates'
import type { Quote } from './documents'
import { clientBlock, escapeHtml, multiline, quantity, STYLE, supplierBlock, totalRow, totalsTableOf } from './invoice-html'
import { formatMillimes } from './money'

export type QuoteHtmlOptions = { logoDataUrl: string | null }

// The article column takes the spare width, so the numbers stay narrow.
const QUOTE_STYLE = `
.lines th:nth-child(1), .lines td:nth-child(1) { inline-size: 100% }
`

/** `ht` is the " HT" suffix of the price headers, empty when the prices include no VAT to add. */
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

export function renderQuoteHtml(quote: Quote, options: QuoteHtmlOptions): string {
  const number = escapeHtml(quote.numberText)
  const ht = quote.pricesExclVat ? ' HT' : ''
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
${totalsTableOf([totalRow(`Total${ht}`, quote.totalHt, 'net')])}
</div>
</main>
</body>
</html>
`
}
