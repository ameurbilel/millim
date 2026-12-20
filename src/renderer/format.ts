import { formatMillimes } from '@shared/money'
import { basisPointsToPercent } from '@shared/reports'

/**
 * Left-to-right isolate (U+2066 … U+2069): keeps `-478,551 TND` in reading order inside
 * Arabic right-to-left text, where the bidi algorithm would otherwise move the minus
 * sign and the currency to the wrong side.
 */
const ltr = (text: string): string => `\u2066${text}\u2069`

/** `478 551,000 TND`-style amount from millimes (French grouping, decimal comma). */
export const money = (millimes: number): string => ltr(formatMillimes(millimes))

/** `19 %` from 1900 basis points; `7,5 %` from 750. */
export const percent = (basisPoints: number): string => `${basisPointsToPercent(basisPoints)} %`

/** Thousandths as a quantity for an input field: 2000 -> `2`, 1500 -> `1,5`, -250 -> `-0,25`. */
export function quantity(thousandths: number): string {
  const sign = thousandths < 0 ? '-' : ''
  const abs = Math.abs(thousandths)
  const whole = Math.trunc(abs / 1000)
  const rest = String(abs % 1000).padStart(3, '0').replace(/0+$/, '')
  return rest === '' ? `${sign}${whole}` : `${sign}${whole},${rest}`
}

/** `quantity` for display: isolated so a credit note's `-2` keeps its sign on the left in Arabic. */
export const displayQuantity = (thousandths: number): string => ltr(quantity(thousandths))

/**
 * Parse a typed quantity (`2`, `1,5`, `0.25`) into thousandths, or `null` when it is not
 * a positive number with at most 3 decimals.
 */
export function parseQuantity(text: string): number | null {
  const value = text.replace(/\s/g, '').replace(',', '.')
  if (!/^\d+(\.\d{1,3})?$/.test(value)) return null
  const [whole = '0', fraction = ''] = value.split('.')
  const thousandths = Number(whole) * 1000 + Number(fraction.padEnd(3, '0'))
  return Number.isSafeInteger(thousandths) && thousandths > 0 ? thousandths : null
}

/** Parse a typed percentage (`10`, `7,5`) into basis points, or `null` outside 0-100 / 2 decimals. */
export function parsePercent(text: string): number | null {
  const value = text.replace(/\s/g, '').replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return null
  const [whole = '0', fraction = ''] = value.split('.')
  const bp = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return bp <= 10000 ? bp : null
}

/** `20/12/2026` from `2026-12-20`; empty for `null`. */
export function date(value: string | null): string {
  if (value === null) return ''
  const [y, m, d] = value.split('-')
  return `${d}/${m}/${y}`
}
