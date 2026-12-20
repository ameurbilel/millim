/**
 * Amount in words (docs/PLAN.md 132): integer millimes written in French, in dinars
 * and millimes, for the line "Arrêtée la présente facture à la somme de : …". Pure.
 *
 * Traditional spelling (not the 1990 reform): hyphens only between tens and units
 * below 100, "et" in 21, 31, 41, 51, 61 and 71, "quatre-vingts" and "deux cents"
 * plural only when nothing but a noun follows them (so "quatre-vingt mille" but
 * "quatre-vingts millions"), "mille" invariable and never preceded by "un", and
 * "million" / "milliard" as nouns that take an "s" and a "de" when nothing follows.
 *
 * Output rule: 0 is "zéro dinar"; with no millimes only the dinars are written, with
 * no dinars only the millimes ("cinq cents millimes"); a negative amount (credit
 * note) is prefixed with "moins".
 */

const UNITS = [
  'zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf',
  'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize'
] as const

/** Index = tens digit, from 2 (vingt) to 6 (soixante); 7, 8 and 9 are built from 6 and 4×20. */
const TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante'] as const

const unit = (value: number): string => UNITS[value] ?? ''

/** 0-99. `final`: the word ends the number, so "quatre-vingt" takes its "s". */
function belowHundred(value: number, final: boolean): string {
  if (value <= 16) return unit(value)
  if (value < 20) return `dix-${unit(value - 10)}`
  const tens = Math.trunc(value / 10)
  const units = value % 10
  if (tens <= 6) {
    const base = TENS[tens] ?? ''
    if (units === 0) return base
    return units === 1 ? `${base} et un` : `${base}-${unit(units)}`
  }
  if (tens === 7) return units === 1 ? 'soixante et onze' : `soixante-${belowHundred(10 + units, final)}`
  if (tens === 8 && units === 0) return final ? 'quatre-vingts' : 'quatre-vingt'
  return `quatre-vingt-${belowHundred((tens - 8) * 10 + units, final)}`
}

/** 1-999. `final` as in `belowHundred`; it also decides the "s" of "deux cents". */
function belowThousand(value: number, final: boolean): string {
  const hundreds = Math.trunc(value / 100)
  const rest = value % 100
  if (hundreds === 0) return belowHundred(rest, final)
  const cent = hundreds === 1 ? 'cent' : `${unit(hundreds)} cent`
  if (rest !== 0) return `${cent} ${belowHundred(rest, final)}`
  return hundreds > 1 && final ? `${cent}s` : cent
}

/** A positive integer, as if followed by a noun (dinars, millimes, milliards). */
function integerWords(value: number): string {
  const parts: string[] = []
  const milliards = Math.trunc(value / 1e9)
  const millions = Math.trunc(value / 1e6) % 1000
  const thousands = Math.trunc(value / 1000) % 1000
  const rest = value % 1000
  // "million" and "milliard" are nouns: their count keeps its plural "s" and they take one.
  if (milliards > 0) parts.push(`${integerWords(milliards)} milliard${milliards > 1 ? 's' : ''}`)
  if (millions > 0) parts.push(`${integerWords(millions)} million${millions > 1 ? 's' : ''}`)
  if (thousands === 1) parts.push('mille')
  else if (thousands > 1) parts.push(`${belowThousand(thousands, false)} mille`)
  if (rest > 0) parts.push(belowThousand(rest, true))
  return parts.join(' ')
}

/** "un dinar", "deux dinars", "un million de dinars". */
function withNoun(value: number, noun: string): string {
  const words = integerWords(value)
  if (value >= 1e6 && value % 1e6 === 0) return `${words} de ${noun}s`
  return `${words} ${noun}${value > 1 ? 's' : ''}`
}

export function numberToFrenchWords(millimes: number): string {
  if (!Number.isSafeInteger(millimes)) {
    throw new RangeError(`numberToFrenchWords: ${millimes} is not a safe integer`)
  }
  if (millimes < 0) return `moins ${numberToFrenchWords(-millimes)}`
  const dinars = Math.trunc(millimes / 1000)
  const rest = millimes % 1000
  if (dinars === 0 && rest === 0) return 'zéro dinar'
  if (rest === 0) return withNoun(dinars, 'dinar')
  if (dinars === 0) return withNoun(rest, 'millime')
  return `${withNoun(dinars, 'dinar')} et ${withNoun(rest, 'millime')}`
}
