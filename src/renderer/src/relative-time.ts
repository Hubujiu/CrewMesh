import type { UiLanguage } from '../../shared/ui-language'

const englishRelativeTime = new Intl.RelativeTimeFormat('en', { style: 'short' })

export function formatRelativeTime(timestamp: number, language: UiLanguage, now = Date.now()): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return ''
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60_000))
  if (language === 'en') {
    if (minutes < 1) return 'Just now'
    if (minutes < 60) return englishRelativeTime.format(-minutes, 'minute')
    if (minutes < 1_440) return englishRelativeTime.format(-Math.floor(minutes / 60), 'hour')
    if (minutes < 10_080) return englishRelativeTime.format(-Math.floor(minutes / 1_440), 'day')
  }
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  if (minutes < 1_440) return `${Math.floor(minutes / 60)} 小时前`
  if (minutes < 10_080) return `${Math.floor(minutes / 1_440)} 天前`
  return new Date(timestamp).toLocaleDateString(language)
}
