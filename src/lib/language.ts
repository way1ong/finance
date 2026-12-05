/** Мови інтерфейсу. Порядок — порядок у списку вибору. */
export const LANGUAGES = ['uk', 'en', 'hu'] as const
export type Language = (typeof LANGUAGES)[number]

export const DEFAULT_LANGUAGE: Language = 'uk'

/** Локаль для Intl: формат чисел, сум і дат. */
export const LOCALES: Record<Language, string> = {
  uk: 'uk-UA',
  en: 'en-GB',
  hu: 'hu-HU',
}

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value)
}

/**
 * Мова при першому запуску: перша з мов телефона, яку підтримує застосунок,
 * інакше українська. Приймає `navigator.languages` (наприклад `['hu-HU', 'en']`).
 */
export function pickLanguage(preferred: readonly string[] | undefined): Language {
  for (const tag of preferred ?? []) {
    const base = tag.toLowerCase().split(/[-_]/)[0]
    if (base === 'ru' || base === 'be') continue
    if (isLanguage(base)) return base
  }
  return DEFAULT_LANGUAGE
}
