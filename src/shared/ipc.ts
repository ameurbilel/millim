/**
 * The IPC contract (task 3.1): every channel the renderer may call, with its input and
 * output types. The preload exposes exactly `IPC_CHANNELS`, and the main process
 * validates every input with zod before any handler runs (src/main/ipc.ts).
 *
 * This file carries types and one string list only — no zod — because the sandboxed
 * preload imports it and cannot load npm packages.
 */

import type {
  DeliveryNote,
  DeliveryNoteListFilter,
  DeliveryNoteSummary,
  InvoiceDocument,
  InvoiceInput,
  InvoiceListFilter,
  InvoiceSummary,
  Quote,
  QuoteInput,
  QuoteListFilter,
  QuoteSummary
} from './documents'
import type { DashboardSummary } from './dashboard'
import type { MissingMention } from './mandatory-mentions'
import type { NumberFormat } from './numbering'
import type {
  Client,
  ClientInput,
  Company,
  CompanyInput,
  Language,
  Product,
  ProductInput
} from './schemas'
import type { TaxConfig } from './tax-rules'

export type AppInfo = {
  version: string
  /** Where the database file lives, shown in Settings next to backup and restore. */
  databasePath: string
  /** The demonstration build: sample data in a separate data folder. */
  demo: boolean
}

export type AppSettings = {
  tax: TaxConfig
  numbering: NumberFormat
  language: Language
}

export type IdInput = { id: number }

export type IpcContract = {
  'app:info': { input: void; output: AppInfo }

  'settings:get': { input: void; output: AppSettings }
  'settings:saveTax': { input: TaxConfig; output: TaxConfig }
  'settings:saveNumbering': { input: NumberFormat; output: NumberFormat }
  'settings:saveLanguage': { input: Language; output: Language }

  'company:get': { input: void; output: Company | null }
  'company:save': { input: CompanyInput; output: Company }
  /** Opens a file dialog; the chosen image path, or `null` when cancelled. */
  'company:pickLogo': { input: void; output: string | null }
  /** The image at `path` as a data URL for previews, or `null` when it cannot be read. */
  'company:logoDataUrl': { input: { path: string }; output: string | null }

  'clients:list': { input: { search?: string }; output: Client[] }
  'clients:get': { input: IdInput; output: Client | null }
  'clients:create': { input: ClientInput; output: Client }
  'clients:update': { input: { id: number; data: ClientInput }; output: Client }
  'clients:delete': { input: IdInput; output: null }

  'products:list': { input: { search?: string }; output: Product[] }
  'products:get': { input: IdInput; output: Product | null }
  'products:create': { input: ProductInput; output: Product }
  'products:update': { input: { id: number; data: ProductInput }; output: Product }
  'products:delete': { input: IdInput; output: null }

  /** Figures and short lists of the dashboard, as of today. */
  'dashboard:summary': { input: void; output: DashboardSummary }

  'invoices:list': { input: InvoiceListFilter; output: InvoiceSummary[] }
  'invoices:get': { input: IdInput; output: InvoiceDocument | null }
  /** Checks every mention, numbers and saves; refused with MISSING_MENTIONS otherwise. */
  'invoices:create': { input: InvoiceInput; output: InvoiceDocument }
  /** Same checks; the number and issue date stay. */
  'invoices:update': { input: { id: number; data: InvoiceInput }; output: InvoiceDocument }
  'invoices:delete': { input: IdInput; output: null }
  'invoices:createCreditNote': { input: IdInput; output: InvoiceDocument }
  'invoices:setPaid': { input: { id: number; paidAt: string | null }; output: InvoiceDocument }
  /** The printable HTML of an issued document, for the in-app preview. */
  'invoices:previewHtml': { input: { id: number; copy: boolean }; output: string }
  /** Saves the PDF where the user picks; the path, or `null` when cancelled. */
  'invoices:exportPdf': { input: { id: number; copy: boolean }; output: string | null }

  'deliveryNotes:list': { input: DeliveryNoteListFilter; output: DeliveryNoteSummary[] }
  'deliveryNotes:get': { input: IdInput; output: DeliveryNote | null }
  /** Saves the invoice (same checks as `invoices:create`) and its delivery note; returns the note. */
  'deliveryNotes:create': { input: InvoiceInput; output: DeliveryNote }
  /** Deletes the delivery note and its invoice together. */
  'deliveryNotes:delete': { input: IdInput; output: null }
  'deliveryNotes:previewHtml': { input: { id: number; copy: boolean }; output: string }
  /** Saves the PDF where the user picks; the path, or `null` when cancelled. */
  'deliveryNotes:exportPdf': { input: { id: number; copy: boolean }; output: string | null }

  'quotes:list': { input: QuoteListFilter; output: QuoteSummary[] }
  'quotes:get': { input: IdInput; output: Quote | null }
  /** Numbers the quote in the year of its date and saves it. */
  'quotes:create': { input: QuoteInput; output: Quote }
  /** Same checks; the number stays, so the date stays in its year. */
  'quotes:update': { input: { id: number; data: QuoteInput }; output: Quote }
  /** Gives the number back when it was the last one of its series. */
  'quotes:delete': { input: IdInput; output: null }
  /** The printable HTML of a quote, for the in-app preview. */
  'quotes:previewHtml': { input: IdInput; output: string }
  /** Saves the PDF where the user picks; the path, or `null` when cancelled. */
  'quotes:exportPdf': { input: IdInput; output: string | null }

  /** Saves a backup where the user picks; the path, or `null` when cancelled. */
  'backup:create': { input: void; output: string | null }
  /** Replaces the database with a backup the user picks; `false` when cancelled. */
  'backup:restore': { input: void; output: boolean }
}

