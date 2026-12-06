/**
 * Гроші — цілі числа в мінімальних одиницях валюти (форинти, євроценти, копійки).
 * Дробові числа з'являються лише в момент показу.
 */

export interface CurrencyInfo {
  code: string
  /** Кількість знаків після коми. */
  decimals: number
}

/** Валюти, які можна додати в застосунку. HUF ведеться без філлерів. */
export const CURRENCY_CATALOG: readonly CurrencyInfo[] = [
  { code: 'HUF', decimals: 0 },
  { code: 'EUR', decimals: 2 },
  { code: 'UAH', decimals: 2 },
  { code: 'USD', decimals: 2 },
  { code: 'PLN', decimals: 2 },
  { code: 'GBP', decimals: 2 },
  { code: 'CHF', decimals: 2 },
  { code: 'CZK', decimals: 2 },
  { code: 'RON', decimals: 2 },
]

export const DEFAULT_BASE_CURRENCY = 'HUF'

export function isKnownCurrency(code: unknown): code is string {
  return typeof code === 'string' && CURRENCY_CATALOG.some((c) => c.code === code)
}

export function decimalsOf(code: string): number {
  return CURRENCY_CATALOG.find((c) => c.code === code)?.decimals ?? 2
}

/** Найбільша сума одного запису: 999 999 999 цілих одиниць валюти. */
export const MAX_INTEGER_DIGITS = 9

/**
 * Розбирає введену суму в мінімальні одиниці: `"1 234,5"` → 123450 для двох знаків.
 * Повертає `null` для порожнього, від'ємного або надто точного значення.
 */
export function parseAmount(text: string, decimals: number): number | null {
  const clean = text.replace(/[\s  ']/g, '').replace(',', '.')
  const m = /^(\d+)(?:\.(\d*))?$/.exec(clean)
  if (!m) return null
  const int = m[1]!.replace(/^0+(?=\d)/, '')
  const frac = m[2] ?? ''
  if (int.length > MAX_INTEGER_DIGITS || frac.length > decimals) return null
  return Number(int) * 10 ** decimals + Number(frac.padEnd(decimals, '0') || 0)
}

/**
 * Сума, що може бути від'ємною (початковий залишок із боргом): `"-1 500"` → −1500.
 * Мінус приймається в усіх звичних написаннях: `-`, `−`, `–`.
 */
export function parseSignedAmount(text: string, decimals: number): number | null {
  const trimmed = text.trim()
  const negative = /^[-−–]/.test(trimmed)
  const value = parseAmount(negative ? trimmed.slice(1) : trimmed, decimals)
  if (value === null) return null
  return negative && value !== 0 ? -value : value
}

/** Мінімальні одиниці як десятковий рядок без локалі: 123450 → `"1234.50"`. */
export function minorToDecimalString(minor: number, decimals: number): string {
  if (!Number.isSafeInteger(minor)) throw new RangeError(`amount must be an integer, got ${minor}`)
  const sign = minor < 0 ? '-' : ''
  const digits = String(Math.abs(minor)).padStart(decimals + 1, '0')
  if (decimals === 0) return sign + digits
  return `${sign}${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`
}

export type SignDisplay = 'auto' | 'always' | 'never'

const formatters = new Map<string, Intl.NumberFormat>()

/** Сума з позначкою валюти за правилами мови: `12 345 Ft`, `€1,234.50`. */
export function formatMoney(minor: number, currency: string, locale: string, sign: SignDisplay = 'auto'): string {
  const decimals = decimalsOf(currency)
  // Нуль зі знаком мінус (наприклад, «−0» як протилежне до нуля) показується звичайним нулем.
  const value = minor === 0 ? 0 : minor / 10 ** decimals
  const key = `${locale}|${currency}|${sign}`
  let fmt = formatters.get(key)
  if (!fmt) {
    const options: Intl.NumberFormatOptions = {
      style: 'currency',
      currency,
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      signDisplay: sign === 'always' ? 'exceptZero' : sign,
    }
    try {
      fmt = new Intl.NumberFormat(locale, options)
    } catch {
      // Код валюти, якого не знає Intl: число й код після нього.
      const plain = new Intl.NumberFormat(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
      return `${plain.format(value)} ${currency}`
    }
    formatters.set(key, fmt)
  }
  return fmt.format(value)
}

const compact = new Map<string, Intl.NumberFormat>()

/**
 * Сума коротко, без позначки валюти: «1,25 млн», «800 тис.», `1.2M`. Для поділок осі графіка,
 * де повна сума не вміщається; сама валюта підписана поруч.
 */
export function formatMoneyCompact(minor: number, currency: string, locale: string): string {
  let fmt = compact.get(locale)
  if (!fmt) compact.set(locale, (fmt = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 2 })))
  return fmt.format(minor === 0 ? 0 : minor / 10 ** decimalsOf(currency))
}

const symbols = new Map<string, string>()

/** Позначка валюти, якою її пише `formatMoney`: `Ft`, `€`. Для невідомого коду — сам код. */
export function currencySymbol(currency: string, locale: string): string {
  const key = `${locale}|${currency}`
  let symbol = symbols.get(key)
  if (symbol === undefined) {
    try {
      const parts = new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).formatToParts(0)
      symbol = parts.find((part) => part.type === 'currency')?.value ?? currency
    } catch {
      symbol = currency
    }
    symbols.set(key, symbol)
  }
  return symbol
}

/* ---------- Курси ---------- */

/** Курс — десятковий рядок: скільки одиниць базової валюти дають за 1 одиницю іншої. До 6 знаків після коми. */
const RATE_RE = /^(\d{1,9})(?:\.(\d{1,6}))?$/

/** Приводить введений курс до зберігання: `" 395,50 "` → `"395.5"`. Нуль і сміття дають `null`. */
export function normalizeRate(text: string): string | null {
  const clean = text.trim().replace(/[\s  ]/g, '').replace(',', '.').replace(/\.$/, '')
  const m = RATE_RE.exec(clean)
  if (!m) return null
  const int = m[1]!.replace(/^0+(?=\d)/, '')
  const frac = (m[2] ?? '').replace(/0+$/, '')
  if (/^0*$/.test(int) && frac === '') return null
  return frac ? `${int}.${frac}` : int
}

export function isValidRate(value: unknown): value is string {
  return typeof value === 'string' && normalizeRate(value) === value
}

/**
 * Перераховує суму в базову валюту цілочисельною арифметикою.
 * Округлення — до найближчої мінімальної одиниці, половина йде вгору.
 */
export function convertToBase(amountMinor: number, currency: string, rate: string, baseCurrency: string): number {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) throw new RangeError('amount must be a non-negative integer')
  const m = RATE_RE.exec(rate)
  if (!m) throw new RangeError(`invalid rate: ${rate}`)
  const frac = m[2] ?? ''
  const rateScaled = BigInt(m[1]! + frac)
  // amount / 10^from × rate / 10^fracLen × 10^to
  const exponent = decimalsOf(baseCurrency) - decimalsOf(currency) - frac.length
  let numerator = BigInt(amountMinor) * rateScaled
  let denominator = 1n
  if (exponent >= 0) numerator *= 10n ** BigInt(exponent)
  else denominator = 10n ** BigInt(-exponent)
  const rounded = (numerator * 2n + denominator) / (denominator * 2n)
  const result = Number(rounded)
  if (!Number.isSafeInteger(result)) throw new RangeError('converted amount is too large')
  return result
}
