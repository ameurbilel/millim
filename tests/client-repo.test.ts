import type Database from 'better-sqlite3'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import { openDatabase } from '../src/main/db'
import {
  createClient,
  deleteClient,
  getClient,
  listClients,
  updateClient
} from '../src/main/repositories/client'
import type { Client } from '../src/shared/schemas'

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url))

// Valid input in the loose written form; createClient stores the normalized one.
const INPUT = {
  type: 'company',
  name: 'Atelier Ferraille SARL',
  address: '12 avenue Hedi Chaker, Tunis',
  taxId: '430900X A/M/000',
  email: 'achats@atelier.tn',
  phone: '+216 71 222 333'
} as const

/** A foreign client: its identifier is not a matricule fiscal and stays as written. */
const FOREIGN_INPUT = {
  type: 'foreign',
  name: 'Ferro Import GmbH',
  address: 'Hafenstrasse 4, Hamburg',
  taxId: ' DE 812 445 019 ',
  email: 'ordering@ferro.example'
} as const

/** Shape `parseTaxId` rejects, whatever the client type. */
const JUNK_TAX_ID = '430900X/A/M/00'

/** ISO-8601 UTC as written by `createClient`. */
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

let db: Database.Database

beforeEach(() => {
  db = openDatabase(':memory:', MIGRATIONS_DIR)
})

afterEach(() => {
  db.close()
})

function clientCount(): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM client').get() as { n: number }).n
}

/**
 * A draft invoice referencing `clientId`, inserted straight into the table: the invoice
 * repository is task 2.2d, and the delete rule only needs a row referencing the client.
 */
function insertDraftInvoice(clientId: number): number {
  const info = db
    .prepare(
      `INSERT INTO invoice (
         kind, status, year, number, operation_date, client_id,
         company_snapshot, client_snapshot, total_ht, total_vat, total_ttc, created_at
       )
       VALUES ('invoice', 'draft', NULL, NULL, '2026-12-20', @clientId, '{}', '{}', 0, 0, 0, @createdAt)`
    )
    .run({ clientId, createdAt: new Date().toISOString() })
  return Number(info.lastInsertRowid)
}

function invoiceCount(): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM invoice').get() as { n: number }).n
}

/** The client a test expects to exist: `null` here is a failure, not a value. */
function storedClient(id: number): Client {
  const client = getClient(db, id)
  if (client === null) throw new Error(`the test expected a client with id ${id}`)
  return client
}

