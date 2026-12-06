import type { IsoDate } from './date'
import type { Rate } from './model'
import { convertToBase } from './money'

/**
 * Курс, чинний на дату: запис із найпізнішим `fromDate`, що не пізніший за дату.
 * Якщо дата раніша за перший курс, береться перший: інакше старі записи не було б чим перерахувати.
 */
export function rateOn(rates: readonly Rate[], currency: string, date: IsoDate): Rate | null {
  let best: Rate | null = null
  let earliest: Rate | null = null
  for (const rate of rates) {
    if (rate.deleted || rate.currency !== currency) continue
    if (!earliest || isBefore(rate, earliest)) earliest = rate
    if (rate.fromDate <= date && (!best || isBefore(best, rate))) best = rate
  }
  return best ?? earliest
}

/** Порядок курсів: за датою початку, далі за часом створення. */
function isBefore(a: Rate, b: Rate): boolean {
  return a.fromDate !== b.fromDate ? a.fromDate < b.fromDate : a.createdAt < b.createdAt
}

export interface BaseAmount {
  baseAmount: number
  /** Курс, за яким пораховано; `null` для базової валюти. */
  rate: string | null
}

/** Сума в базовій валюті на дату запису; `null`, якщо для валюти ще немає курсу. */
export function toBaseAmount(
  amount: number,
  currency: string,
  date: IsoDate,
  baseCurrency: string,
  rates: readonly Rate[],
): BaseAmount | null {
  if (currency === baseCurrency) return { baseAmount: amount, rate: null }
  const rate = rateOn(rates, currency, date)
  if (!rate) return null
  return { baseAmount: convertToBase(amount, currency, rate.rate, baseCurrency), rate: rate.rate }
}

/** Історія курсів валюти: найновіші зверху. */
export function rateHistory(rates: readonly Rate[], currency: string): Rate[] {
  return rates.filter((r) => !r.deleted && r.currency === currency).sort((a, b) => (isBefore(a, b) ? 1 : -1))
}
