import type { CSSProperties, ReactNode } from 'react'
import { appearanceAccents, appearanceThemes } from '../../shared/appearance'
import type { Accent, Appearance, Theme, WindowTheme } from '../../shared/appearance'
import { RadioGroup, RadioGroupItem } from './ui-kit/RadioGroup'
import { Select } from './ui-kit/Select'
import { useUiLanguage } from './ui-language'
import './appearance-settings.css'

const themeNames: Theme[] = ['system', ...Object.keys(appearanceThemes) as WindowTheme[]]

function preview(theme: Theme): CSSProperties {
  const colors = appearanceThemes[theme === 'system' ? 'light' : theme]
  return { '--sample-frame': colors.chrome, '--sample-sidebar': colors.sidebar, '--sample-surface': colors.surface } as CSSProperties
}

export function AppearanceSettings({ value, change, afterTheme }: { value: Appearance; change: (value: Appearance) => void; afterTheme?: ReactNode }) {
  const { t } = useUiLanguage()
  const themeLabels: Record<Theme, string> = { system: t('跟随系统', 'System'), light: t('浅色', 'Light'), dark: t('深色', 'Dark'), midnight: t('深海蓝', 'Midnight blue'), classic: t('经典深色', 'Classic dark') }
  const accentLabels: Record<Accent, string> = { blue: t('蓝色', 'Blue'), indigo: t('靛蓝', 'Indigo'), violet: t('紫色', 'Violet'), rose: t('玫红', 'Rose'), red: t('红色', 'Red'), orange: t('橙色', 'Orange'), amber: t('琥珀', 'Amber'), moss: t('苔绿', 'Moss'), green: t('绿色', 'Green'), emerald: t('翠绿', 'Emerald'), teal: t('青色', 'Teal'), ocean: t('海蓝', 'Ocean'), slate: t('石板灰', 'Slate') }
  return <>
    <section className="team-card appearance-theme-card" aria-labelledby="appearance-theme">
      <h2 id="appearance-theme">{t('主题', 'Theme')}</h2>
      <p className="team-muted">{t('调整工作台、任务视图和弹层的颜色。', 'Choose colors for the workspace, task views, and dialogs.')}</p>
      <RadioGroup className="appearance-theme-options" aria-label={t('工作台主题', 'Workspace theme')} value={value.theme} onValueChange={theme => change({ ...value, theme: theme as Theme })}>
        {themeNames.map(theme => {
          const name = themeLabels[theme]
          return <label key={theme} className="appearance-theme-option" data-selected={value.theme === theme || undefined}>
            <span className="appearance-theme-preview" data-sample={theme} style={preview(theme)}><RadioGroupItem value={theme} aria-label={name} /><span /><i /></span>
            <span>{name}</span>
          </label>
        })}
      </RadioGroup>
      <div className="appearance-accent-row"><strong>{t('强调色', 'Accent color')}</strong>
        <RadioGroup className="appearance-accent-options" aria-label={t('强调色', 'Accent color')} value={value.accent} onValueChange={accent => change({ ...value, accent: accent as Accent })}>
          {(Object.keys(appearanceAccents) as Accent[]).map(color => <RadioGroupItem key={color} className="appearance-swatch" value={color}
            aria-label={accentLabels[color]} title={accentLabels[color]} style={{ '--swatch': appearanceAccents[color].light } as CSSProperties} />)}
        </RadioGroup>
      </div>
    </section>
    {afterTheme}
    <section className="team-card appearance-density-card" aria-labelledby="appearance-density">
      <div><h2 id="appearance-density">{t('界面密度', 'Density')}</h2><p className="team-muted">{t('调整导航、列表、看板卡片和表格的行距。', 'Adjust spacing in navigation, lists, boards, and tables.')}</p></div>
      <Select aria-labelledby="appearance-density" value={value.density} onChange={event => change({ ...value, density: event.target.value === 'compact' ? 'compact' : 'comfortable' })}>
        <option value="comfortable">{t('舒适', 'Comfortable')}</option><option value="compact">{t('紧凑', 'Compact')}</option>
      </Select>
    </section>
  </>
}