describe('createClient', () => {
  it('round-trips the values that were created', () => {
    const created = createClient(db, INPUT)

    expect(created).toEqual({
      id: 1,
      type: 'company',
      name: 'Atelier Ferraille SARL',
      taxId: '0430900X/A/M/000',
      address: '12 avenue Hedi Chaker, Tunis',
      email: 'achats@atelier.tn',
      phone: '+216 71 222 333',
      withholdingAgent: false,
      vatRegistered: true,
      createdAt: created.createdAt
    } satisfies Client)
    expect(getClient(db, 1)).toEqual(created)
    expect(clientCount()).toBe(1)
  })

  it('stamps createdAt as an ISO-8601 UTC timestamp', () => {
    const created = createClient(db, INPUT)
    expect(created.createdAt).toMatch(ISO_TIMESTAMP)
    expect(storedClient(1).createdAt).toBe(created.createdAt)
  })

  it('assigns a new id to each client', () => {
    const first = createClient(db, INPUT)
    const second = createClient(db, { ...INPUT, name: 'Societe Nouelle' })

    expect(first.id).toBe(1)
    expect(second.id).toBe(2)
    expect(clientCount()).toBe(2)
  })

  it.each([
    ['company', '430900X A/M/000', '0430900X/A/M/000'],
    ['company', '430900xam000', '0430900X/A/M/000'],
    ['individual', '1585111C B/C/001', '1585111C/B/C/001']
  ] as const)('normalizes the tax ID of a %s client', (type, taxId, normalized) => {
    expect(createClient(db, { ...INPUT, type, taxId }).taxId).toBe(normalized)
  })

  it('keeps a foreign tax ID as trimmed free text', () => {
    expect(createClient(db, FOREIGN_INPUT).taxId).toBe('DE 812 445 019')
    expect(createClient(db, { ...FOREIGN_INPUT, taxId: 'FR 123 45' }).taxId).toBe('FR 123 45')
  })

  it('accepts a company client whose payload has no tax ID key', () => {
    const { taxId: _dropped, ...withoutTaxId } = INPUT
    const created = createClient(db, withoutTaxId)

    expect(created.taxId).toBeNull()
    expect(storedClient(created.id).taxId).toBeNull()
  })

  it.each([
    ['empty', ''],
    ['blank', '   ']
  ] as const)('stores a %s tax ID as null', (_label, taxId) => {
    const created = createClient(db, { ...INPUT, taxId })

    expect(created.taxId).toBeNull()
    expect(storedClient(created.id).taxId).toBeNull()
  })

  it('trims the text fields before storing them', () => {
    const created = createClient(db, {
      ...INPUT,
      name: '  Atelier Ferraille SARL  ',
      address: '\n 12 avenue Hedi Chaker, Tunis \t'
    })

    expect(created.name).toBe('Atelier Ferraille SARL')
    expect(created.address).toBe('12 avenue Hedi Chaker, Tunis')
  })

  it('stores blank and absent optional fields as null', () => {
    const created = createClient(db, {
      type: 'individual',
      name: 'Nejib Trabelsi',
      address: '4 citée El Amel, Sfax',
      taxId: '',
      email: '   ',
      phone: ''
    })

    expect(created.taxId).toBeNull()
    expect(created.email).toBeNull()
    expect(created.phone).toBeNull()
    expect(storedClient(created.id).phone).toBeNull()
  })

  it.each([
    ['name', { name: '' }, 'name'],
    ['name', { name: '   ' }, 'name'],
    ['address', { address: '' }, 'address'],
    ['address', { address: '   ' }, 'address']
  ] as const)('rejects an empty %s', (_label, patch, field) => {
    expect(() => createClient(db, { ...INPUT, ...patch })).toThrow(ZodError)
    expect(clientCount()).toBe(0)
    try {
      createClient(db, { ...INPUT, ...patch })
      expect.unreachable('an empty required field must be rejected')
    } catch (error) {
      expect((error as ZodError).issues.some((issue) => issue.path.join('.') === field)).toBe(true)
    }
  })

  it('rejects a type outside company, individual and foreign', () => {
    expect(() => createClient(db, { ...INPUT, type: 'administration' })).toThrow(ZodError)
    expect(clientCount()).toBe(0)
  })

  it('rejects an invalid tax ID for a Tunisian client', () => {
    expect(() => createClient(db, { ...INPUT, taxId: JUNK_TAX_ID })).toThrow(ZodError)
    try {
      createClient(db, { ...INPUT, taxId: JUNK_TAX_ID })
      expect.unreachable('a malformed matricule must be rejected')
    } catch (error) {
      expect((error as ZodError).issues.some((issue) => issue.path.join('.') === 'taxId')).toBe(
        true
      )
    }
    expect(clientCount()).toBe(0)
  })

  it('accepts the same tax ID for a foreign client', () => {
    const created = createClient(db, { ...FOREIGN_INPUT, taxId: JUNK_TAX_ID })
    expect(created.taxId).toBe(JUNK_TAX_ID)
  })

  it('rejects an invalid email', () => {
    expect(() => createClient(db, { ...INPUT, email: 'not-an-email' })).toThrow(ZodError)
    expect(clientCount()).toBe(0)
  })
})

describe('getClient', () => {
  it('returns null for an id that does not exist', () => {
    createClient(db, INPUT)
    expect(getClient(db, 2)).toBeNull()
    expect(getClient(db, 0)).toBeNull()
    expect(getClient(db, -1)).toBeNull()
  })
})

