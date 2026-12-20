/**
 * Shared `LIKE` helpers for the repositories. A search box holds ordinary text, so its
 * `%` and `_` must match themselves rather than act as wildcards, and the pattern stays
 * a bound parameter — never part of the SQL string.
 */

/** `%` and `_` are `LIKE` wildcards; `\` is its escape character. All three are escaped. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`)
}

/**
 * The `LIKE` pattern of a search box: the query surrounded by `%`, or `null` when it is
 * absent or blank, which tells the caller to run its unfiltered statement.
 */
export function likePattern(search: string | undefined): string | null {
  const trimmed = search?.trim()
  if (trimmed === undefined || trimmed === '') return null
  return `%${escapeLike(trimmed)}%`
}
