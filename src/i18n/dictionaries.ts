import type { Language } from '../lib/language'
import { en } from './en'
import { hu } from './hu'
import { uk, type Dictionary, type MessageKey } from './uk'

export type { Dictionary, MessageKey }

export const DICTIONARIES: Record<Language, Dictionary> = { uk, en, hu }

export type Params = Record<string, string | number>

/** Підставляє `{name}` у текст. Невідома підстановка лишається як є, щоб її було видно. */
export function format(template: string, params?: Params): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : whole,
  )
}

export function translate(lang: Language, key: MessageKey, params?: Params): string {
  return format(DICTIONARIES[lang][key] ?? uk[key], params)
}

/** Основа ключа з формами множини: `records.count` для `records.count.one`, `.few`, `.many`, `.other`. */
type PluralBase<K> = K extends `${infer Base}.other` ? Base : never
export type PluralKey = PluralBase<MessageKey>

/** Текст із числом у правильній формі множини для мови. */
export function translatePlural(lang: Language, base: PluralKey, n: number, params?: Params): string {
  const form = new Intl.PluralRules(lang).select(n)
  const dict = DICTIONARIES[lang] as Record<string, string | undefined>
  return format(dict[`${base}.${form}`] ?? dict[`${base}.other`] ?? base, { n, ...params })
}

export function isMessageKey(key: string): key is MessageKey {
  return Object.hasOwn(uk, key)
}
