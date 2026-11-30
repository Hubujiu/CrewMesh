import { localDate } from '../../shared/local-date.ts'

const hour = 3_600_000
const maximum = 366 * 24 * hour
const numberWords = '零一二三四五六七八九'

function amount(value: string) {
  if (/^\d{1,3}$/.test(value)) return Number(value)
  const digits = value.replaceAll('两', '二').split('十')
  const digit = (part: string) => numberWords.indexOf(part || '零')
  if (digits.length > 2 || digits.some(part => part.length > 1 || digit(part) < 0)) return NaN
  return digits.length === 2 ? (digits[0] ? digit(digits[0]) : 1) * 10 + digit(digits[1]) : digit(digits[0])
}

function moveMonth(date: Date, months: number) {
  const day = date.getDate()
  date.setDate(1)
  date.setMonth(date.getMonth() + months)
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
  date.setDate(Math.min(day, lastDay))
}

export function snoozePresets(now: number) {
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  tomorrow.setHours(8, 0, 0, 0)
  const monday = new Date(now)
  monday.setDate(monday.getDate() + ((8 - monday.getDay()) % 7 || 7))
  monday.setHours(8, 0, 0, 0)
  const nextMonth = new Date(now)
  moveMonth(nextMonth, 1)
  nextMonth.setHours(8, 0, 0, 0)
  return [
    { label: '一小时后', english: 'In one hour', until: now + hour },
    { label: '明天', english: 'Tomorrow', until: tomorrow.getTime() },
    { label: '下周', english: 'Next week', until: monday.getTime() },
    { label: '一个月后', english: 'In one month', until: nextMonth.getTime() },
  ]
}

export function isSnoozeTime(until: number, now: number) {
  return Number.isFinite(until) && until > now && until <= now + maximum
}

export function snoozeClockValue(date: Date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function customSnoozeTime(day: string, time: string, now: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return undefined
  const date = new Date(`${day}T${time}`)
  return isSnoozeTime(date.getTime(), now) && localDate(date) === day && snoozeClockValue(date) === time ? date.getTime() : undefined
}

function relativeSnoozeTime(count: number, unit: string, now: number) {
  if (!Number.isInteger(count) || count < 1) return undefined
  const date = new Date(now)
  if (unit === 'month') moveMonth(date, count)
  else if (unit === 'day' || unit === 'week') date.setDate(date.getDate() + count * (unit === 'week' ? 7 : 1))
  else date.setTime(now + count * (unit === 'hour' ? hour : 60_000))
  return isSnoozeTime(date.getTime(), now) ? date.getTime() : undefined
}

export function parseSnoozeTime(input: string, now: number) {
  const normalized = input.normalize('NFKC').trim().toLowerCase()
  const value = normalized.replace(/\s+/g, '')
  if (!value || value.length > 36) return undefined
  const quick = snoozePresets(now).find(item => item.label === value || item.english.toLowerCase() === normalized)
  if (quick) return quick.until
  const english = /^in\s+(\d{1,3})\s+(minute|hour|day|week|month)s?$/.exec(normalized)
  if (english) return relativeSnoozeTime(Number(english[1]), english[2], now)

  const units = { 分钟: 'minute', 小时: 'hour', 天: 'day', 周: 'week', 个月: 'month' } as const
  const relative = /^([0-9零一二三四五六七八九十两]+)(分钟|小时|天|周|个月)后$/.exec(value)
  if (relative) return relativeSnoozeTime(amount(relative[1]), units[relative[2] as keyof typeof units], now)

  const clock = /^(今天|明天)?(凌晨|早上|上午|中午|下午|晚上)?([0-9一二三四五六七八九十两]+)(?::(\d{1,2})|点(?:(半)|(\d{1,2})分?)?)$/.exec(value)
  if (!clock) return undefined
  let hours = amount(clock[3])
  const minutes = clock[5] ? 30 : Number(clock[4] ?? clock[6] ?? 0)
  if (minutes > 59 || !Number.isInteger(hours) || hours > (clock[2] ? 12 : 23)) return undefined
  if (['下午', '晚上', '中午'].includes(clock[2]) && hours < 12) hours += 12
  if (clock[2] === '凌晨' && hours === 12) hours = 0
  const time = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
  const date = new Date(now)
  if (clock[1] === '明天') date.setDate(date.getDate() + 1)
  const today = customSnoozeTime(localDate(date), time, now)
  if (today !== undefined || clock[1]) return today
  date.setDate(date.getDate() + 1)
  return customSnoozeTime(localDate(date), time, now)
}
