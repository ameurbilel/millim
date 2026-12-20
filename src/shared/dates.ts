/** Calendar dates written `YYYY-MM-DD`, the only date format the app stores. Pure. */

/** `2026-02-30` is well-formed but not a date, so the parts are rebuilt and compared. */
export function isCalendarDate(value: string | undefined | null): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  if (year === undefined || month === undefined || day === undefined) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  )
}

const pad = (value: number): string => String(value).padStart(2, '0')

/** Today in the machine's local time zone: the issue date printed on an invoice. */
export function todayLocal(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** `2026-12-20` -> `20/12/2026`, the way dates are printed on a Tunisian invoice. */
export function formatDateFr(value: string): string {
  const [year, month, day] = value.split('-')
  return `${day}/${month}/${year}`
}