describe('updateClient', () => {
  it('replaces the stored values and keeps createdAt', () => {
    const created = createClient(db, INPUT)
    // A stamp from the past, so an update that rewrote `created_at` could not pass by
    // coincidence of both calls landing in the same millisecond.
    const STAMP = '2019-03-05T08:12:00.000Z'
    db.prepare('UPDATE client SET created_at = @createdAt WHERE id = @id').run({
      createdAt: STAMP,
      id: created.id
    })

    expect(storedClient(created.id).createdAt).toBe(STAMP)
    const updated = updateClient(db, created.id, {
      type: 'individual',
      name: 'Atelier Ferraille',
      address: '9 rue de Carthage, Tunis',
      taxId: '1585111C B/C/001',
      email: '',
      phone: '+216 74 444 555'
    })

    expect(updated).toEqual({
      id: created.id,
      type: 'individual',
      name: 'Atelier Ferraille',
      taxId: '1585111C/B/C/001',
      address: '9 rue de Carthage, Tunis',
      email: null,
      phone: '+216 74 444 555',
      withholdingAgent: false,
      vatRegistered: true,
      createdAt: STAMP
    } satisfies Client)
    expect(getClient(db, created.id)).toEqual(updated)
    expect(clientCount()).toBe(1)
  })

  it('clears the optional fields a new payload leaves out', () => {
    const created = createClient(db, INPUT)
    const updated = updateClient(db, created.id, {
      type: created.type,
      name: created.name,
      address: created.address
    })

    expect([updated.taxId, updated.email, updated.phone]).toEqual([null, null, null])
  })

  it('throws when no client has that id', () => {
    expect(() => updateClient(db, 7, INPUT)).toThrow(/no client with id 7/)
    expect(clientCount()).toBe(0)
  })

  it('leaves the stored client unchanged when a later update is invalid', () => {
    const created = createClient(db, INPUT)
    expect(() => updateClient(db, created.id, { ...INPUT, name: '', taxId: JUNK_TAX_ID })).toThrow(
      ZodError
    )
    expect(getClient(db, created.id)).toEqual(created)
  })

  it('rejects an invalid tax ID for a Tunisian client', () => {
    const created = createClient(db, INPUT)
    expect(() => updateClient(db, created.id, { ...INPUT, taxId: JUNK_TAX_ID })).toThrow(ZodError)
    expect(storedClient(created.id).taxId).toBe('0430900X/A/M/000')
  })
})

describe('VAT status (assujetti à la TVA)', () => {
  const PRIVATE_PERSON = { type: 'individual', name: 'Mme Ben Salah', address: 'Bizerte' } as const

  it('takes a client as subject to VAT when the payload does not say', () => {
    expect(createClient(db, PRIVATE_PERSON).vatRegistered).toBe(true)
    expect(createClient(db, FOREIGN_INPUT).vatRegistered).toBe(true)
  })

  it('stores false for a client whose identifier does not decide it', () => {
    const person = createClient(db, { ...PRIVATE_PERSON, vatRegistered: false })
    const foreign = createClient(db, { ...FOREIGN_INPUT, vatRegistered: false })
    expect(storedClient(person.id).vatRegistered).toBe(false)
    expect(storedClient(foreign.id).vatRegistered).toBe(false)
  })

  it.each([
    ['430900X A/M/000', true],
    ['430900X B/M/000', true],
    ['430900X P/M/000', true],
    ['430900X D/M/000', true],
    ['430900X N/M/000', false]
  ] as const)('reads matricule %s as subject to VAT: %s', (taxId, expected) => {
    expect(createClient(db, { ...INPUT, taxId }).vatRegistered).toBe(expected)
    expect(createClient(db, { ...INPUT, taxId, vatRegistered: expected }).vatRegistered).toBe(expected)
  })

  it('keeps an explicit value that differs from the VAT code of the matricule', () => {
    const overriddenN = createClient(db, { ...INPUT, taxId: '430900X N/M/000', vatRegistered: true })
    const overriddenA = createClient(db, { ...INPUT, vatRegistered: false })
    expect(storedClient(overriddenN.id).vatRegistered).toBe(true)
    expect(storedClient(overriddenA.id).vatRegistered).toBe(false)
  })

  it('lets an edit change the status, with or without a matricule', () => {
    const created = createClient(db, PRIVATE_PERSON)
    expect(updateClient(db, created.id, { ...PRIVATE_PERSON, vatRegistered: false }).vatRegistered).toBe(false)
    expect(updateClient(db, created.id, { ...PRIVATE_PERSON, vatRegistered: true }).vatRegistered).toBe(true)
    // A matricule added without a value proposes its code; an explicit value overrides it.
    expect(updateClient(db, created.id, { ...PRIVATE_PERSON, taxId: '1585111C N/C/001' }).vatRegistered).toBe(false)
    const overridden = updateClient(db, created.id, { ...PRIVATE_PERSON, taxId: '1585111C N/C/001', vatRegistered: true })
    expect(overridden.vatRegistered).toBe(true)
    expect(storedClient(created.id).vatRegistered).toBe(true)
  })
})

