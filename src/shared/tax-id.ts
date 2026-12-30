/**
 * Tunisian matricule fiscal parsing (tasks 1.4 / 1.4b of docs/PLAN.md).
 *
 * Format: 13 characters — 7 digits, one key letter, one VAT code letter, one
 * category code letter and a 3-digit establishment number, written
 * "0430900X/A/M/000" or "430900X A/M/000". Matricules issued with 6 digits are
 * completed with a leading 0, so "430900X" is the same person as "0430900X".
 *
 * No control-key arithmetic is checked: none of our sources gives the algorithm,
 * and inventing one is forbidden (RULES.md 14). This module only checks the shape
 * and reads the VAT code letter.
 *
 * A client's matricule keeps the same shape but its VAT code and category code may be
 * any letter A-Z (`anyCodeLetters`, human decision 2026-12-30): matricules with codes
 * outside the lists below exist on clients' documents. The company's own matricule
 * stays checked against the lists, because its VAT code decides whether it may invoice
 * under the real VAT regime.
 */

export type TaxIdParseResult =
  | {
      ok: true
      /** Always 7 digits; a 6-digit input is padded with a leading 0. */
      digits: string
      keyLetter: string
      vatCode: string
      categoryCode: string
      establishment: string
      /** "DIGITS+KEY/VAT/CATEGORY/ESTABLISHMENT", e.g. "0430900X/A/M/000". */
      normalized: string
      /** The same 13 characters without separators, e.g. "0430900XAM000". */
      compact: string
      /** The 8 characters a client is usually asked for: digits + key letter. */
      short: string
      /**
       * Read from the VAT code letter; `null` when the letter is none of the known codes,
       * which only `anyCodeLetters` lets through.
       */
      vatRegistered: boolean | null
      /** True for establishment "000", the main establishment. */
      isHeadOffice: boolean
    }
  | { ok: false; error: string }

export type TaxIdParseOptions = {
  /** Accept any letter A-Z as VAT code and category code (client matricules). */
  anyCodeLetters?: boolean
}

/** How every client matricule is parsed: same shape, any VAT and category code letter. */
export const CLIENT_TAX_ID: TaxIdParseOptions = { anyCodeLetters: true }

const reject = (error: string): TaxIdParseResult => ({ ok: false, error })

/**
 * VAT code letter -> whether that code means registered for VAT.
 * A = subject to VAT, B = by option, P = partial, D = partial by option,
 * N = not subject.
 */
const VAT_BY_CODE: Record<string, boolean> = { A: true, B: true, D: true, P: true, N: false }

/**
 * Category code letter: M = company, C = trader or industrialist,
 * P = liberal profession, N = employer not subject, E = secondary establishment.
 * TODO(LEGAL): confirm this list of category codes.
 */
const CATEGORY_CODES: Record<string, string> = { M: 'company', C: 'trader', P: 'liberal', N: 'employer', E: 'secondary' }

const VAT_CODE_LETTERS = Object.keys(VAT_BY_CODE).join(', ')
const CATEGORY_CODE_LETTERS = Object.keys(CATEGORY_CODES).join(', ')

/**
 * Parse a matricule fiscal. Letters are uppercased, surrounding spaces are dropped
 * and the parts may be separated by slashes, by spaces, by both, or by nothing at
 * all: "430900X A/M/000", "0430900X/A/M/000" and "430900XAM000" are the same
 * identifier. `normalized` always shows 7 digits, so "430900X A/M/000" gives
 * "0430900X/A/M/000".
 *
 * Rejected: empty text, characters other than digits, letters, spaces and slashes,
 * a digit run that is not 6 or 7 long, a key letter that is not a single A-Z, a VAT
 * code letter outside A, B, D, P, N, a category code letter outside M, C, P, N, E,
 * and an establishment number that is not exactly 3 digits. With `anyCodeLetters`
 * the two code letters only need to be letters A-Z.
 */
export function parseTaxId(input: string, options: TaxIdParseOptions = {}): TaxIdParseResult {
  const anyCodeLetters = options.anyCodeLetters === true
  const text = input.trim()
  if (text === '') return reject('matricule fiscal is empty')

  const upper = text.toUpperCase()
  if (/[^0-9A-Z/ ]/.test(upper)) {
    return reject(`matricule fiscal "${text}": only digits, letters, spaces and slashes are allowed`)
  }

  // Separators carry no information, so the identifier is read compactly.
  const written = upper.replace(/[ /]+/g, '')

  // 6-digit matricules are the old form of the same number: pad them to 7.
  const writtenDigits = /^\d+/.exec(written)?.[0] ?? ''
  if (writtenDigits.length !== 6 && writtenDigits.length !== 7) {
    return reject(
      `matricule fiscal "${text}": must start with 6 or 7 digits, found ${writtenDigits === '' ? 'none' : `"${writtenDigits}"`}`,
    )
  }
  const digits = writtenDigits.length === 6 ? `0${writtenDigits}` : writtenDigits

  let rest = written.slice(writtenDigits.length)

  // TODO(LEGAL): reportedly the letters I, O and U are never used; confirm before restricting.
  const keyLetter = /^[A-Z]/.exec(rest)?.[0]
  if (keyLetter === undefined) {
    return reject(`matricule fiscal "${text}": the digits must be followed by a single key letter A-Z`)
  }
  rest = rest.slice(1)

  const vatCode = rest.charAt(0)
  const vatRegistered = VAT_BY_CODE[vatCode] ?? null
  if (anyCodeLetters ? !/^[A-Z]$/.test(vatCode) : vatRegistered === null) {
    return reject(
      `matricule fiscal "${text}": VAT code letter must be ${anyCodeLetters ? 'a letter A-Z' : `one of ${VAT_CODE_LETTERS}`}, found ${vatCode === '' ? 'nothing' : `"${vatCode}"`}`,
    )
  }
  rest = rest.slice(1)

  const categoryCode = rest.charAt(0)
  if (anyCodeLetters ? !/^[A-Z]$/.test(categoryCode) : CATEGORY_CODES[categoryCode] === undefined) {
    return reject(
      `matricule fiscal "${text}": category code letter must be ${anyCodeLetters ? 'a letter A-Z' : `one of ${CATEGORY_CODE_LETTERS}`}, found ${categoryCode === '' ? 'nothing' : `"${categoryCode}"`}`,
    )
  }
  rest = rest.slice(1)

  const establishment = rest
  if (!/^\d{3}$/.test(establishment)) {
    return reject(
      `matricule fiscal "${text}": establishment number must be exactly 3 digits, found ${establishment === '' ? 'nothing' : `"${establishment}"`}`,
    )
  }

  const compact = `${digits}${keyLetter}${vatCode}${categoryCode}${establishment}`
  return {
    ok: true,
    digits,
    keyLetter,
    vatCode,
    categoryCode,
    establishment,
    normalized: `${digits}${keyLetter}/${vatCode}/${categoryCode}/${establishment}`,
    compact,
    short: `${digits}${keyLetter}`,
    vatRegistered,
    isHeadOffice: establishment === '000',
  }
}
