import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react'
import {
  isMessageKey,
  translate,
  translatePlural,
  type MessageKey,
  type Params,
  type PluralKey,
} from '../i18n/dictionaries'
import { categoryLabel } from '../lib/categories'
import { LOCALES, type Language } from '../lib/language'
import type { Category } from '../lib/model'

interface I18n {
  lang: Language
  locale: string
  t: (key: MessageKey, params?: Params) => string
  /** Текст із числом у правильній формі множини. */
  tn: (key: PluralKey, n: number, params?: Params) => string
  /** Назва типу: власна або переклад початкової. */
  categoryName: (category: Category | undefined) => string
}

const I18nContext = createContext<I18n | null>(null)

export function I18nProvider({ lang, children }: { lang: Language; children: ReactNode }) {
  const t = useCallback((key: MessageKey, params?: Params) => translate(lang, key, params), [lang])
  const tn = useCallback((key: PluralKey, n: number, params?: Params) => translatePlural(lang, key, n, params), [lang])
  const categoryName = useCallback(
    (category: Category | undefined) => {
      if (!category) return translate(lang, 'common.unknown')
      return categoryLabel(category, (presetKey) => {
        const key = `category.${presetKey}`
        return isMessageKey(key) ? translate(lang, key) : null
      })
    },
    [lang],
  )
  const value = useMemo(
    () => ({ lang, locale: LOCALES[lang], t, tn, categoryName }),
    [lang, t, tn, categoryName],
  )
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18n {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n outside I18nProvider')
  return ctx
}
