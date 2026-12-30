import type Database from 'better-sqlite3'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db'
import { peekNextNumber, takeNextNumber } from '../src/main/services/sequence'

/**
 * `peek` and `take` are the service seen through `unknown` kind and year parameters, the
 * way a value coming from `setting`, from IPC or from a hand-edited row reaches it. Where
 * the arguments are known the typed functions are called directly.
 */
const peek = peekNextNumber as unknown as (
  db: Database.Database,
  kind: unknown,
  year: unknown
) => number
const take = takeNextNumber as unknown as (
  db: Database.Database,
  kind: unknown,
  year: unknown
) => number

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url))

const TRANSACTION_MESSAGE = 'takeNextNumber must run inside a transaction'
const RANGE_MESSAGE = 'document year must be a whole number between 2000 and 9999'
const KIND_MESSAGE = 'document kind must be one of: invoice, credit_note'

let db: Database.Database

beforeEach(() => {
  db = openDatabase(':memory:', MIGRATIONS_DIR)
})

afterEach(() => {
  db.close()
})

/** `last_number` of the (kind, year) row, or null when the pair has no row at all. */
function storedLastNumber(kind: unknown, year: unknown): number | null {
  const row = db
    .prepare('SELECT last_number FROM sequence WHERE kind = @kind AND year = @year')
    .get({ kind, year }) as { last_number: number } | undefined
  return row === undefined ? null : row.last_number
}

function sequenceRowCount(): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM sequence').get() as { n: number }).n
}

/** Run `body` inside a transaction and hand back its result. */
function inTransaction<T>(body: () => T): T {
  return db.transaction(body)()
}

/** Run `body` inside a transaction that always fails, so its rollback is the point. */
function rolledBack(body: () => void, failure: string): void {
  expect(() => db.transaction(body)()).toThrow(failure)
}

describe('peekNextNumber', () => {
  it('reports 1 for a (kind, year) pair that has never been used', () => {
    expect(peek(db, 'invoice', 2026)).toBe(1)
    expect(peek(db, 'credit_note', 2026)).toBe(1)
  })

  it('creates no row and consumes nothing', () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect(peek(db, 'invoice', 2026)).toBe(1)
    }

    expect(sequenceRowCount()).toBe(0)
    expect(storedLastNumber('invoice', 2026)).toBeNull()
    // The counter a peek described is still free: the first take really is 1.
    expect(inTransaction(() => takeNextNumber(db, 'invoice', 2026))).toBe(1)
  })

  it('reports last_number + 1 once numbers have been taken', () => {
    const taken = inTransaction(() => [
      takeNextNumber(db, 'invoice', 2026),
      takeNextNumber(db, 'invoice', 2026),
      takeNextNumber(db, 'invoice', 2026)
    ])

    expect(taken).toEqual([1, 2, 3])
    expect(peek(db, 'invoice', 2026)).toBe(4)
    expect(storedLastNumber('invoice', 2026)).toBe(3)
  })

  it('peeks exactly the number the next take hands out', () => {
    expect(peek(db, 'invoice', 2027)).toBe(1)
    expect(inTransaction(() => takeNextNumber(db, 'invoice', 2027))).toBe(1)
    expect(peek(db, 'invoice', 2027)).toBe(2)
    expect(inTransaction(() => takeNextNumber(db, 'invoice', 2027))).toBe(2)
  })

  it('reads a hand-written counter instead of assuming it starts at 1', () => {
    db.prepare('INSERT INTO sequence (kind, year, last_number) VALUES (@kind, @year, @last)')
      .run({ kind: 'invoice', year: 2026, last: 41 })

    expect(peek(db, 'invoice', 2026)).toBe(42)
    expect(inTransaction(() => takeNextNumber(db, 'invoice', 2026))).toBe(42)
  })

  it('peeks each kind and year separately', () => {
    inTransaction(() => takeNextNumber(db, 'invoice', 2026))
    inTransaction(() => takeNextNumber(db, 'invoice', 2026))
    inTransaction(() => takeNextNumber(db, 'credit_note', 2026))

    expect(peek(db, 'invoice', 2026)).toBe(3)
    expect(peek(db, 'credit_note', 2026)).toBe(2)
    expect(peek(db, 'invoice', 2027)).toBe(1)
  })

  it.each([
    ['order', 'an unknown kind'],
    ['Facture', 'a French label'],
    ['INVOICE', 'the right kind in upper case'],
    ['', 'an empty kind'],
    [null, 'null'],
    [undefined, 'undefined'],
    [42, 'a number']
  ])('rejects %s: %s', (kind, _label) => {
    expect(() => peek(db, kind, 2026)).toThrow(RangeError)
    expect(() => peek(db, kind, 2026)).toThrow(KIND_MESSAGE)
    expect(sequenceRowCount()).toBe(0)
  })

  it.each([1999, 10000, 0, -1, 2026.5, Number.NaN, '2026', null, undefined])(
    'rejects the invalid year %s',
    (year) => {
      expect(() => peek(db, 'invoice', year)).toThrow(RANGE_MESSAGE)
      expect(sequenceRowCount()).toBe(0)
    }
  )
})

