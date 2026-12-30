/**
 * IPC handlers (task 3.1). Every channel of `IpcContract` has one entry here: a zod
 * schema for its input and the function that serves it. `dispatch` validates the input
 * before the handler runs and turns every outcome into an `IpcResult`, so a wrong
 * payload is rejected in the main process whatever the renderer sends.
 *
 * Payloads a repository validates itself (company, client, product, invoice, settings)
 * pass through as `unknown` inside a checked envelope: parsing them twice would run
 * their transforms twice.
 *
 * Electron-specific work (dialogs, printing, swapping the database file) comes in
 * through `MainEnv`, so this module runs under vitest without Electron.
 */

import type Database from 'better-sqlite3'
import { writeFile } from 'node:fs/promises'
import { z, ZodError } from 'zod'
import { renderDeliveryNoteHtml } from '../shared/delivery-note-html'
import {
  deliveryNoteListFilterSchema,
  invoiceListFilterSchema,
  quoteListFilterSchema,
  type InvoiceDocument
} from '../shared/documents'
import { renderInvoiceHtml } from '../shared/invoice-html'
import { renderQuoteHtml } from '../shared/quote-html'
import type {
  Channel,
  ChannelInput,
  ChannelOutput,
  IpcError,
  IpcResult
} from '../shared/ipc'
import { documentNumberForFileName } from '../shared/numbering'
import { AppError, MissingMentionsError } from './errors'
import {
  createClient,
  deleteClient,
  getClient,
  listClients,
  updateClient
} from './repositories/client'
import { getCompany, saveCompany } from './repositories/company'
import { getDeliveryNote, listDeliveryNotes, requireDeliveryNote } from './repositories/delivery-note'
import { getInvoice, listInvoices, requireInvoice } from './repositories/invoice'
import { getQuote, listQuotes, requireQuote } from './repositories/quote'
import {
  createProduct,
  deleteProduct,
  getProduct,
  listProducts,
  updateProduct
} from './repositories/product'
import {
  getLanguage,
  getNumberFormat,
  getTaxConfig,
  saveLanguage,
  saveNumberFormat,
  saveTaxConfig
} from './repositories/settings'
import { backupDatabase } from './services/backup'
import { createDeliveryNote, deleteDeliveryNote } from './services/delivery-notes'
import {
  createCreditNote,
  createInvoice,
  deleteInvoice,
  setInvoicePaid,
  updateInvoice
} from './services/invoices'
import { createQuote, deleteQuote, updateQuote } from './services/quotes'
import { dashboardSummary } from './services/dashboard'
import { readLogoDataUrl } from './services/logo'

export type FileFilter = { name: string; extensions: string[] }

/** What the handlers need from the running app. */
export type MainEnv = {
  db(): Database.Database
  databasePath: string
  /** The demonstration build (sample data, its own data folder). */
  demo: boolean
  version: string
  /** Today in local time, `YYYY-MM-DD`. */
  today(): string
  /** A save dialog; the chosen path, or `null` when cancelled. */
  saveDialog(options: { title: string; defaultPath: string; filters: FileFilter[] }): Promise<string | null>
  /** An open dialog for one file; the chosen path, or `null` when cancelled. */
  openDialog(options: { title: string; filters: FileFilter[] }): Promise<string | null>
  /** Render `html` to PDF bytes (A4). */
  printPdf(html: string): Promise<Buffer>
  /** Replace the live database with the backup at `file` (see services/backup.ts). */
  restoreDatabase(file: string): void
}

type Handler<C extends Channel> = {
  input: z.ZodType<unknown>
  handle(input: ChannelInput<C>, env: MainEnv): ChannelOutput<C> | Promise<ChannelOutput<C>>
}

export type Handlers = { [C in Channel]: Handler<C> }

const id = z.number().refine((value) => Number.isSafeInteger(value) && value > 0, {
  message: 'id must be a positive whole number'
})
const idInput = z.object({ id })
const none = z.undefined()
const search = z.object({ search: z.string().max(100).optional() })
const withData = z.object({ id, data: z.unknown() })
const printInput = z.object({ id, copy: z.boolean() })

/** `Facture-2026-0001.pdf`, `Avoir-AV-2026-0001.pdf`. */
function pdfFileName(document: InvoiceDocument): string {
  const prefix = document.kind === 'invoice' ? 'Facture' : 'Avoir'
  return `${prefix}-${documentNumberForFileName(document.numberText ?? String(document.id))}.pdf`
}

