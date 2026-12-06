import { isMonthKey, type MonthKey } from './month'

/**
 * Резервний фонд: сума, яка має завжди лишатися на балансі. Усе понад неї — вільний залишок.
 * Зміна суми діє з вибраного бюджетного місяця вперед, минулі місяці лишаються такими, якими були.
 */
export interface ReserveRule {
  fromMonth: MonthKey
  /** У мінімальних одиницях базової валюти; 0 вимикає фонд із цього місяця. */
  amount: number
}

function isAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** Впорядковує правила й відкидає неправильні та зайві. Порожній список означає, що фонду немає. */
export function normalizeReserveFund(rules: readonly ReserveRule[] | undefined | null): ReserveRule[] {
  const byMonth = new Map<MonthKey, number>()
  for (const rule of rules ?? []) {
    if (rule && isMonthKey(rule.fromMonth) && isAmount(rule.amount)) byMonth.set(rule.fromMonth, rule.amount)
  }
  const sorted = [...byMonth].sort(([a], [b]) => (a < b ? -1 : 1)).map(([fromMonth, amount]) => ({ fromMonth, amount }))
  // Однакові суми поспіль — це одне правило, а нуль на початку нічого не означає.
  return sorted.filter((rule, i) => (i === 0 ? rule.amount !== 0 : sorted[i - 1]!.amount !== rule.amount))
}

/** Сума фонду для місяця: останнє правило, що вже діє. До першого правила фонду ще не було. */
export function reserveFor(month: MonthKey, rules: readonly ReserveRule[]): number {
  let from = ''
  let amount = 0
  for (const rule of rules) {
    if (rule.fromMonth <= month && rule.fromMonth >= from) {
      from = rule.fromMonth
      amount = rule.amount
    }
  }
  return amount
}

/** Нова сума фонду з місяця `fromMonth`: пізніші правила замінюються, раніші лишаються. */
export function setReserveFund(rules: readonly ReserveRule[], fromMonth: MonthKey, amount: number): ReserveRule[] {
  if (!isAmount(amount)) throw new RangeError(`reserve fund must be a non-negative integer, got ${amount}`)
  if (!isMonthKey(fromMonth)) throw new RangeError(`invalid month key: ${fromMonth}`)
  const earlier = normalizeReserveFund(rules).filter((rule) => rule.fromMonth < fromMonth)
  return normalizeReserveFund([...earlier, { fromMonth, amount }])
}

/** Вільний залишок: те, що лишається понад резервний фонд і відкладене на періодичні платежі. */
export function freeBalance(balance: number, reserve: number, setAside = 0): number {
  return balance - reserve - setAside
}

/** На скільки залишок менший за фонд; 0, якщо фонд цілий або його немає. */
export function reserveShortfall(balance: number, reserve: number): number {
  return reserve > 0 && balance < reserve ? reserve - balance : 0
}

export type ReserveState =
  /** Фонду немає й нічого не відкладено: вільний залишок дорівнює залишку. */
  | { kind: 'none'; free: number }
  | { kind: 'ok'; free: number }
  /** Залишок покриває фонд, але не все відкладене на платежі. */
  | { kind: 'setAsideShort'; free: number; shortfall: number }
  /** Фонд зачеплено: залишок менший за нього. */
  | { kind: 'breached'; free: number; shortfall: number }

export function reserveState(balance: number, reserve: number, setAside = 0): ReserveState {
  const free = freeBalance(balance, reserve, setAside)
  if (reserve <= 0 && setAside <= 0) return { kind: 'none', free }
  const shortfall = reserveShortfall(balance, reserve)
  if (shortfall > 0) return { kind: 'breached', free, shortfall }
  if (free < 0) return { kind: 'setAsideShort', free, shortfall: -free }
  return { kind: 'ok', free }
}

/**
 * Попередження для форми запису: запис зменшує залишок на `-delta`, і після нього залишок
 * менший за фонд. Повертає, скільки бракуватиме; 0 — попереджати нема про що.
 */
export function reserveWarning(balance: number, delta: number, reserve: number): number {
  return delta < 0 ? reserveShortfall(balance + delta, reserve) : 0
}
