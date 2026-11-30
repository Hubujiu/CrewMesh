import { useUiLanguage } from '../ui-language'
import './loading-skeleton.css'

export function LoadingSkeleton({ variant = 'rows', label }: {
  variant?: 'workspace' | 'page' | 'rows' | 'editor' | 'inline'
  label?: string
}) {
  const { t } = useUiLanguage()
  return <span className={`loading-skeleton skeleton-${variant}`} role="status" aria-busy="true"
    aria-label={label ?? t('正在加载…', 'Loading…')}>
    <span className="skeleton-lines" aria-hidden="true"><i /><i /><i /></span>
  </span>
}
