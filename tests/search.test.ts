import { describe, expect, it } from 'vitest'
import { matchesWords, searchKey, searchWords } from '../src/shared/search'

const matches = (text: string, query: string): boolean => matchesWords(searchKey(text), searchWords(query))

describe('search matching', () => {
  it('ignores case and accents', () => {
    expect(matches('Société Générale Électrique', 'societe generale electrique')).toBe(true)
    expect(matches('societe', 'SOCIÉTÉ')).toBe(true)
  })

  it('needs every word, in any order, each anywhere in the text', () => {
    expect(matches('Société Alfa 430900X/A/M/000', 'alfa soc')).toBe(true)
    expect(matches('Société Alfa 430900X/A/M/000', '4309')).toBe(true)
    expect(matches('Société Alfa', 'alfa beta')).toBe(false)
  })

  it('ignores Arabic diacritics', () => {
    expect(matches('شَرِكَة النُّور', 'شركة النور')).toBe(true)
  })

  it('matches everything on a blank query', () => {
    expect(searchWords('   ')).toEqual([])
    expect(matches('Société Alfa', '')).toBe(true)
  })
})