describe('listClients', () => {
  it('lists every client ordered by name case-insensitively then id', () => {
    const delta = createClient(db, { ...INPUT, name: 'delta' })
    const alpha = createClient(db, { ...INPUT, name: 'Alpha' })
    const alphaSecond = createClient(db, { ...INPUT, name: 'ALPHA second' })
    const alphaLower = createClient(db, { ...INPUT, name: 'alpha' })

    expect(listClients(db).map((client) => client.id)).toEqual([
      alpha.id,
      alphaLower.id,
      alphaSecond.id,
      delta.id
    ])
  })

  it('searches a part of the name', () => {
    const atelier = createClient(db, INPUT)
    createClient(db, { ...INPUT, name: 'Ferro Import GmbH', type: 'foreign' })

    expect(listClients(db, { search: 'ferrail' }).map((client) => client.id)).toEqual([atelier.id])
  })

  it('searches a part of the tax ID', () => {
    const atelier = createClient(db, INPUT)
    createClient(db, { ...INPUT, name: 'Autre Atelier', taxId: '1585111C B/C/001' })

    expect(listClients(db, { search: '900x' }).map((client) => client.id)).toEqual([atelier.id])
    expect(listClients(db, { search: 'C/B/C' }).map((client) => client.id)).toHaveLength(1)
  })

  it('searches case-insensitively in the name and in the tax ID', () => {
    const atelier = createClient(db, INPUT)

    expect(listClients(db, { search: 'ATELIER' }).map((client) => client.id)).toEqual([atelier.id])
    expect(listClients(db, { search: 'atElIeR fErRaIl' }).map((client) => client.id)).toEqual([
      atelier.id
    ])
    expect(listClients(db, { search: 'a/m/000' }).map((client) => client.id)).toEqual([atelier.id])
    expect(listClients(db, { search: 'A/M/000' }).map((client) => client.id)).toEqual([atelier.id])
  })

  it.each([
    ['%', 'Atelier 100% Diesel', 'Atelier 100% Diesel'],
    ['_', 'Tractor_Parts SARL', 'Tractor_Parts SARL'],
    ['\\', 'Route \\ Basse', 'Route \\ Basse']
  ] as const)('treats %s in the search as an ordinary character', (needle, name, expected) => {
    const literal = createClient(db, { ...INPUT, name })
    createClient(db, { ...INPUT, name: 'Atelier Diesel', taxId: '' })

    const ids = listClients(db, { search: needle }).map((client) => client.id)
    expect(ids).toEqual([literal.id])
    expect(listClients(db, { search: needle }).map((client) => client.name)).toEqual([expected])
  })

  it.each([
    ['no options', undefined],
    ['an empty search', ''],
    ['a blank search', '   ']
  ] as const)('lists everything with %s', (_label, search) => {
    const first = createClient(db, INPUT)
    const second = createClient(db, { ...INPUT, name: 'Autre Fournisseur' })
    const noTaxId = createClient(db, { ...INPUT, name: 'Vendeur ambulant', taxId: '' })

    expect(listClients(db, { search }).map((client) => client.id)).toEqual([
      first.id,
      second.id,
      noTaxId.id
    ])
  })

  it('finds a client with no tax ID by name', () => {
    const noTaxId = createClient(db, { ...INPUT, name: 'Vendeur ambulant', taxId: '' })

    expect(listClients(db, { search: 'ambulant' }).map((client) => client.id)).toEqual([noTaxId.id])
  })
})

