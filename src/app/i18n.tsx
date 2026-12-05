import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react'
import { translate, type MessageKey, type Params } from '../i18n/dictionaries'
import { LOCALES, type Language } from '../lib/language'

interface I18n {
  lang: Language
  locale: string
  t: (key: MessageKey, params?: Params) => string
}

const I18nContext = createContext<I18n | null>(null)

export function I18nProvider({ lang, children }: { lang: Language; children: ReactNode }) {
  const t = useCallback((key: MessageKey, params?: Params) => translate(lang, key, params), [lang])
  const value = useMemo(() => ({ lang, locale: LOCALES[lang], t }), [lang, t])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18n {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n outside I18nProvider')
  return ctx
}
