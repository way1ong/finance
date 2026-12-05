import { MAX_INTEGER_DIGITS, minorToDecimalString, parseAmount } from './money'

/**
 * Введення суми з екранної клавіатури. Стан — рядок, як його набрано:
 * цифри й не більше однієї крапки (`"1234.5"`). Порожній рядок означає нуль.
 */

export type AmountKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'sep' | 'back' | 'clear'

export function pressKey(state: string, key: AmountKey, decimals: number): string {
  if (key === 'clear') return ''
  if (key === 'back') return state.slice(0, -1)
  const [int = '', frac] = state.split('.')
  if (key === 'sep') {
    if (decimals === 0 || frac !== undefined) return state
    return `${int || '0'}.`
  }
  if (frac !== undefined) return frac.length < decimals ? state + key : state
  if (int === '0') return key
  if (int.length >= MAX_INTEGER_DIGITS) return state
  return int + key
}

/** Набране значення в мінімальних одиницях валюти. */
export function inputToMinor(state: string, decimals: number): number {
  return parseAmount(state || '0', decimals) ?? 0
}

/** Стан для редагування наявної суми: без зайвих нулів у дробовій частині. */
export function minorToInput(minor: number, decimals: number): string {
  if (minor === 0) return ''
  const text = minorToDecimalString(minor, decimals)
  return decimals === 0 ? text : text.replace(/\.?0+$/, '')
}

/** Після зміни валюти: обрізає дробову частину до нової точності. */
export function fitDecimals(state: string, decimals: number): string {
  const [int = '', frac] = state.split('.')
  if (frac === undefined) return state
  if (decimals === 0) return int === '0' ? '' : int
  return `${int}.${frac.slice(0, decimals)}`
}

/** Розділювачі числа за правилами мови. */
export function numberSeparators(locale: string): { group: string; decimal: string } {
  const parts = new Intl.NumberFormat(locale, { useGrouping: 'always' }).formatToParts(1234567.5)
  return {
    group: parts.find((p) => p.type === 'group')?.value ?? ' ',
    decimal: parts.find((p) => p.type === 'decimal')?.value ?? ',',
  }
}

/** Набране значення для показу: з групами розрядів і комою мови; `"1234."` → `1 234,`. */
export function displayInput(state: string, locale: string): string {
  const { group, decimal } = numberSeparators(locale)
  const [int = '', frac] = state.split('.')
  const grouped = (int || '0').replace(/\B(?=(\d{3})+(?!\d))/g, group)
  return frac === undefined ? grouped : `${grouped}${decimal}${frac}`
}

/**
 * Сума для звичайного поля введення: без груп розрядів, з комою мови, з мінусом
 * для від'ємної. Групи не ставляться, бо в деяких мовах їхній знак — кома.
 */
export function amountToText(minor: number, decimals: number, locale: string): string {
  const text = minorToInput(Math.abs(minor), decimals).replace('.', numberSeparators(locale).decimal)
  return minor < 0 ? `-${text}` : text
}
