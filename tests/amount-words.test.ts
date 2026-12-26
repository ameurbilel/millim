import { describe, expect, it } from 'vitest'
import { numberToFrenchWords } from '../src/shared/amount-words'

describe('numberToFrenchWords', () => {
  it.each([
    [0, 'zéro dinar'],
    [1000, 'un dinar'],
    [2000, 'deux dinars'],
    [478551, 'quatre cent soixante-dix-huit dinars et cinq cent cinquante et un millimes'],
    [80000, 'quatre-vingts dinars'],
    [81000, 'quatre-vingt-un dinars'],
    [71000, 'soixante et onze dinars'],
    [91000, 'quatre-vingt-onze dinars'],
    [200000, 'deux cents dinars'],
    [201000, 'deux cent un dinars'],
    [1000000, 'mille dinars'],
    [1000000000, 'un million de dinars'],
    [2500500, 'deux mille cinq cents dinars et cinq cents millimes']
  ])('writes %i millimes as "%s"', (millimes, expected) => {
    expect(numberToFrenchWords(millimes)).toBe(expected)
  })

  it('writes only the millimes when there is no dinar, and only the dinars when there is no millime', () => {
    expect(numberToFrenchWords(1)).toBe('un millime')
    expect(numberToFrenchWords(2)).toBe('deux millimes')
    expect(numberToFrenchWords(500)).toBe('cinq cents millimes')
    expect(numberToFrenchWords(1001)).toBe('un dinar et un millime')
    expect(numberToFrenchWords(5000)).toBe('cinq dinars')
  })

  it('uses "et" only in 21, 31, 41, 51, 61 and 71, and hyphens between tens and units', () => {
    const words = (dinars: number): string => numberToFrenchWords(dinars * 1000).replace(/ dinars?$/, '')
    expect([21, 31, 41, 51, 61, 71].map(words)).toEqual([
      'vingt et un',
      'trente et un',
      'quarante et un',
      'cinquante et un',
      'soixante et un',
      'soixante et onze'
    ])
    expect([17, 22, 70, 72, 77, 79, 90, 99, 101].map(words)).toEqual([
      'dix-sept',
      'vingt-deux',
      'soixante-dix',
      'soixante-douze',
      'soixante-dix-sept',
      'soixante-dix-neuf',
      'quatre-vingt-dix',
      'quatre-vingt-dix-neuf',
      'cent un'
    ])
  })

  it('pluralizes quatre-vingts and cents only when no number word follows', () => {
    expect(numberToFrenchWords(80_000_000)).toBe('quatre-vingt mille dinars')
    expect(numberToFrenchWords(200_000_000)).toBe('deux cent mille dinars')
    expect(numberToFrenchWords(280_000)).toBe('deux cent quatre-vingts dinars')
    expect(numberToFrenchWords(80_000_000_000)).toBe('quatre-vingts millions de dinars')
    expect(numberToFrenchWords(300_000_000_000)).toBe('trois cents millions de dinars')
    expect(numberToFrenchWords(100_000)).toBe('cent dinars')
    expect(numberToFrenchWords(180)).toBe('cent quatre-vingts millimes')
  })

  it('keeps mille invariable with no "un" before it', () => {
    expect(numberToFrenchWords(1_001_000)).toBe('mille un dinars')
    expect(numberToFrenchWords(3_000_000)).toBe('trois mille dinars')
    expect(numberToFrenchWords(21_000_000)).toBe('vingt et un mille dinars')
    expect(numberToFrenchWords(1_100_000)).toBe('mille cent dinars')
  })

  it('writes millions and milliards as nouns, with "de" only when nothing follows', () => {
    expect(numberToFrenchWords(2_000_000_000)).toBe('deux millions de dinars')
    expect(numberToFrenchWords(1_000_001_000)).toBe('un million un dinars')
    expect(numberToFrenchWords(1_002_000_000)).toBe('un million deux mille dinars')
    expect(numberToFrenchWords(1_000_000_000_000)).toBe('un milliard de dinars')
    expect(numberToFrenchWords(3_000_000_000_500)).toBe('trois milliards de dinars et cinq cents millimes')
    expect(numberToFrenchWords(1_000_000_000_000_000)).toBe('mille milliards de dinars')
    expect(numberToFrenchWords(2_001_000_000_000)).toBe('deux milliards un million de dinars')
  })

  it('prefixes negative amounts (credit notes) with "moins"', () => {
    expect(numberToFrenchWords(-478551)).toBe(
      'moins quatre cent soixante-dix-huit dinars et cinq cent cinquante et un millimes'
    )
    expect(numberToFrenchWords(-1)).toBe('moins un millime')
  })

  it.each([0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    'throws a RangeError for %s',
    (value) => {
      expect(() => numberToFrenchWords(value)).toThrow(RangeError)
    }
  )

  it('handles the largest safe integer', () => {
    expect(numberToFrenchWords(Number.MAX_SAFE_INTEGER)).toBe(
      'neuf mille sept milliards cent quatre-vingt-dix-neuf millions deux cent cinquante-quatre mille sept cent quarante dinars et neuf cent quatre-vingt-onze millimes'
    )
  })
})
