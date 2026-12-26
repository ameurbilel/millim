/**
 * Printable delivery note (bon de livraison): one standalone French HTML document,
 * printed to an A4 PDF like the invoice (src/shared/invoice-html.ts, whose style and
 * blocks it reuses). Pure, no script and no external resource.
 *
 * CTVA art. 18 § III-3: the note stands in for the invoice during transport with its
 * date, the names and addresses of the supplier and of the client, and the nature and
 * quantity of the goods. It is not valued: no price, no VAT, no total, no net to pay
 * and no stamp duty are printed. The client signs the "Reçu conforme" box on delivery.
 */

import { formatDateFr } from './dates'
import type { DeliveryNote } from './documents'
import { clientBlock, escapeHtml, multiline, quantity, STYLE, supplierBlock } from './invoice-html'

export type DeliveryNoteHtmlOptions = { copy: boolean; logoDataUrl: string | null }

const RECEIPT_STYLE = `
.receipt { margin-block-start: 10mm; margin-inline-start: auto; inline-size: 50%; padding: 3mm 4mm; border: 0.8pt solid #000; break-inside: avoid }
.receipt h2 { margin: 0 0 2mm; font-size: 8pt; font-weight: 700; text-transform: uppercase; letter-spacing: 1pt; color: #333 }
.receipt p { margin: 0 0 2mm }
.signature { block-size: 22mm }
.lines th:nth-child(2), .lines td:nth-child(2) { inline-size: 100% }
`

function linesTable(note: DeliveryNote): string {
  const rows = note.lines
    .map(
      (line) =>
        `<tr><td class="num">${line.position}</td><td>${multiline(line.description)}</td><td class="num">${quantity(line.quantityThousandths)}</td></tr>`
    )
    .join('\n')
  return `<table class="lines">
<thead><tr><th class="num">N°</th><th>Désignation</th><th class="num">Quantité</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>`
}

export function renderDeliveryNoteHtml(note: DeliveryNote, options: DeliveryNoteHtmlOptions): string {
  const number = escapeHtml(note.numberText)
  return `<!doctype html>
<html lang="fr" dir="ltr">
<head>
<meta charset="utf-8">
<title>Bon de livraison N° ${number}</title>
<style>${STYLE}${RECEIPT_STYLE}</style>
</head>
<body>
${options.copy ? '<div class="watermark" aria-hidden="true"><span>DUPLICATA</span></div>\n' : ''}<footer class="footer">${escapeHtml(note.company.legalName)} · Matricule fiscal ${escapeHtml(note.company.taxId)}</footer>
<main class="page">
<header class="head">
${supplierBlock(note.company, options.logoDataUrl)}
<div class="doc">
  <h1>BON DE LIVRAISON N° ${number}</h1>${options.copy ? '\n  <div class="copy-label">DUPLICATA</div>' : ''}
  <dl class="dates"><dt>Date :</dt><dd>${formatDateFr(note.date)}</dd></dl>
</div>
</header>
${clientBlock(note.client)}
${linesTable(note)}
<section class="receipt">
  <h2>Reçu conforme</h2>
  <p>Date :</p>
  <p>Signature et cachet du destinataire :</p>
  <div class="signature"></div>
</section>
</main>
</body>
</html>
`
}
