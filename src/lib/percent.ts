/**
 * Відсотки з розділу «Розрахунки» специфікації.
 * Частка зберігається числом (0,25 = 25%); `null` означає «немає даних» і показується як «—».
 */

export const NO_DATA = '—'

/** Частка `part` у `whole`; `null`, якщо знаменник нуль або даних немає. */
export function ratio(part: number | null | undefined, whole: number | null | undefined): number | null {
  if (part == null || whole == null || !Number.isFinite(part) || !Number.isFinite(whole) || whole === 0) return null
  return part / whole
}

/** Зміна відносно попереднього значення: (поточний − попередній) ÷ попередній. */
export function change(current: number | null | undefined, previous: number | null | undefined): number | null {
  if (current == null || previous == null) return null
  return ratio(current - previous, previous)
}

export type PercentSign = 'auto' | 'always'

/**
 * Зміна частки у відсоткових пунктах, завжди зі знаком і з одним знаком після коми:
 * 0,004 → «+0,4», −0,0125 → «−1,3». Так підписано нахил лінії тренду, коли графік показує відсотки.
 */
export function formatPoints(value: number | null, locale: string): string {
  if (value === null || !Number.isFinite(value)) return NO_DATA
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format(value * 100)
}

/**
 * Відсоток для показу: цілий, а значення менші за 10% — з одним знаком після коми.
 * 0,0934 → «9,3%», 0,25 → «25%», 0 → «0%», null → «—».
 */
export function formatPercent(value: number | null, locale: string, sign: PercentSign = 'auto'): string {
  if (value === null || !Number.isFinite(value)) return NO_DATA
  const oneDecimal = Math.round(Math.abs(value) * 1000) / 10
  const digits = oneDecimal > 0 && oneDecimal < 10 ? 1 : 0
  return new Intl.NumberFormat(locale, {
    style: 'percent',
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
    signDisplay: sign === 'always' ? 'exceptZero' : 'auto',
  }).format(value)
}
