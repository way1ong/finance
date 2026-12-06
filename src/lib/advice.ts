import { ADVICE_RULES } from './adviceRules'
import { analysisMonths, monthlyFlows } from './analysis'
import { isUnrecorded } from './balance'
import { budgetLines, monthProgress } from './budgets'
import { indexById, topLevelId } from './categories'
import { addDays, type IsoDate } from './date'
import type { Forecast } from './forecast'
import { goalLag, type GoalIndex, type GoalState } from './goals'
import type { Budget, Category, PlanItem, Transaction } from './model'
import { budgetMonthOf, budgetMonthRange, diffMonths, isMonthKey, type MonthKey, type MonthStartRule } from './month'
import { ratio } from './percent'
import { monthsFrom } from './periods'
import {
  nextOpen,
  occurrencesOf,
  planCalendar,
  remainingOf,
  type AttentionItem,
  type PlanContext,
  type PlanIndex,
} from './plan'
import type { ReserveState } from './reserve'
import { mean } from './trend'

/**
 * Поради (розділ «Поради» у SPEC.md): що варто знати про гроші саме зараз.
 * Кожна порада рахується на пристрої за правилом; пороги зібрані в `adviceRules.ts`.
 * Текст складає екран зі словника, а сюди він не потрапляє: тут лише числа, назви й рівень.
 */

export const ADVICE_LEVELS = ['critical', 'attention', 'info'] as const
/** Рівень поради: критично, увага, інформація. */
export type AdviceLevel = (typeof ADVICE_LEVELS)[number]

interface AdviceBase {
  /** Сталий ключ: за ним пораду ховають до кінця місяця. */
  id: string
  level: AdviceLevel
}

export type AdviceDetails =
  /** Резервний фонд зачеплено: залишок менший за нього. */
  | { kind: 'reserveBreached'; shortfall: number }
  /** Залишок піде в мінус: прогноз показує від'ємний залишок. */
  | { kind: 'balanceNegative'; month: MonthKey; amount: number }
  /** Прострочені платежі: дата минула, а запису немає. */
  | { kind: 'overdue'; count: number; amount: number }
  /** Збір не встиг: дата минула, а зібрано не все. */
  | { kind: 'goalLate'; goalId: string; name: string; toCollect: number; progress: number }
  /** Резервний фонд під загрозою: прогноз показує залишок, менший за фонд. */
  | { kind: 'reserveThreat'; month: MonthKey; shortfall: number }
  /** Бракує відкладеного: залишок покриває фонд, але вільний залишок від'ємний. */
  | { kind: 'setAsideShort'; shortfall: number }
  /** Ліміт під загрозою: гроші витрачаються швидше, ніж минає місяць. `over` — на скільки ліміт уже перевищено (0, якщо ще ні). */
  | { kind: 'limitAtRisk'; categoryId: string; limit: number; spent: number; over: number; used: number; elapsed: number }
  /** Збір відстає: за минулий місяць відкладено менше за мінімум. */
  | { kind: 'goalBehind'; goalId: string; name: string; collected: number; minimumWas: number; minimum: number }
  /** Важкий місяць попереду: платежів помітно більше, ніж зазвичай. */
  | { kind: 'heavyMonth'; month: MonthKey; total: number; average: number; excess: number }
  /** Категорія росте: середнє за останні місяці більше за середнє попередніх. */
  | { kind: 'categoryGrowing'; categoryId: string; average: number; previous: number; growth: number }
  /** Багато незареєстрованих витрат у поточному місяці. */
  | { kind: 'unrecorded'; amount: number; share: number }
  /** Давно без копії. */
  | { kind: 'backup'; days: number; never: boolean }
  /** Кредит закінчується: скоро звільниться його щомісячна сума. */
  | { kind: 'creditEnding'; planItemId: string; name: string; endDate: IsoDate; payments: number; remaining: number; freed: number }
  /** Підписки за рік. */
  | { kind: 'subscriptions'; count: number; perYear: number; perMonth: number; share: number | null }

export type Advice = AdviceBase & AdviceDetails
export type AdviceKind = AdviceDetails['kind']

/** Порядок порад у межах одного рівня. */
export const ADVICE_KINDS: readonly AdviceKind[] = [
  'reserveBreached',
  'balanceNegative',
  'overdue',
  'goalLate',
  'reserveThreat',
  'setAsideShort',
  'limitAtRisk',
  'goalBehind',
  'heavyMonth',
  'categoryGrowing',
  'unrecorded',
  'backup',
  'creditEnding',
  'subscriptions',
]

