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
    ['invoices:issue', { id: -1 }],
    ['invoices:setPaid', { id: 1 }],
    ['reports:vatSummary', { year: 1999 }],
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
    expect(await dispatch(handlers, 'invoices:createDraft', { clientId: null, operationDate: null, dueDate: null, paymentMethod: null, lines: [] }, env)).toMatchObject({
      ok: false,
      error: { code: 'NO_COMPANY' }
    })
  })

  it('reports the missing mentions of a draft refused at issue', async () => {
    await dispatch(handlers, 'company:save', { legalName: 'A', taxId: '1234567X/A/M/000', address: 'Tunis', vatRegime: 'real' }, env)
    const draft = await dispatch(handlers, 'invoices:createDraft', { clientId: null, operationDate: null, dueDate: null, paymentMethod: null, lines: [] }, env)
    if (!draft.ok) throw new Error(draft.error.message)
    const result = await dispatch(handlers, 'invoices:issue', { id: draft.data.id }, env)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('MISSING_MENTIONS')
      expect(result.error.mentions?.map((mention) => mention.code)).toContain('NO_LINES')
    }
  })

  it('returns null when a save dialog is cancelled', async () => {
    expect(await dispatch(handlers, 'backup:create', undefined, env)).toEqual({ ok: true, data: null })
  })
})
