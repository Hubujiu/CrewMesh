export type UiLanguage = 'zh-CN' | 'en'

export function readUiLanguage(value: unknown): UiLanguage {
  return value === 'en' ? 'en' : 'zh-CN'
}
