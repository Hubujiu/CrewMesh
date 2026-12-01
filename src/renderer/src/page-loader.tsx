import { useSyncExternalStore, type FunctionComponent } from 'react'
import { Button } from './ui-kit/Button'
import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import { useUiLanguage } from './ui-language'

export function loadPage<Props extends object>(load: () => Promise<FunctionComponent<Props>>) {
  let result: FunctionComponent<Props> | Error | undefined
  let pending = false
  const listeners = new Set<() => void>()
  const notify = () => { for (const listener of listeners) listener() }
  const snapshot = () => result
  function preload() {
    if (result || pending) return
    pending = true
    void load().then(module => { result = module }, error => {
      result = error instanceof Error ? error : new Error(String(error))
    }).finally(() => { pending = false; notify() })
  }
  function subscribe(listener: () => void) {
    listeners.add(listener)
    preload()
    return () => { listeners.delete(listener) }
  }
  function Page(props: Props) {
    const View = useSyncExternalStore(subscribe, snapshot)
    const { t } = useUiLanguage()
    if (!View) return <LoadingSkeleton variant="page" />
    if (View instanceof Error) return <div className="team-page">
      <p className="team-error" role="alert" data-feedback="error">{t('无法加载页面。', 'Could not load this page.')}</p>
      <Button onClick={() => { result = undefined; preload(); notify() }}>{t('重试', 'Retry')}</Button>
    </div>
    return <View {...props} />
  }
  return Object.assign(Page, { preload })
}
