// TEMPORARY placeholder, replaced by the PDF task (6.1) before delivery.
import type { InvoiceDocument } from './documents'

export type InvoiceHtmlOptions = { copy: boolean; logoDataUrl: string | null }

export function renderInvoiceHtml(document: InvoiceDocument, options: InvoiceHtmlOptions): string {
  void options
  return `<!doctype html><html lang="fr"><body><h1>${document.numberText ?? ''}</h1></body></html>`
}