export type Channel = keyof IpcContract
export type ChannelInput<C extends Channel> = IpcContract[C]['input']
export type ChannelOutput<C extends Channel> = IpcContract[C]['output']

export const IPC_CHANNELS = [
  'app:info',
  'settings:get',
  'settings:saveTax',
  'settings:saveNumbering',
  'settings:saveLanguage',
  'company:get',
  'company:save',
  'company:pickLogo',
  'company:logoDataUrl',
  'clients:list',
  'clients:get',
  'clients:create',
  'clients:update',
  'clients:delete',
  'products:list',
  'products:get',
  'products:create',
  'products:update',
  'products:delete',
  'dashboard:summary',
  'invoices:list',
  'invoices:get',
  'invoices:create',
  'invoices:update',
  'invoices:delete',
  'invoices:createCreditNote',
  'invoices:setPaid',
  'invoices:previewHtml',
  'invoices:exportPdf',
  'deliveryNotes:list',
  'deliveryNotes:get',
  'deliveryNotes:create',
  'deliveryNotes:delete',
  'deliveryNotes:previewHtml',
  'deliveryNotes:exportPdf',
  'quotes:list',
  'quotes:get',
  'quotes:create',
  'quotes:update',
  'quotes:delete',
  'quotes:previewHtml',
  'quotes:exportPdf',
  'backup:create',
  'backup:restore'
] as const satisfies readonly Channel[]

// Compile-time proof that the list names every channel of the contract.
type MissingChannels = Exclude<Channel, (typeof IPC_CHANNELS)[number]>
const everyChannelListed: MissingChannels extends never ? true : MissingChannels = true
void everyChannelListed

export type IpcErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'NO_COMPANY'
  | 'MISSING_MENTIONS'
  | 'INTERNAL'

export type IpcIssue = { path: (string | number)[]; message: string }

export type IpcError = {
  code: IpcErrorCode
  message: string
  /** VALIDATION: one entry per invalid field, `path` as zod reports it. */
  issues?: IpcIssue[]
  /** MISSING_MENTIONS: every Article 18 mention the draft lacks. */
  mentions?: MissingMention[]
}

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: IpcError }

/** What `window.api` holds: one function per channel; a `void` input takes no argument. */
export type MillimApi = {
  [C in Channel]: (
    ...args: ChannelInput<C> extends void ? [] : [ChannelInput<C>]
  ) => Promise<IpcResult<ChannelOutput<C>>>
}
