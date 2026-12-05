import { FIRST_MONTH, isMonthKey, type MonthKey } from './month'

/**
 * Сума, що змінюється з часом: список `{ fromMonth, amount }`. Нова сума додається новим рядком
 * і діє з бюджетного місяця `fromMonth` вперед, тож минулі місяці лишаються такими, якими були
 * (принцип 6). Так зберігаються суми планових платежів і ліміти.
 */
export interface AmountRule {
  fromMonth: MonthKey
  /** У мінімальних одиницях валюти. */
  amount: number
}

function isAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

const byMonth = (a: AmountRule, b: AmountRule) => (a.fromMonth < b.fromMonth ? -1 : a.fromMonth > b.fromMonth ? 1 : 0)

/** Впорядковує правила, відкидає неправильні й зайві: однакові суми поспіль — це одне правило. */
export function normalizeAmounts(rules: readonly AmountRule[] | undefined | null): AmountRule[] {
  const months = new Map<MonthKey, number>()
  for (const rule of rules ?? []) {
    if (rule && isMonthKey(rule.fromMonth) && isAmount(rule.amount)) months.set(rule.fromMonth, rule.amount)
  }
  const sorted = [...months].map(([fromMonth, amount]) => ({ fromMonth, amount })).sort(byMonth)
  return sorted.filter((rule, i) => i === 0 || sorted[i - 1]!.amount !== rule.amount)
}

/**
 * Що діє для місяців, раніших за перше правило:
 * `first` — та сама сума, що й у першому правилі (плановий платіж завжди має суму);
 * `none` — нуль (ліміту тоді ще не було).
 */
export type BeforeFirst = 'first' | 'none'

/** Сума для місяця: останнє правило, що вже діє. */
export function amountFor(rules: readonly AmountRule[], month: MonthKey, before: BeforeFirst = 'first'): number {
  let found: AmountRule | null = null
  let earliest: AmountRule | null = null
  for (const rule of rules) {
    if (!earliest || rule.fromMonth < earliest.fromMonth) earliest = rule
    if (rule.fromMonth <= month && (!found || rule.fromMonth >= found.fromMonth)) found = rule
  }
  if (found) return found.amount
  return before === 'first' ? (earliest?.amount ?? 0) : 0
}

/**
 * Нова сума з місяця `fromMonth`: пізніші правила замінюються, раніші лишаються.
 * `fromMonth: null` означає «для всієї історії»: лишається одне правило.
 */
export function setAmountFrom(rules: readonly AmountRule[], fromMonth: MonthKey | null, amount: number): AmountRule[] {
  if (!isAmount(amount)) throw new RangeError(`amount must be a non-negative integer, got ${amount}`)
  if (fromMonth === null) return [{ fromMonth: FIRST_MONTH, amount }]
  if (!isMonthKey(fromMonth)) throw new RangeError(`invalid month key: ${fromMonth}`)
  const earlier = normalizeAmounts(rules).filter((rule) => rule.fromMonth < fromMonth)
  // Без раніших правил нова сума — єдина: вона діє й для місяців до `fromMonth` (правило `first`).
  return normalizeAmounts([...earlier, { fromMonth, amount }])
}

/** Остання сума у списку: та, що діє найпізніше. */
export function latestAmount(rules: readonly AmountRule[]): number {
  const sorted = normalizeAmounts(rules)
  return sorted[sorted.length - 1]?.amount ?? 0
}
