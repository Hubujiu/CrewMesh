export const appearanceThemes = {
  light: { name: '浅色', chrome: '#eceff3', sidebar: '#f6f7f9', surface: '#ffffff', ink: '#17191e' },
  dark: { name: '深色', chrome: '#13151a', sidebar: '#191c22', surface: '#1f232b', ink: '#edf0f5' },
  midnight: { name: '深海蓝', chrome: '#0c1220', sidebar: '#121b2e', surface: '#162137', ink: '#eaf0fc' },
  classic: { name: '经典深色', chrome: '#111211', sidebar: '#171918', surface: '#1d201e', ink: '#ecf1ed' },
} as const

export const appearanceAccents = {
  blue: { name: '蓝色', light: '#2563eb', dark: '#7db3ff' },
  indigo: { name: '靛蓝', light: '#4f46e5', dark: '#a5b4fc' },
  violet: { name: '紫色', light: '#7c3aed', dark: '#c4b5fd' },
  rose: { name: '玫红', light: '#be185d', dark: '#f49ac1' },
  red: { name: '红色', light: '#c5303e', dark: '#fca5a5' },
  orange: { name: '橙色', light: '#c2510c', dark: '#fdba74' },
  amber: { name: '琥珀', light: '#a16207', dark: '#f5cb5c' },
  moss: { name: '苔绿', light: '#4d7c0f', dark: '#bef264' },
  green: { name: '绿色', light: '#15803d', dark: '#86efac' },
  emerald: { name: '翠绿', light: '#047857', dark: '#6ee7b7' },
  teal: { name: '青色', light: '#0f766e', dark: '#5eead4' },
  ocean: { name: '海蓝', light: '#0369a1', dark: '#7dd3fc' },
  slate: { name: '石板灰', light: '#475569', dark: '#cbd5e1' },
} as const

export type WindowTheme = keyof typeof appearanceThemes
export type Theme = 'system' | WindowTheme
export type Accent = keyof typeof appearanceAccents
export type Density = 'comfortable' | 'compact'

export type Appearance = { theme: Theme; accent: Accent; density: Density }

export function isWindowTheme(value: unknown): value is WindowTheme {
  return typeof value === 'string' && Object.hasOwn(appearanceThemes, value)
}

export function readAppearance(value: unknown): Appearance {
  const input = value && typeof value === 'object' ? value as Partial<Appearance> : undefined
  return {
    theme: input?.theme === 'system' || isWindowTheme(input?.theme) ? input.theme : 'light',
    accent: typeof input?.accent === 'string' && Object.hasOwn(appearanceAccents, input.accent) ? input.accent : 'blue',
    density: input?.density === 'compact' ? 'compact' : 'comfortable',
  }
}

export function resolveWindowTheme(theme: Theme, systemDark: boolean): WindowTheme {
  return theme === 'system' ? systemDark ? 'dark' : 'light' : theme
}
