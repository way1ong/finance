import { ratio } from './percent'

/**
 * Лінія тренду й ковзне середнє (розділ «Лінія тренду» у SPEC.md).
 * На вхід ідуть суми повних бюджетних місяців за порядком. Нічого не округлюється:
 * значення лінії округлює показ.
 */

/** Зі скількох повних місяців будується лінія тренду. */
export const TREND_MIN_MONTHS = 3
/** Скільки місяців у ковзному середньому: цей і два попередні. */
export const MOVING_AVERAGE_MONTHS = 3

export interface Trend {
  /** Нахил b: на скільки показник змінюється за місяць. */
  slope: number
  /** Початок a: значення лінії в першому місяці періоду (x = 0). */
  intercept: number
  /** Середнє за період ȳ. */
  mean: number
  /**
   * Нахил як частка середнього за період: b ÷ ȳ. Для від'ємного середнього (чистий потік, залишок у мінусі)
   * ділиться на його модуль, щоб знак відсотка збігався зі знаком нахилу. `null`, якщо середнє нуль.
   */
  slopeShare: number | null
  /** Значення лінії для кожного місяця періоду. */
  line: number[]
}

/** Середнє; `null` для порожнього списку. */
export function mean(values: readonly number[]): number | null {
  if (!values.length) return null
  let sum = 0
  for (const value of values) sum += value
  return sum / values.length
}

/**
 * Пряма методом найменших квадратів через місячні суми: для місяців x = 0…n−1
 * нахил b = Σ(x − x̄)(y − ȳ) ÷ Σ(x − x̄)², початок a = ȳ − b × x̄.
 * `null`, якщо місяців менше трьох: тоді лінії немає.
 */
export function linearTrend(values: readonly number[]): Trend | null {
  const n = values.length
  if (n < TREND_MIN_MONTHS) return null
  const xMean = (n - 1) / 2
  const yMean = mean(values)!
  let covariance = 0
  let variance = 0
  values.forEach((y, x) => {
    covariance += (x - xMean) * (y - yMean)
    variance += (x - xMean) ** 2
  })
  const slope = covariance / variance
  const intercept = yMean - slope * xMean
  return {
    slope,
    intercept,
    mean: yMean,
    slopeShare: ratio(slope, Math.abs(yMean)),
    line: values.map((_, x) => intercept + slope * x),
  }
}

/**
 * Ковзне середнє: для кожного місяця — середнє цього й двох попередніх.
 * Для перших двох місяців періоду береться середнє наявних.
 */
export function movingAverage(values: readonly number[], window = MOVING_AVERAGE_MONTHS): number[] {
  return values.map((_, i) => {
    const from = Math.max(0, i - window + 1)
    let sum = 0
    for (let k = from; k <= i; k++) sum += values[k]!
    return sum / (i - from + 1)
  })
}
