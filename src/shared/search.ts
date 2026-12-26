/**
 * Search-as-you-type matching for lists already in memory (the invoice editor's client
 * and product pickers). Case and accents are ignored ("societe" finds "Société"),
 * Arabic diacritics too, and every word of the query must appear, in any order.
 */

/** `text` folded for matching: decomposed, combining marks dropped, lower case. */
export function searchKey(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/** The folded words of a query; none for a blank query. */
export function searchWords(query: string): string[] {
  return searchKey(query)
    .split(/\s+/)
    .filter((word) => word !== '')
}

/** True when every word occurs in `key` (a `searchKey`); no words match everything. */
export function matchesWords(key: string, words: readonly string[]): boolean {
  return words.every((word) => key.includes(word))
}
