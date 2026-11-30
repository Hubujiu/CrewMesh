function calendarDay(date: Date, year: string): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function localDate(value: Date | number): string {
  const date = typeof value === 'number' ? new Date(value) : value
  return calendarDay(date, String(date.getFullYear()))
}

export function formatDateInput(date: Date): string {
  return calendarDay(date, String(date.getFullYear()).padStart(4, '0'))
}

export function parseDateInput(value: unknown): Date | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const [year, month, day] = value.split('-').map(Number)
  if (year < 1 || year > 9999) return undefined
  const date = new Date(0)
  date.setHours(12, 0, 0, 0)
  date.setFullYear(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : undefined
}