const LEVEL_OF: Record<AdviceKind, AdviceLevel> = {
  reserveBreached: 'critical',
  balanceNegative: 'critical',
  overdue: 'critical',
  goalLate: 'critical',
  reserveThreat: 'attention',
  setAsideShort: 'attention',
  limitAtRisk: 'attention',
  goalBehind: 'attention',
  heavyMonth: 'attention',
  categoryGrowing: 'attention',
  unrecorded: 'attention',
  backup: 'attention',
  creditEnding: 'info',
  subscriptions: 'info',
}

/** Про ці речі Огляд уже каже власними блоками («Потребують уваги», «Збори»): серед трьох порад їх там немає. */
export const SHOWN_ON_OVERVIEW: readonly AdviceKind[] = ['overdue', 'goalLate']

/** Початковий тип «Підписки»: планові платежі цього типу й рахуються як підписки. */
export const SUBSCRIPTIONS_PRESET = 'expense.subscriptions'

export interface AdviceInput {
  today: IsoDate
  monthStarts: readonly MonthStartRule[]
  categories: readonly Category[]
  /** Записи разом із незареєстрованими. */
  entries: readonly Transaction[]
  /** З якого дня є дані (`dataStart`). */
  start: IsoDate | null
  budgets: readonly Budget[]
  index: PlanIndex
  ctx: PlanContext
  /** Платежі, що потребують уваги (`needsAttention`). */
  attention: readonly AttentionItem[]
  goals: readonly GoalState[]
  goalIndex: GoalIndex
  forecast: Forecast
  /** Стан резервного фонду на сьогодні. */
  reserve: ReserveState
  /** Скільки днів минуло від останнього експорту; `null` — нагадувати нема про що. */
  backup: { days: number; never: boolean } | null
}

const make = (id: string, details: AdviceDetails): Advice => ({ id, level: LEVEL_OF[details.kind], ...details })

/** Скільки разів на місяць у середньому стається платіж із планових щомісячних. */
function timesPerMonth(item: PlanItem): number {
  const every = Math.max(1, item.schedule.every)
  if (item.schedule.unit === 'week') return 365.25 / 7 / 12 / every
  if (item.schedule.unit === 'year') return 1 / (12 * every)
  if (item.schedule.unit === 'month') return 1 / every
  return 0
}

/** Типи, що ростуть: середнє за останні три повні місяці проти середнього трьох попередніх. */
function growing(input: AdviceInput): Advice[] {
  const n = ADVICE_RULES.growthMonths
  const full = analysisMonths(input.start, input.today, input.monthStarts).filter((month) => month.full)
  if (full.length < 2 * n) return []
  const months = full.slice(-2 * n)
  const flows = monthlyFlows(input.entries, input.categories, months, input.monthStarts, {
    kind: 'expense',
    breakdown: 'category',
    scope: null,
    unrecorded: false,
  })
  const usual = mean(flows.totals.slice(n)) ?? 0
  const out: { advice: Advice; added: number }[] = []
  for (const series of flows.series) {
    const previous = mean(series.values.slice(0, n))!
    const average = mean(series.values.slice(n))!
    const growth = ratio(average - previous, previous)
    if (growth === null || growth < ADVICE_RULES.growthMin) continue
    if (average < usual * ADVICE_RULES.growthMinShare) continue
    out.push({
      advice: make(`categoryGrowing:${series.key}`, { kind: 'categoryGrowing', categoryId: series.key, average, previous, growth }),
      added: average - previous,
    })
  }
  // Спершу ті, що додали найбільше грошей.
  return out.sort((a, b) => b.added - a.added).map((entry) => entry.advice)
}

/** Найближчий майбутній місяць, у якому платежів помітно більше, ніж у середньому. */
function heavyMonth(input: AdviceInput, current: MonthKey): Advice[] {
  const rows = planCalendar(input.index, input.ctx, monthsFrom(current, ADVICE_RULES.heavyMonthHorizon), input.today, input.goals)
  const average = mean(rows.map((row) => row.total)) ?? 0
  const row = rows.find((item) => item.month > current && item.heavy)
  if (!row || average <= 0) return []
  return [make(`heavyMonth:${row.month}`, { kind: 'heavyMonth', month: row.month, total: row.total, average, excess: (row.total - average) / average })]
}

/** Ліміти, що витрачаються швидше, ніж минає місяць. */
function limits(input: AdviceInput, current: MonthKey): Advice[] {
  const range = budgetMonthRange(current, input.monthStarts)
  const elapsed = monthProgress(input.today, range)
  const out: Advice[] = []
  for (const line of budgetLines(input.budgets, input.categories, input.entries, current, range)) {
    if (line.used === null || line.used - elapsed <= ADVICE_RULES.limitPaceGap) continue
    out.push(
      make(`limitAtRisk:${line.categoryId}`, {
        kind: 'limitAtRisk',
        categoryId: line.categoryId,
        limit: line.limit,
        spent: line.spent,
        over: Math.max(0, -line.left),
        used: line.used,
        elapsed,
      }),
    )
  }
  return out
}

