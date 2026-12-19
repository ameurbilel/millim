/**
 * Tunisian matricule fiscal parsing (task 1.4 of docs/PLAN.md).
 *
 * Format, as far as our sources confirm it: a run of leading digits, one key
 * letter, then a category letter, a legal-form letter and a 3-digit establishment
 * number — written "1234567X/A/M/000" or "430900X A/M/000".
 *
 * No control-key arithmetic is checked: none of our sources gives the algorithm,
 * and inventing one is forbidden (RULES.md 14). This module only checks the shape
 * and reads the category letter.
 */

export type TaxIdParseResult =
  | {
      ok: true
      digits: string
      keyLetter: string
      category: string
      formLetter: string
      establishment: string
      normalized: string
      vatRegistered: boolean
    }
  | { ok: false; error: string }

const reject = (error: string): TaxIdParseResult => ({ ok: false, error })

/**
 * Category letter -> whether that category is registered for VAT.
 * TODO(LEGAL): confirm what each category letter means, and that A, B, D and P are
 * the VAT-registered ones while N is not.
 */
const VAT_BY_CATEGORY: Record<string, boolean> = { A: true, B: true, D: true, P: true, N: false }

const CATEGORY_LETTERS = Object.keys(VAT_BY_CATEGORY).join(', ')

/**
 * Parse a matricule fiscal. Letters are uppercased, surrounding spaces are dropped
 * and the parts may be separated by slashes, by spaces, by both, or by nothing at
 * all: "430900X A/M/000", "430900X/A/M/000" and "430900XAM000" are the same
 * identifier. `normalized` is always "DIGITS+KEY/CATEGORY/FORM/ESTABLISHMENT",
 * for example "430900X/A/M/000".
 *
 * Rejected: empty text, characters other than digits, letters, spaces and slashes,
 * a digit run that is not 6 or 7 long, a key or legal-form letter that is not a
 * single A-Z, a category letter outside A, B, D, P, N, and an establishment number
 * that is not exactly 3 digits.
 */
export function parseTaxId(input: string): TaxIdParseResult {
  const text = input.trim()
  if (text === '') return reject('matricule fiscal is empty')

  const upper = text.toUpperCase()
  if (/[^0-9A-Z/ ]/.test(upper)) {
    return reject(`matricule fiscal "${text}": only digits, letters, spaces and slashes are allowed`)
  }

  // Separators carry no information, so the identifier is read compactly.
  const compact = upper.replace(/[ /]+/g, '')

  // TODO(LEGAL): confirm 6 or 7 digits — our sources disagree.
  const digits = /^\d+/.exec(compact)?.[0] ?? ''
  if (digits.length !== 6 && digits.length !== 7) {
    return reject(
      `matricule fiscal "${text}": must start with 6 or 7 digits, found ${digits === '' ? 'none' : `"${digits}"`}`,
    )
  }

  let rest = compact.slice(digits.length)

  const keyLetter = /^[A-Z]/.exec(rest)?.[0]
  if (keyLetter === undefined) {
    return reject(`matricule fiscal "${text}": the digits must be followed by a single key letter A-Z`)
  }
  rest = rest.slice(1)

  const category = rest.charAt(0)
  const vatRegistered = VAT_BY_CATEGORY[category]
  if (vatRegistered === undefined) {
    const found = category === '' ? 'nothing' : `"${category}"`
    return reject(`matricule fiscal "${text}": category letter must be one of ${CATEGORY_LETTERS}, found ${found}`)
  }
  rest = rest.slice(1)

  // TODO(LEGAL): confirm the allowed letters of the key and of the legal form.
  const formLetter = /^[A-Z]/.exec(rest)?.[0]
  if (formLetter === undefined) {
    return reject(`matricule fiscal "${text}": the category letter must be followed by a single legal-form letter A-Z`)
  }

  const establishment = rest.slice(1)
  if (!/^\d{3}$/.test(establishment)) {
    const found = establishment === '' ? 'nothing' : `"${establishment}"`
    return reject(`matricule fiscal "${text}": establishment number must be exactly 3 digits, found ${found}`)
  }

  return {
    ok: true,
    digits,
    keyLetter,
    category,
    formLetter,
    establishment,
    normalized: `${digits}${keyLetter}/${category}/${formLetter}/${establishment}`,
    vatRegistered,
  }
}
