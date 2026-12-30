import type Database from 'better-sqlite3'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db'
import { createHandlers, dispatch, type MainEnv } from '../src/main/ipc'
import { IPC_CHANNELS } from '../src/shared/ipc'

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url))

let db: Database.Database
let env: MainEnv
const handlers = createHandlers()

beforeEach(() => {
  db = openDatabase(':memory:', MIGRATIONS_DIR)
  env = {
    db: () => db,
    databasePath: ':memory:',
    demo: false,
    version: '0.0.0-test',
    today: () => '2026-12-20',
    saveDialog: async () => null,
    openDialog: async () => null,
    printPdf: async () => Buffer.from(''),
    restoreDatabase: () => undefined
  }
})

afterEach(() => {
  db.close()
})

describe('IPC dispatch (task 3.1)', () => {
  it('has one handler per channel of the contract', () => {
    expect(Object.keys(handlers).sort()).toEqual([...IPC_CHANNELS].sort())
  })

  it.each([
    ['clients:get', { id: 'one' }],
    ['clients:get', undefined],
    ['invoices:update', { id: -1, data: {} }],
    ['invoices:delete', { id: 0 }],
    ['invoices:setPaid', { id: 1 }],
    ['invoices:list', { status: 'paid' }],
    ['app:info', { unexpected: true }]
  ] as const)('rejects %s with the wrong payload %j before any handler runs', async (channel, raw) => {
    const result = await dispatch(handlers, channel, raw, env)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('VALIDATION')
  })

  it('returns field issues for an invalid client payload, and writes nothing', async () => {
    const result = await dispatch(handlers, 'clients:create', { type: 'company', name: ' ', address: 'x' }, env)
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION', issues: [{ path: ['name'] }] } })
    expect(db.prepare('SELECT COUNT(*) AS n FROM client').pluck().get()).toBe(0)
  })

  it('serves a valid call and reports typed failures', async () => {
    expect(await dispatch(handlers, 'app:info', undefined, env)).toEqual({
      ok: true,
      data: { version: '0.0.0-test', databasePath: ':memory:', demo: false }
    })
    expect(await dispatch(handlers, 'invoices:create', { clientId: null, date: '2026-12-20', paymentMethod: null, lines: [] }, env)).toMatchObject({
      ok: false,
      error: { code: 'NO_COMPANY' }
    })
  })

  it('reports the missing mentions of an invoice refused at save', async () => {
    await dispatch(handlers, 'company:save', { legalName: 'A', taxId: '1234567X/A/M/000', address: 'Tunis', vatRegime: 'real' }, env)
    const result = await dispatch(handlers, 'invoices:create', { clientId: null, date: '2026-12-20', paymentMethod: null, lines: [] }, env)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('MISSING_MENTIONS')
      expect(result.error.mentions?.map((mention) => mention.code)).toContain('NO_LINES')
    }
  })

  it('creates a delivery note with its invoice and offers BL-2026-0001.pdf on export', async () => {
    await dispatch(handlers, 'company:save', { legalName: 'A', taxId: '1234567X/A/M/000', address: 'Tunis', vatRegime: 'real' }, env)
    const client = await dispatch(handlers, 'clients:create', { type: 'individual', name: 'B', address: 'Sfax' }, env)
    if (!client.ok) throw new Error(client.error.message)
    const line = { description: 'Chaise', quantityThousandths: 1000, unitPriceMillimes: 1000, discountBp: 0, vatRateBp: 1900 }
    const created = await dispatch(
      handlers,
      'deliveryNotes:create',
      { clientId: client.data.id, date: '2026-12-20', paymentMethod: null, lines: [line] },
      env
    )
    if (!created.ok) throw new Error(created.error.message)
    expect(created.data.numberText).toBe('BL-2026/0001')

    let defaultPath = ''
    env.saveDialog = async (options) => {
      defaultPath = options.defaultPath
      return null
    }
    expect(await dispatch(handlers, 'deliveryNotes:exportPdf', { id: created.data.id, copy: false }, env)).toEqual({
      ok: true,
      data: null
    })
    expect(defaultPath).toBe('BL-2026-0001.pdf')
    expect(await dispatch(handlers, 'deliveryNotes:delete', { id: created.data.id }, env)).toEqual({ ok: true, data: null })
    expect(await dispatch(handlers, 'invoices:get', { id: created.data.invoiceId }, env)).toEqual({ ok: true, data: null })
  })

  it('creates a quote, previews it and offers DV-2026-0001.pdf on export', async () => {
    await dispatch(handlers, 'company:save', { legalName: 'A', taxId: '1234567X/A/M/000', address: 'Tunis', vatRegime: 'real' }, env)
    const client = await dispatch(handlers, 'clients:create', { type: 'individual', name: 'B', address: 'Sfax' }, env)
    if (!client.ok) throw new Error(client.error.message)
    const line = { description: 'Chaise', quantityThousandths: 1000, unitPriceMillimes: 1000, vatRateBp: 1900 }
    const created = await dispatch(handlers, 'quotes:create', { clientId: client.data.id, date: '2026-12-20', lines: [line] }, env)
    if (!created.ok) throw new Error(created.error.message)
    expect(created.data.numberText).toBe('DV-2026/0001')
    expect(await dispatch(handlers, 'quotes:list', {}, env)).toMatchObject({ ok: true, data: [{ id: created.data.id }] })

    const preview = await dispatch(handlers, 'quotes:previewHtml', { id: created.data.id }, env)
    expect(preview.ok && preview.data.includes('DEVIS N° DV-2026/0001')).toBe(true)
    let defaultPath = ''
    env.saveDialog = async (options) => {
      defaultPath = options.defaultPath
      return null
    }
    expect(await dispatch(handlers, 'quotes:exportPdf', { id: created.data.id }, env)).toEqual({ ok: true, data: null })
    expect(defaultPath).toBe('DV-2026-0001.pdf')
    expect(await dispatch(handlers, 'quotes:delete', { id: created.data.id }, env)).toEqual({ ok: true, data: null })
    expect(await dispatch(handlers, 'quotes:get', { id: created.data.id }, env)).toEqual({ ok: true, data: null })
  })

  it('returns null when a save dialog is cancelled', async () => {
    expect(await dispatch(handlers, 'backup:create', undefined, env)).toEqual({ ok: true, data: null })
  })
})