describe('takeNextNumber', () => {
  it('hands out 1 as the first number of a (kind, year) pair', () => {
    expect(inTransaction(() => takeNextNumber(db, 'invoice', 2026))).toBe(1)
    expect(storedLastNumber('invoice', 2026)).toBe(1)
  })

  it('gives 1..100 to 100 numbers taken one transaction each, with no gap and no duplicate', () => {
    const taken: number[] = []
    for (let attempt = 0; attempt < 100; attempt += 1) {
      taken.push(inTransaction(() => takeNextNumber(db, 'invoice', 2026)))
    }

    expect(taken).toEqual(Array.from({ length: 100 }, (_, index) => index + 1))
    expect(new Set(taken).size).toBe(100)
    expect(storedLastNumber('invoice', 2026)).toBe(100)
    // One row per (kind, year): the counter never spreads over several rows.
    expect(sequenceRowCount()).toBe(1)
  })

  it('continues from a hand-written counter', () => {
    db.prepare('INSERT INTO sequence (kind, year, last_number) VALUES (@kind, @year, @last)')
      .run({ kind: 'invoice', year: 2026, last: 41 })

    expect(inTransaction(() => takeNextNumber(db, 'invoice', 2026))).toBe(42)
    expect(storedLastNumber('invoice', 2026)).toBe(42)
  })

  it('consumes nothing when the transaction that took the number fails', () => {
    rolledBack(() => {
      // Whatever makes an issue fail after the number was taken: a missing Article 18
      // mention, a line the client rejected.
      takeNextNumber(db, 'invoice', 2026)
      throw new Error('the invoice was rejected after its number was taken')
    }, 'the invoice was rejected after its number was taken')

    expect(storedLastNumber('invoice', 2026)).toBeNull()
    expect(sequenceRowCount()).toBe(0)
    // No gap: the retried invoice gets the number the failed one did not use.
    expect(inTransaction(() => takeNextNumber(db, 'invoice', 2026))).toBe(1)
  })

  it('keeps a committed number when a later transaction rolls back', () => {
    expect(inTransaction(() => takeNextNumber(db, 'invoice', 2026))).toBe(1)

    rolledBack(() => {
      takeNextNumber(db, 'invoice', 2026)
      throw new Error('the second invoice failed')
    }, 'the second invoice failed')

    expect(storedLastNumber('invoice', 2026)).toBe(1)
    expect(inTransaction(() => takeNextNumber(db, 'invoice', 2026))).toBe(2)
  })

  it('throws outside a transaction and changes nothing', () => {
    expect(db.inTransaction).toBe(false)
    expect(() => takeNextNumber(db, 'invoice', 2026)).toThrow(Error)
    expect(() => takeNextNumber(db, 'invoice', 2026)).toThrow(TRANSACTION_MESSAGE)
    expect(db.inTransaction).toBe(false)
    expect(sequenceRowCount()).toBe(0)
    expect(storedLastNumber('invoice', 2026)).toBeNull()
    expect(peek(db, 'invoice', 2026)).toBe(1)
  })

  it('works when an outer transaction is open, the shape createInvoice() uses', () => {
    const taken = inTransaction(() => takeNextNumber(db, 'invoice', 2026))
    expect(taken).toBe(1)
    expect(db.inTransaction).toBe(false)
  })

  it('gives n and n+1 to two takes of one pair inside one transaction', () => {
    const taken = inTransaction(() => [
      takeNextNumber(db, 'invoice', 2026),
      takeNextNumber(db, 'invoice', 2026)
    ])

    expect(taken).toEqual([1, 2])
    expect(storedLastNumber('invoice', 2026)).toBe(2)
    expect(peek(db, 'invoice', 2026)).toBe(3)
  })

  it('keeps the invoice and the credit note counters independent', () => {
    const taken = inTransaction(() => [
      takeNextNumber(db, 'invoice', 2026),
      takeNextNumber(db, 'credit_note', 2026),
      takeNextNumber(db, 'invoice', 2026),
      takeNextNumber(db, 'credit_note', 2026)
    ])

    expect(taken).toEqual([1, 1, 2, 2])
    expect(storedLastNumber('invoice', 2026)).toBe(2)
    expect(storedLastNumber('credit_note', 2026)).toBe(2)
    expect(sequenceRowCount()).toBe(2)
  })

  it('starts every year at 1 whatever the other years reached', () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(inTransaction(() => takeNextNumber(db, 'invoice', 2026))).toBe(attempt + 1)
    }
    expect(peek(db, 'invoice', 2026)).toBe(6)

    expect(inTransaction(() => takeNextNumber(db, 'invoice', 2027))).toBe(1)
    expect(inTransaction(() => takeNextNumber(db, 'invoice', 2025))).toBe(1)
    expect(storedLastNumber('invoice', 2026)).toBe(5)
    expect(storedLastNumber('invoice', 2027)).toBe(1)
    expect(storedLastNumber('invoice', 2025)).toBe(1)
    expect(sequenceRowCount()).toBe(3)
  })

  it.each([
    ['order', 'an unknown kind'],
    ['Facture', 'a French label'],
    ['INVOICE', 'the right kind in upper case'],
    ['', 'an empty kind'],
    [null, 'null'],
    [undefined, 'undefined']
  ])('rejects %s: %s and stores no counter', (kind, _label) => {
    expect(() => inTransaction(() => take(db, kind, 2026))).toThrow(KIND_MESSAGE)
    expect(sequenceRowCount()).toBe(0)
  })

  it.each([1999, 10000, 0, -1, 2026.5, Number.NaN, '2026', null, undefined])(
    'rejects the invalid year %s and stores no counter',
    (year) => {
      expect(() => inTransaction(() => take(db, 'invoice', year))).toThrow(RANGE_MESSAGE)
      expect(sequenceRowCount()).toBe(0)
    }
  )

  it('rolls back a committed-in-transaction take when a later year in the same transaction is rejected', () => {
    rolledBack(() => {
      takeNextNumber(db, 'invoice', 2026)
      takeNextNumber(db, 'invoice', 2026.5)
    }, RANGE_MESSAGE)

    expect(sequenceRowCount()).toBe(0)
    expect(inTransaction(() => takeNextNumber(db, 'invoice', 2026))).toBe(1)
  })
})
