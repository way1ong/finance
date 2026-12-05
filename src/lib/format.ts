import { diffDays, parseIso, toLocalDate, type IsoDate } from './date'
import { parseMonthKey, type MonthKey } from './month'

/** Показ дат і місяців за правилами мови. Лише для інтерфейсу, без розрахунків. */

const cache = new Map<string, Intl.DateTimeFormat>()

function fmt(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`
  let f = cache.get(key)
  if (!f) cache.set(key, (f = new Intl.DateTimeFormat(locale, options)))
  return f
}

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1)

/** Назва місяця: «Грудень». */
export function monthName(month: number, locale: string): string {
  return capitalize(fmt(locale, { month: 'long' }).format(new Date(2026, month - 1, 1, 12)))
}

/** Назва місяця посеред речення, як її пише мова: «грудень», «December», «december». */
export function monthWord(month: number, locale: string): string {
  return fmt(locale, { month: 'long' }).format(new Date(2026, month - 1, 1, 12))
}

/** Місяць із роком посеред речення: «грудень 2026», «December 2026», «2026. december». */
export function monthPhrase(key: MonthKey, locale: string): string {
  const { year, month } = parseMonthKey(key)
  const parts = fmt(locale, { month: 'long', year: 'numeric' }).formatToParts(new Date(year, month - 1, 1, 12))
  // Без кінцевого «р.» української локалі.
  while (parts.length && parts[parts.length - 1]!.type === 'literal') parts.pop()
  return parts.map((p) => p.value).join('')
}

/** Заголовок місяця: «Грудень 2026», «December 2026», «2026. december». */
export function monthTitle(key: MonthKey, locale: string): string {
  return capitalize(monthPhrase(key, locale))
}

/** Коротка дата: «5 груд.», з роком, якщо він не поточний. */
export function shortDate(date: IsoDate, locale: string, today?: IsoDate): string {
  const withYear = today !== undefined && parseIso(date).year !== parseIso(today).year
  return fmt(locale, { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) }).format(toLocalDate(date))
}

/** Повна дата: «5 грудня 2026 р.». */
export function longDate(date: IsoDate, locale: string): string {
  return fmt(locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(toLocalDate(date))
}

/** День і місяць без року: «14 березня», «March 14», «március 14.». */
export function dayMonth(date: IsoDate, locale: string): string {
  return fmt(locale, { day: 'numeric', month: 'long' }).format(toLocalDate(date))
}

/** Назва дня тижня: «п’ятниця», «Friday», «péntek». */
export function weekdayName(date: IsoDate, locale: string): string {
  return fmt(locale, { weekday: 'long' }).format(toLocalDate(date))
}

/** Коротка назва місяця для тісних місць: «Груд.», а з роком, якщо він не збігається з `baseYear`, — «Січ. 2027». */
export function shortMonth(key: MonthKey, locale: string, baseYear?: number): string {
  const { year, month } = parseMonthKey(key)
  const name = capitalize(fmt(locale, { month: 'short' }).format(new Date(year, month - 1, 1, 12)))
  return baseYear !== undefined && year !== baseYear ? `${name} ${year}` : name
}

/**
 * Проміжок дат без року: «10 груд. – 9 січ.». Рік стоїть поруч у назві місяця,
 * тому й на межі років проміжок лишається коротким.
 */
export function dateRange(from: IsoDate, to: IsoDate, locale: string): string {
  const f = fmt(locale, { day: 'numeric', month: 'short' })
  return `${f.format(toLocalDate(from))} – ${f.format(toLocalDate(to))}`
}

export interface DayWords {
  today: string
  yesterday: string
}

/** Заголовок дня у списку: «Сьогодні», «Вчора» або «сб, 5 грудня» (з роком, якщо він інший). */
export function dayLabel(date: IsoDate, today: IsoDate, locale: string, words: DayWords): string {
  const delta = diffDays(date, today)
  if (delta === 0) return words.today
  if (delta === 1) return words.yesterday
  const withYear = parseIso(date).year !== parseIso(today).year
  return fmt(locale, { weekday: 'short', day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}) }).format(
    toLocalDate(date),
  )
}

/** Коротко про день усередині речення: «сьогодні», «вчора» або «5 груд.» (з роком, якщо він інший). */
export function shortDayLabel(date: IsoDate, today: IsoDate, locale: string, words: DayWords): string {
  const delta = diffDays(date, today)
  if (delta === 0) return words.today.toLocaleLowerCase(locale)
  if (delta === 1) return words.yesterday.toLocaleLowerCase(locale)
  return shortDate(date, locale, today)
}

/** Час події з UTC-мітки: «5 груд. 2026 р., 15:42» за місцевим часом. */
export function dateTime(timestamp: string, locale: string): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ''
  return fmt(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

/** Те саме коротко, для вузьких колонок: «5 груд., 15:42»; з роком, якщо він не поточний. */
export function shortDateTime(timestamp: string, locale: string, today?: IsoDate): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ''
  const withYear = today !== undefined && date.getFullYear() !== parseIso(today).year
  return fmt(locale, {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

/** Назва валюти мовою інтерфейсу: «євро», «Hungarian forint». */
export function currencyName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames(locale, { type: 'currency' }).of(code) ?? code
  } catch {
    return code
  }
}

/** Десятковий рядок курсу для показу: `"395.5"` → «395,5». */
export function formatRate(rate: string, locale: string): string {
  const value = Number(rate)
  if (!Number.isFinite(value)) return rate
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(value)
}