function printableHtml(db: Database.Database, documentId: number, copy: boolean): { document: InvoiceDocument; html: string } {
  const document = requireInvoice(db, documentId)
  if (document.status !== 'issued') {
    throw new AppError('CONFLICT', 'only a numbered document can be printed; save the invoice first')
  }
  const logo = document.company?.logoPath ?? null
  return { document, html: renderInvoiceHtml(document, { copy, logoDataUrl: logo === null ? null : readLogoDataUrl(logo) }) }
}

/** The printed delivery note and its PDF file name, `BL-2026-0001.pdf`. */
function printableDeliveryNote(db: Database.Database, noteId: number, copy: boolean): { fileName: string; html: string } {
  const note = requireDeliveryNote(db, noteId)
  const logo = note.company.logoPath
  return {
    fileName: `${documentNumberForFileName(note.numberText)}.pdf`,
    html: renderDeliveryNoteHtml(note, { copy, logoDataUrl: logo === null ? null : readLogoDataUrl(logo) })
  }
}

/** The printed quote and its PDF file name, `DV-2026-0001.pdf`. */
function printableQuote(db: Database.Database, quoteId: number): { fileName: string; html: string } {
  const quote = requireQuote(db, quoteId)
  const logo = quote.company.logoPath
  return {
    fileName: `${documentNumberForFileName(quote.numberText)}.pdf`,
    html: renderQuoteHtml(quote, { logoDataUrl: logo === null ? null : readLogoDataUrl(logo) })
  }
}

/** Ask where to save `html` as a PDF named `defaultPath`; the path written, or `null` when cancelled. */
async function exportPdf(env: MainEnv, defaultPath: string, html: string): Promise<string | null> {
  const file = await env.saveDialog({ title: 'PDF', defaultPath, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
  if (file === null) return null
  await writeFile(file, await env.printPdf(html))
  return file
}

export function createHandlers(): Handlers {
  return {
    'app:info': {
      input: none,
      handle: (_input, env) => ({ version: env.version, databasePath: env.databasePath, demo: env.demo })
    },

    'settings:get': {
      input: none,
      handle: (_input, env) => ({
        tax: getTaxConfig(env.db()),
        numbering: getNumberFormat(env.db()),
        language: getLanguage(env.db())
      })
    },
    'settings:saveTax': { input: z.unknown(), handle: (input, env) => saveTaxConfig(env.db(), input) },
    'settings:saveNumbering': { input: z.unknown(), handle: (input, env) => saveNumberFormat(env.db(), input) },
    'settings:saveLanguage': { input: z.unknown(), handle: (input, env) => saveLanguage(env.db(), input) },

    'company:get': { input: none, handle: (_input, env) => getCompany(env.db()) },
    'company:save': { input: z.unknown(), handle: (input, env) => saveCompany(env.db(), input) },
    'company:pickLogo': {
      input: none,
      handle: (_input, env) =>
        env.openDialog({
          title: 'Logo',
          filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'svg', 'webp'] }]
        })
    },
    'company:logoDataUrl': {
      input: z.object({ path: z.string().min(1) }),
      handle: (input) => readLogoDataUrl(input.path)
    },

    'clients:list': { input: search, handle: (input, env) => listClients(env.db(), input) },
    'clients:get': { input: idInput, handle: (input, env) => getClient(env.db(), input.id) },
    'clients:create': { input: z.unknown(), handle: (input, env) => createClient(env.db(), input) },
    'clients:update': { input: withData, handle: (input, env) => updateClient(env.db(), input.id, input.data) },
    'clients:delete': {
      input: idInput,
      handle: (input, env) => {
        deleteClient(env.db(), input.id)
        return null
      }
    },

    'products:list': { input: search, handle: (input, env) => listProducts(env.db(), input) },
    'products:get': { input: idInput, handle: (input, env) => getProduct(env.db(), input.id) },
    'products:create': { input: z.unknown(), handle: (input, env) => createProduct(env.db(), input) },
    'products:update': { input: withData, handle: (input, env) => updateProduct(env.db(), input.id, input.data) },
    'products:delete': {
      input: idInput,
      handle: (input, env) => {
        deleteProduct(env.db(), input.id)
        return null
      }
    },

    'dashboard:summary': { input: none, handle: (_input, env) => dashboardSummary(env.db(), env.today()) },

    'invoices:list': { input: invoiceListFilterSchema, handle: (input, env) => listInvoices(env.db(), input) },
    'invoices:get': { input: idInput, handle: (input, env) => getInvoice(env.db(), input.id) },
    'invoices:create': { input: z.unknown(), handle: (input, env) => createInvoice(env.db(), input) },
    'invoices:update': { input: withData, handle: (input, env) => updateInvoice(env.db(), input.id, input.data) },
    'invoices:delete': {
      input: idInput,
      handle: (input, env) => {
        deleteInvoice(env.db(), input.id)
        return null
      }
    },
    'invoices:createCreditNote': {
      input: idInput,
      handle: (input, env) => createCreditNote(env.db(), input.id, env.today())
    },
    'invoices:setPaid': {
      input: z.object({ id, paidAt: z.string().nullable() }),
      handle: (input, env) => setInvoicePaid(env.db(), input.id, input.paidAt)
    },
    'invoices:previewHtml': {
      input: printInput,
      handle: (input, env) => printableHtml(env.db(), input.id, input.copy).html
    },
    'invoices:exportPdf': {
      input: printInput,
      handle: (input, env) => {
        const { document, html } = printableHtml(env.db(), input.id, input.copy)
        return exportPdf(env, pdfFileName(document), html)
      }
    },

    'deliveryNotes:list': {
      input: deliveryNoteListFilterSchema,
      handle: (input, env) => listDeliveryNotes(env.db(), input)
    },
    'deliveryNotes:get': { input: idInput, handle: (input, env) => getDeliveryNote(env.db(), input.id) },
    'deliveryNotes:create': { input: z.unknown(), handle: (input, env) => createDeliveryNote(env.db(), input) },
    'deliveryNotes:delete': {
      input: idInput,
      handle: (input, env) => {
        deleteDeliveryNote(env.db(), input.id)
        return null
      }
    },
    'deliveryNotes:previewHtml': {
      input: printInput,
      handle: (input, env) => printableDeliveryNote(env.db(), input.id, input.copy).html
    },
    'deliveryNotes:exportPdf': {
      input: printInput,
      handle: (input, env) => {
        const { fileName, html } = printableDeliveryNote(env.db(), input.id, input.copy)
        return exportPdf(env, fileName, html)
      }
    },

    'quotes:list': { input: quoteListFilterSchema, handle: (input, env) => listQuotes(env.db(), input) },
    'quotes:get': { input: idInput, handle: (input, env) => getQuote(env.db(), input.id) },
    'quotes:create': { input: z.unknown(), handle: (input, env) => createQuote(env.db(), input) },
    'quotes:update': { input: withData, handle: (input, env) => updateQuote(env.db(), input.id, input.data) },
    'quotes:delete': {
      input: idInput,
      handle: (input, env) => {
        deleteQuote(env.db(), input.id)
        return null
      }
    },
    'quotes:previewHtml': { input: idInput, handle: (input, env) => printableQuote(env.db(), input.id).html },
    'quotes:exportPdf': {
      input: idInput,
      handle: (input, env) => {
        const { fileName, html } = printableQuote(env.db(), input.id)
        return exportPdf(env, fileName, html)
      }
    },

    'backup:create': {
      input: none,
      handle: async (_input, env) => {
        const file = await env.saveDialog({
          title: 'Backup',
          defaultPath: `millim-sauvegarde-${env.today()}.db`,
          filters: [{ name: 'Millim', extensions: ['db'] }]
        })
        if (file === null) return null
        await backupDatabase(env.db(), file)
        return file
      }
    },
    'backup:restore': {
      input: none,
      handle: async (_input, env) => {
        const file = await env.openDialog({ title: 'Backup', filters: [{ name: 'Millim', extensions: ['db'] }] })
        if (file === null) return false
        env.restoreDatabase(file)
        return true
      }
    }
  }
}

