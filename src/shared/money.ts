/**
 * Money helpers. Amounts are integers in millimes (1 TND = 1000 millimes), rates
 * are integers in basis points (19% = 1900). No floating point touches an amount
 * (RULES.md 5).
 */

const MILLIMES_PER_TND = 1000
const DECIMALS = 3

export type MoneyParseResult = { ok: true; value: number } | { ok: false; error: string }

const reject = (error: string): MoneyParseResult => ({ ok: false, error })

/**
 * Parse a TND amount as typed by a user, in millimes. A comma or a dot is the
 * decimal separator and spaces are ignored: "12,500" and "12.5" are both 12 500
 * millimes. The tables in docs/PLAN.md write 150 000 millimes as "150,000", which
 * parses here to the same 150 000 millimes, so a thousands separator ("1,234.5")
 * is never accepted.
 *
 * Rejected: empty text, negatives, letters, more than 3 decimals, more than one
 * decimal separator, a separator with no digits on one side, and amounts above
 * Number.MAX_SAFE_INTEGER.
 */
export function parseMoney(input: string): MoneyParseResult {
  const text = input.replace(/\s/g, '')
  if (text === '') return reject('amount is empty')
  if (text.includes('-')) return reject('amount must not be negative')
  if (!/^[\d.,]+$/.test(text)) return reject('amount contains characters other than digits, a comma or a dot')
  const parts = text.split(/[.,]/)
  if (parts.length > 2) return reject('amount has more than one decimal separator')
  const whole = parts[0] ?? ''
  const fraction = parts[1] ?? ''
  if (whole === '') return reject('amount has no digits before the decimal separator')
  if (parts.length === 2 && fraction === '') return reject('amount has no digits after the decimal separator')
  if (fraction.length > DECIMALS) return reject(`amount has more than ${DECIMALS} decimals`)
  const value = Number(whole) * MILLIMES_PER_TND + Number(fraction.padEnd(DECIMALS, '0'))
  if (!Number.isSafeInteger(value)) return reject('amount is too large')
  return { ok: true, value }
}

/** Groups a run of digits by thousands with a space: 1234 -> "1 234". */
const groupThousands = (digits: string): string => digits.replace(/\B(?=(\d{3})+$)/g, ' ')

/** Basis points as a percentage with a decimal comma: 1900 -> `19`, 750 -> `7,5`. */
export function basisPointsToPercent(value: number): string {
  const whole = Math.trunc(value / 100)
  const rest = Math.abs(value % 100)
  if (rest === 0) return String(whole)
  return `${whole},${String(rest).padStart(2, '0').replace(/0$/, '')}`
}

/**
 * Display millimes in French format: space as thousands separator, comma as
 * decimal separator, always 3 decimals, then " TND", leading minus for negatives.
 * Throws RangeError for anything but a safe integer.
 */
export function formatMillimes(value: number): string {
  if (!Number.isSafeInteger(value)) throw new RangeError(`formatMillimes: ${value} is not a safe integer`)
  const digits = String(Math.abs(value)).padStart(DECIMALS + 1, '0')
  const sign = value < 0 ? '-' : ''
  return `${sign}${groupThousands(digits.slice(0, -DECIMALS))},${digits.slice(-DECIMALS)} TND`
}

/**
 * Integer division rounded half up, non-negative integers only: 5071,5 -> 5072.
 * VAT uses it as divRoundHalfUp(base * 1900, 10000). The quotient comes from
 * (numerator - remainder), an exact multiple of the denominator, so no
 * floating-point rounding is involved. Throws RangeError for a negative value, a
 * non-integer or a zero denominator.
 */
export function divRoundHalfUp(numerator: number, denominator: number): number {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator)) {
    throw new RangeError(`divRoundHalfUp: ${numerator} and ${denominator} must be safe integers`)
  }
  if (numerator < 0 || denominator < 0) {
    throw new RangeError(`divRoundHalfUp: ${numerator} and ${denominator} must not be negative`)
  }
  if (denominator === 0) throw new RangeError('divRoundHalfUp: denominator must not be zero')
  const remainder = numerator % denominator
  const quotient = (numerator - remainder) / denominator
  return remainder >= denominator - remainder ? quotient + 1 : quotient
}

/**
 * `divRoundHalfUp` for values that do not fit in a double: the product
 * quantity × price × 10000 of a large invoice exceeds Number.MAX_SAFE_INTEGER,
 * so invoice-calc.ts multiplies in BigInt and divides here. Same half-up rule,
 * non-negative integers only. Throws RangeError for a negative value or a zero
 * denominator.
 */
export function divRoundHalfUpBig(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n || denominator < 0n) {
    throw new RangeError(`divRoundHalfUpBig: ${numerator} and ${denominator} must not be negative`)
  }
  if (denominator === 0n) throw new RangeError('divRoundHalfUpBig: denominator must not be zero')
  const remainder = numerator % denominator
  const quotient = (numerator - remainder) / denominator
  return remainder >= denominator - remainder ? quotient + 1n : quotient
}