describe('deleteClient', () => {
  it('deletes a client no invoice references', () => {
    const created = createClient(db, INPUT)
    deleteClient(db, created.id)

    expect(getClient(db, created.id)).toBeNull()
    expect(clientCount()).toBe(0)
    expect(listClients(db)).toEqual([])
  })

  it('refuses to delete a client a draft invoice references', () => {
    const created = createClient(db, INPUT)
    const invoiceId = insertDraftInvoice(created.id)

    expect(() => deleteClient(db, created.id)).toThrow(/invoice/i)
    expect(storedClient(created.id).name).toBe('Atelier Ferraille SARL')
    expect(invoiceCount()).toBe(1)
    expect(
      db.prepare('SELECT client_id FROM invoice WHERE id = @id').get({ id: invoiceId })
    ).toEqual({ client_id: created.id })
  })

  it('refuses to delete a client an issued invoice references', () => {
    const created = createClient(db, INPUT)
    const invoiceId = insertDraftInvoice(created.id)
    db.prepare(
      `UPDATE invoice
       SET status = 'issued', year = 2026, number = 1, number_text = '2026/0001',
           issue_date = '2026-12-20'
       WHERE id = @id`
    ).run({ id: invoiceId })

    expect(db.prepare(`SELECT status FROM invoice WHERE id = @id`).get({ id: invoiceId })).toEqual({
      status: 'issued'
    })
    expect(() => deleteClient(db, created.id)).toThrow(/invoice/i)
    expect(clientCount()).toBe(1)
    expect(invoiceCount()).toBe(1)
  })

  it('names the client and the number of invoices in the refusal', () => {
    const created = createClient(db, INPUT)
    insertDraftInvoice(created.id)
    insertDraftInvoice(created.id)

    expect(() => deleteClient(db, created.id)).toThrow(
      'cannot delete client "Atelier Ferraille SARL" (id 1): 2 invoices reference it'
    )
  })

  it('refuses to delete a client a quote references, naming invoices and quotes', () => {
    const created = createClient(db, INPUT)
    const insertQuote = db.prepare(
      `INSERT INTO quote (year, number, number_text, date, client_id, company_snapshot, client_snapshot,
                          total_ht, total_vat, total_ttc, created_at)
       VALUES (2026, @number, 'DV', '2026-12-20', @clientId, '{}', '{}', 0, 0, 0, '2026-12-20T00:00:00.000Z')`
    )
    insertQuote.run({ number: 1, clientId: created.id })

    expect(() => deleteClient(db, created.id)).toThrow(
      'cannot delete client "Atelier Ferraille SARL" (id 1): 1 quote references it'
    )
    insertQuote.run({ number: 2, clientId: created.id })
    insertDraftInvoice(created.id)
    expect(() => deleteClient(db, created.id)).toThrow(
      'cannot delete client "Atelier Ferraille SARL" (id 1): 1 invoice and 2 quotes reference it'
    )
    expect(clientCount()).toBe(1)
  })

  it('throws when no client has that id', () => {
    expect(() => deleteClient(db, 3)).toThrow(/no client with id 3/)
    expect(clientCount()).toBe(0)
  })
})