/** Any thrown value as the typed failure the renderer receives. */
export function toIpcError(error: unknown): IpcError {
  if (error instanceof ZodError) {
    return {
      code: 'VALIDATION',
      message: error.issues.map((issue) => issue.message).join('; '),
      issues: error.issues.map((issue) => ({
        path: issue.path.map((part) => (typeof part === 'symbol' ? String(part) : part)),
        message: issue.message
      }))
    }
  }
  if (error instanceof MissingMentionsError) {
    return { code: 'MISSING_MENTIONS', message: error.message, mentions: error.mentions }
  }
  if (error instanceof AppError) return { code: error.code, message: error.message }
  return { code: 'INTERNAL', message: error instanceof Error ? error.message : String(error) }
}

/** Validate `raw` with the channel's schema, run its handler, and wrap the outcome. */
export async function dispatch<C extends Channel>(
  handlers: Handlers,
  channel: C,
  raw: unknown,
  env: MainEnv
): Promise<IpcResult<ChannelOutput<C>>> {
  try {
    const handler = handlers[channel]
    const input = handler.input.parse(raw) as ChannelInput<C>
    return { ok: true, data: await handler.handle(input, env) }
  } catch (error) {
    const ipcError = toIpcError(error)
    if (ipcError.code === 'INTERNAL') console.error(`[ipc] ${channel}:`, error)
    return { ok: false, error: ipcError }
  }
}