/** Що каже прогноз на найближчі місяці й що вже сталося з резервним фондом. */
function money(input: AdviceInput): Advice[] {
  const out: Advice[] = []
  const rows = input.forecast.months.slice(0, ADVICE_RULES.forecastMonths + 1)
  const negative = rows.find((row) => row.endBalance < 0)
  const short = rows.find((row) => row.shortfall > 0)
  if (input.reserve.kind === 'breached') out.push(make('reserveBreached', { kind: 'reserveBreached', shortfall: input.reserve.shortfall }))
  if (input.reserve.kind === 'setAsideShort') out.push(make('setAsideShort', { kind: 'setAsideShort', shortfall: input.reserve.shortfall }))
  if (negative) out.push(make('balanceNegative', { kind: 'balanceNegative', month: negative.month, amount: negative.endBalance }))
  // Фонд уже зачеплено чи гроші закінчаться того ж місяця — про це кажуть інші поради.
  if (short && input.reserve.kind !== 'breached' && (!negative || short.month < negative.month)) {
    out.push(make('reserveThreat', { kind: 'reserveThreat', month: short.month, shortfall: short.shortfall }))
  }
  return out
}

function goals(input: AdviceInput): Advice[] {
  const out: Advice[] = []
  for (const state of input.goals) {
    if (state.closed) continue
    const { goal } = state
    if (state.late) {
      out.push(make(`goalLate:${goal.id}`, { kind: 'goalLate', goalId: goal.id, name: goal.name, toCollect: state.toCollect, progress: state.progress }))
      continue
    }
    // Цього місяця новий мінімум уже відкладено: нагадувати про минулий місяць нема чого.
    if (state.toSaveNow <= 0) continue
    const lag = goalLag(goal, input.goalIndex, input.monthStarts, input.today)
    if (!lag) continue
    out.push(
      make(`goalBehind:${goal.id}`, {
        kind: 'goalBehind',
        goalId: goal.id,
        name: goal.name,
        collected: Math.max(0, lag.collected),
        minimumWas: lag.minimum,
        minimum: state.minimum,
      }),
    )
  }
  return out
}

/** Незареєстровані витрати поточного місяця проти всіх його витрат. */
function unrecordedShare(input: AdviceInput, current: MonthKey): Advice[] {
  const range = budgetMonthRange(current, input.monthStarts)
  let hidden = 0
  let all = 0
  for (const t of input.entries) {
    if (t.deleted || t.kind !== 'expense' || t.date < range.from || t.date > range.to) continue
    all += t.baseAmount
    if (isUnrecorded(t)) hidden += t.baseAmount
  }
  const share = ratio(hidden, all)
  if (share === null || share <= ADVICE_RULES.unrecordedShare) return []
  return [make('unrecorded', { kind: 'unrecorded', amount: hidden, share })]
}

function overdue(input: AdviceInput): Advice[] {
  const late = input.attention.filter((item) => item.kind === 'overdue' && item.occurrence.item.kind === 'expense')
  if (!late.length) return []
  const amount = late.reduce((sum, item) => sum + (item.occurrence.baseAmount ?? 0), 0)
  return [make('overdue', { kind: 'overdue', count: late.length, amount })]
}

/** Кредит — плановий щомісячний платіж з останньою датою: скоро його сума звільниться. */
function credits(input: AdviceInput, current: MonthKey): Advice[] {
  const out: { advice: Advice; endDate: IsoDate }[] = []
  for (const item of input.index.items) {
    if (!item.active || item.kind !== 'expense' || item.rhythm !== 'fixed' || !item.endDate || item.endDate < input.today) continue
    if (diffMonths(current, budgetMonthOf(item.endDate, input.monthStarts)) > ADVICE_RULES.creditEndMonths) continue
    const left = remainingOf(item, input.index, input.ctx, input.today)
    const next = nextOpen(item, input.index, input.ctx, input.today)
    if (!left || left.count === 0 || !next) continue
    out.push({
      endDate: item.endDate,
      advice: make(`creditEnding:${item.id}`, {
        kind: 'creditEnding',
        planItemId: item.id,
        name: item.name,
        endDate: item.endDate,
        payments: left.count,
        remaining: left.amount,
        freed: Math.round((next.baseAmount ?? 0) * timesPerMonth(item)),
      }),
    })
  }
  // Спершу той, що закінчується раніше.
  return out.sort((a, b) => (a.endDate < b.endDate ? -1 : a.endDate > b.endDate ? 1 : 0)).map((entry) => entry.advice)
}

