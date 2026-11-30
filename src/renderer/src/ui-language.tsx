import { createContext, useContext, useEffect, useMemo } from 'react'
import type { ReactNode } from 'react'
import type { UiLanguage } from '../../shared/ui-language'

type Translator = (chinese: string, english: string) => string

const UiLanguageContext = createContext<{ language: UiLanguage; t: Translator }>({
  language: 'zh-CN',
  t: chinese => chinese,
})

export function UiLanguageProvider({ language, children }: { language: UiLanguage; children: ReactNode }) {
  const value = useMemo(() => ({ language, t: (chinese: string, english: string) => language === 'en' ? english : chinese }), [language])
  useEffect(() => {
    const previous = document.documentElement.lang
    document.documentElement.lang = language
    return () => { document.documentElement.lang = previous }
  }, [language])
  return <UiLanguageContext.Provider value={value}>{children}</UiLanguageContext.Provider>
}

export function useUiLanguage() {
  return useContext(UiLanguageContext)
}
