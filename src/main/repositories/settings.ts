/**
 * Settings repository: typed values in the `setting` key/value table
 * (`migrations/001_init.sql`), each stored as JSON and validated with its zod schema
 * on the way in and on the way out. An absent key reads as its default, so a fresh
 * database follows `src/shared/tax-rules.ts` and `DEFAULT_NUMBER_FORMAT` until the
 * human saves a value in Settings.
 */

import type Database from 'better-sqlite3'
import type { z } from 'zod'
import { DEFAULT_NUMBER_FORMAT, type NumberFormat } from '../../shared/numbering'
import {
  languageSchema,
  numberFormatSchema,
  taxConfigSchema,
  type Language
} from '../../shared/schemas'
import { defaultTaxConfig, type TaxConfig } from '../../shared/tax-rules'

const TAX_CONFIG = 'tax.config'
const NUMBER_FORMAT = 'numbering.format'
const LANGUAGE = 'ui.language'

const SELECT_SETTING = 'SELECT value FROM setting WHERE key = @key'
const UPSERT_SETTING = `
  INSERT INTO setting (key, value) VALUES (@key, @value)
  ON CONFLICT (key) DO UPDATE SET value = excluded.value
`

/** The stored value of `key` parsed by `schema`, or `fallback` when the key is absent. */
function read<T>(db: Database.Database, key: string, schema: z.ZodType<T>, fallback: T): T {
  const row = db.prepare(SELECT_SETTING).get({ key }) as { value: string } | undefined
  if (row === undefined) return fallback
  // A value that no longer parses is a corrupted database, not a default: fail loudly.
  return schema.parse(JSON.parse(row.value))
}

function write<T>(db: Database.Database, key: string, schema: z.ZodType<T>, input: unknown): T {
  const value = schema.parse(input)
  db.prepare(UPSERT_SETTING).run({ key, value: JSON.stringify(value) })
  return value
}

export function getTaxConfig(db: Database.Database): TaxConfig {
  return read(db, TAX_CONFIG, taxConfigSchema, defaultTaxConfig())
}

/** Throws `zod.ZodError` for an invalid config; nothing is written then. */
export function saveTaxConfig(db: Database.Database, input: unknown): TaxConfig {
  return write(db, TAX_CONFIG, taxConfigSchema, input)
}

export function getNumberFormat(db: Database.Database): NumberFormat {
  return read(db, NUMBER_FORMAT, numberFormatSchema, DEFAULT_NUMBER_FORMAT)
}

export function saveNumberFormat(db: Database.Database, input: unknown): NumberFormat {
  return write(db, NUMBER_FORMAT, numberFormatSchema, input)
}

export function getLanguage(db: Database.Database): Language {
  return read(db, LANGUAGE, languageSchema, 'fr')
}

export function saveLanguage(db: Database.Database, input: unknown): Language {
  return write(db, LANGUAGE, languageSchema, input)
}
