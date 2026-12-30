/**
 * Client repository (task 2.2b): CRUD over the `client` table
 * (`migrations/001_init.sql` 27-36). Every statement is prepared from a literal SQL
 * string with bound parameters; SQL is never assembled from values, including the
 * search pattern, which is bound and escaped for `LIKE`.
 *
 * Validation runs through `clientInputSchema` before any write, so an invalid payload
 * throws the zod error and leaves the table exactly as it was.
 */

import type Database from 'better-sqlite3'
import { clientInputSchema, type Client, type ClientFields } from '../../shared/schemas'
import { AppError } from '../errors'
import { likePattern } from './like'

/** Columns of `client`, in the order the statements below return them. */
type ClientRow = {
  id: number
  type: string
  name: string
  tax_id: string | null
  address: string
  email: string | null
  phone: string | null
  withholding_agent: number
  vat_registered: number
  created_at: string
}

const COLUMNS = 'id, type, name, tax_id, address, email, phone, withholding_agent, vat_registered, created_at'

const SELECT_CLIENT = `SELECT ${COLUMNS} FROM client WHERE id = @id`

const INSERT_CLIENT = `
  INSERT INTO client (type, name, tax_id, address, email, phone, withholding_agent, vat_registered, created_at)
  VALUES (@type, @name, @taxId, @address, @email, @phone, @withholdingAgent, @vatRegistered, @createdAt)
`

// `created_at` is absent on purpose: it is written once by `createClient` and never
// changed. Named @parameters match the schema output keys one for one, so a field
// added to `clientInputSchema` without a column here fails loudly.
const UPDATE_CLIENT = `
  UPDATE client
  SET type = @type, name = @name, tax_id = @taxId, address = @address, email = @email, phone = @phone,
      withholding_agent = @withholdingAgent, vat_registered = @vatRegistered
  WHERE id = @id
`

// Clients are listed ordered by name case-insensitively then id, so names differing
// only by case appear together.
const SELECT_CLIENTS = `
  SELECT ${COLUMNS} FROM client
  ORDER BY name COLLATE NOCASE, id
`
// SQLite's LIKE is already case-insensitive for ASCII; NOCASE is written on the
// compared column so the intent survives a change of collation. `%` and `_` in the
// user's query are escaped by `escapeLike` and matched as ordinary characters.
const SELECT_CLIENTS_SEARCH = `
  SELECT ${COLUMNS} FROM client
  WHERE (name COLLATE NOCASE) LIKE @pattern ESCAPE '\\'
     OR (tax_id COLLATE NOCASE) LIKE @pattern ESCAPE '\\'
  ORDER BY name COLLATE NOCASE, id
`

const COUNT_DOCUMENTS_FOR_CLIENT = `
  SELECT (SELECT COUNT(*) FROM invoice WHERE client_id = @id) AS invoices,
         (SELECT COUNT(*) FROM quote WHERE client_id = @id) AS quotes
`

/** snake_case row -> camelCase field, the only place the two spellings meet. */
function toClient(row: ClientRow): Client {
  return {
    id: row.id,
    // CHECK (type IN ('company', 'individual', 'foreign')) in the migration is what
    // makes this cast safe.
    type: row.type as Client['type'],
    name: row.name,
    taxId: row.tax_id,
    address: row.address,
    email: row.email,
    phone: row.phone,
    withholdingAgent: row.withholding_agent === 1,
    vatRegistered: row.vat_registered === 1,
    createdAt: row.created_at
  }
}

/** SQLite has no boolean: the flags are bound as 0 or 1 (`CHECK (… IN (0, 1))`). */
function toParams(
  data: ClientFields
): Omit<ClientFields, 'withholdingAgent' | 'vatRegistered'> & { withholdingAgent: 0 | 1; vatRegistered: 0 | 1 } {
  return { ...data, withholdingAgent: data.withholdingAgent ? 1 : 0, vatRegistered: data.vatRegistered ? 1 : 0 }
}

/** `null` when the row does not exist. */
function readClient(db: Database.Database, id: number): ClientRow | null {
  return (db.prepare(SELECT_CLIENT).get({ id }) as ClientRow | undefined) ?? null
}

/** Read it again after a write, so the caller always sees what the database holds. */
function requireClient(db: Database.Database, id: number): Client {
  const row = readClient(db, id)
  if (row === null) throw new AppError('NOT_FOUND', `no client with id ${id}`)
  return toClient(row)
}

/** The client with this id, or `null`. */
export function getClient(db: Database.Database, id: number): Client | null {
  const row = readClient(db, id)
  return row === null ? null : toClient(row)
}

/**
 * Validate `input` and insert it as a new client. `created_at` is stamped here and is
 * never touched again. Throws `zod.ZodError` when the input is invalid.
 */
export function createClient(db: Database.Database, input: unknown): Client {
  const data: ClientFields = clientInputSchema.parse(input)
  const createdAt = new Date().toISOString()
  const info = db.prepare(INSERT_CLIENT).run({ ...toParams(data), createdAt })
  return requireClient(db, Number(info.lastInsertRowid))
}

/**
 * Validate `input` and replace the stored values of client `id`. `createdAt` keeps its
 * original value; optional fields absent from `input` become `null`, because the schema
 * parses the whole payload a form submits. Throws `zod.ZodError` when the input is
 * invalid, and `Error` when no client has that id.
 */
export function updateClient(db: Database.Database, id: number, input: unknown): Client {
  const data: ClientFields = clientInputSchema.parse(input)
  db.prepare(UPDATE_CLIENT).run({ ...toParams(data), id })
  // `requireClient` is the existence check: an id that matched no row still matches none.
  return requireClient(db, id)
}

/**
 * Every client, ordered by name case-insensitively then id. `options.search` keeps the
 * clients whose name or tax ID contains it, case-insensitively; `%` and `_` in the
 * search are ordinary characters, and a blank search lists everything.
 */
export function listClients(db: Database.Database, options: { search?: string } = {}): Client[] {
  const pattern = likePattern(options.search)
  const rows =
    pattern === null
      ? (db.prepare(SELECT_CLIENTS).all() as ClientRow[])
      : (db.prepare(SELECT_CLIENTS_SEARCH).all({ pattern }) as ClientRow[])
  return rows.map(toClient)
}

/**
 * Delete client `id`. Refuses while any invoice row (draft or issued) or quote
 * references it, because the client is part of that document's history. Nothing is
 * deleted when a reference exists. Throws `AppError` NOT_FOUND when no client has that
 * id, CONFLICT naming the referencing invoices and/or quotes.
 */
export function deleteClient(db: Database.Database, id: number): void {
  const row = readClient(db, id)
  if (row === null) throw new AppError('NOT_FOUND', `no client with id ${id}`)
  const { invoices, quotes } = db.prepare(COUNT_DOCUMENTS_FOR_CLIENT).get({ id }) as {
    invoices: number
    quotes: number
  }
  if (invoices + quotes > 0) {
    const parts = [
      invoices > 0 ? `${invoices} invoice${invoices === 1 ? '' : 's'}` : '',
      quotes > 0 ? `${quotes} quote${quotes === 1 ? '' : 's'}` : ''
    ].filter((part) => part !== '')
    const total = invoices + quotes
    throw new AppError(
      'CONFLICT',
      `cannot delete client "${row.name}" (id ${id}): ${parts.join(' and ')} reference${total === 1 ? 's' : ''} it`
    )
  }
  db.prepare('DELETE FROM client WHERE id = @id').run({ id })
}