/** Усі підписки в перерахунку на рік: платежі типу «Підписки» на 12 місяців уперед. */
function subscriptions(input: AdviceInput): Advice[] {
  const byId = indexById(input.categories)
  const to = addDays(input.today, 364)
  let count = 0
  let perYear = 0
  for (const item of input.index.items) {
    if (!item.active || item.kind !== 'expense') continue
    if (byId.get(topLevelId(byId, item.categoryId))?.presetKey !== SUBSCRIPTIONS_PRESET) continue
    let sum = 0
    for (const occurrence of occurrencesOf(item, input.index, input.ctx, input.today, to, input.today)) {
      if (occurrence.status !== 'skipped') sum += occurrence.baseAmount ?? 0
    }
    if (sum > 0) {
      count++
      perYear += sum
    }
  }
  if (!count) return []
  const usual = usualExpenses(input)
  const perMonth = Math.round(perYear / 12)
  return [make('subscriptions', { kind: 'subscriptions', count, perYear, perMonth, share: usual === null ? null : ratio(perMonth, usual) })]
}

/** Середні витрати місяця за останні три повні місяці; `null`, якщо повних місяців ще немає. */
function usualExpenses(input: AdviceInput): number | null {
  const full = analysisMonths(input.start, input.today, input.monthStarts).filter((month) => month.full)
  if (!full.length) return null
  const months = full.slice(-ADVICE_RULES.growthMonths)
  const flows = monthlyFlows(input.entries, input.categories, months, input.monthStarts, {
    kind: 'expense',
    breakdown: 'total',
    scope: null,
    unrecorded: true,
  })
  return mean(flows.totals)
}

/** Усі поради на сьогодні: спершу критичні, далі ті, що просять уваги, далі довідкові. */
export function buildAdvice(input: AdviceInput): Advice[] {
  const current = budgetMonthOf(input.today, input.monthStarts)
  const list = [
    ...money(input),
    ...overdue(input),
    ...goals(input),
    ...limits(input, current),
    ...heavyMonth(input, current),
    ...growing(input),
    ...unrecordedShare(input, current),
    ...(input.backup && input.backup.days > ADVICE_RULES.backupDays
      ? [make('backup', { kind: 'backup', days: input.backup.days, never: input.backup.never })]
      : []),
    ...credits(input, current),
    ...subscriptions(input),
  ]
  const levelAt = (advice: Advice) => ADVICE_LEVELS.indexOf(advice.level)
  const kindAt = (advice: Advice) => ADVICE_KINDS.indexOf(advice.kind)
  // Сортування стале: у межах одного виду лишається порядок, у якому поради знайдено.
  return list
    .map((advice, i) => ({ advice, i }))
    .sort((a, b) => levelAt(a.advice) - levelAt(b.advice) || kindAt(a.advice) - kindAt(b.advice) || a.i - b.i)
    .map((entry) => entry.advice)
}

/* ---------- Сховані поради ---------- */

/** Сховані поради: ключ поради → бюджетний місяць, до кінця якого її сховано. Лише на цьому телефоні. */
export type HiddenAdvice = Record<string, MonthKey>

/** Читає збережене й відкидає все, що сховали в минулих місяцях: тепер ці поради знову видно. */
export function normalizeHidden(value: unknown, current: MonthKey): HiddenAdvice {
  const out: HiddenAdvice = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out
  for (const [id, month] of Object.entries(value)) {
    if (isMonthKey(month) && month === current) out[id] = month
  }
  return out
}

export function hideAdvice(hidden: HiddenAdvice, id: string, current: MonthKey): HiddenAdvice {
  return { ...normalizeHidden(hidden, current), [id]: current }
}

export function showAdvice(hidden: HiddenAdvice, id: string, current: MonthKey): HiddenAdvice {
  const out = normalizeHidden(hidden, current)
  delete out[id]
  return out
}

export interface AdviceLists {
  /** Поради, які видно. */
  visible: Advice[]
  /** Сховані до кінця місяця. */
  hidden: Advice[]
  /** До трьох порад для Огляду: без тих, про що він каже власними блоками; нагадування про копію є серед них завжди. */
  overview: Advice[]
}

export function splitAdvice(list: readonly Advice[], hidden: HiddenAdvice, current: MonthKey): AdviceLists {
  const isHidden = (advice: Advice) => hidden[advice.id] === current
  const visible = list.filter((advice) => !isHidden(advice))
  const candidates = visible.filter((advice) => !SHOWN_ON_OVERVIEW.includes(advice.kind))
  let overview = candidates.slice(0, ADVICE_RULES.overviewLimit)
  // Файл експорту — єдина резервна копія: нагадування про нього інші поради з Огляду не витісняють.
  const backup = candidates.find((advice) => advice.kind === 'backup')
  if (backup && !overview.includes(backup)) overview = [...overview.slice(0, ADVICE_RULES.overviewLimit - 1), backup]
  return { visible, hidden: list.filter(isHidden), overview }
}
