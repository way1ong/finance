import { normalizeAmounts, setAmountFrom } from './amounts'
import { addDays, type IsoDate } from './date'
import { forecast, type Forecast, type ForecastInput, type ForecastMonth } from './forecast'
import type { PlanItem, Scenario, ScenarioItem, SyncFields } from './model'
import { budgetMonthOf, budgetMonthStart, FIRST_MONTH, type MonthKey, type MonthStartRule } from './month'
import { ratio } from './percent'
import type { PlanIndex } from './plan'
import { canSetAside, defaultRemindDays, firstDate, rhythmOf, scheduleDates, shiftWeekend } from './schedule'

/**
 * Умовне планування «Що якби» (розділ SPEC.md). Сценарій — це набір змін до плану.
 * `scenarioPlan` перекладає пункти сценарію на планові платежі; той самий результат
 * накладається на прогноз (`runScenario`) і записується в базу кнопкою «Перенести в план».
 * Тому прогноз після перенесення дорівнює прогнозу сценарію, а до перенесення справжні дані ніхто не чіпає.
 */

/** Поля планового платежу без службових полів синхронізації. */
export type PlanFields = Omit<PlanItem, keyof SyncFields>
/** Що сценарій може змінити в наявному платежі. */
export type PlanPatch = Partial<Pick<PlanItem, 'amounts' | 'endDate' | 'active'>>

export interface ScenarioEnv {
  today: IsoDate
  monthStarts: readonly MonthStartRule[]
  baseCurrency: string
}

/** Чому пункт сценарію нічого не дає. */
export type SkipReason =
  /** Планового платежу, якого стосується пункт, уже немає. */
  | 'missing'
  /** Дата разового пункту минула, або всі дати повторюваного вже позаду. */
  | 'past'
  /** Пункт нічого не змінює: платіж і так закінчується раніше, призупинений або вже має цю суму. */
  | 'idle'

export interface ScenarioPlan {
  /** Нові планові платежі. `id` — це `id` пункту сценарію, тож повторне перенесення не створює другого платежу. */
  created: { id: string; fields: PlanFields }[]
  /** Наявні платежі з правками сценарію: лише поля, що змінюються. */
  updated: { id: string; patch: PlanPatch }[]
  /** Пункти, які нічого не дають, і чому. */
  skipped: { itemId: string; reason: SkipReason }[]
}

/** Найдальший зсув дати з вихідного, у днях. */
const SHIFT_REACH = 2

/**
 * Місяць, з якого зміна діє насправді: не раніше за поточний бюджетний місяць.
 * Сценарій, складений давно, минулих місяців не переписує (принцип 6).
 */
export function effectiveMonth(fromMonth: MonthKey, env: Pick<ScenarioEnv, 'today' | 'monthStarts'>): MonthKey {
  const current = budgetMonthOf(env.today, env.monthStarts)
  return fromMonth > current ? fromMonth : current
}

type AddItem = Extract<ScenarioItem, { type: 'add' }>

/**
 * Плановий платіж із пункту «додати»: ті самі правила, що й у формі платежу.
 * `null` — пункт уже позаду: разовий із минулою датою або повторюваний без жодної дати від сьогодні.
 */
export function addedFields(item: AddItem, env: ScenarioEnv): PlanFields | null {
  const repeats = item.schedule.unit !== 'once'
  if (!repeats && item.schedule.anchorDate < env.today) return null
  const schedule = repeats ? item.schedule : { ...item.schedule, every: 1 }
  const rhythm = rhythmOf(schedule)
  const fields: PlanFields = {
    name: item.name,
    kind: item.kind,
    categoryId: item.categoryId,
    rhythm,
    memberId: item.memberId,
    currency: env.baseCurrency,
    amounts: [{ fromMonth: FIRST_MONTH, amount: item.amount }],
    schedule,
    // Розклад, що почався раніше, у плані діє від сьогодні: минулі дати не стають простроченими.
    startDate: repeats && schedule.anchorDate < env.today ? env.today : null,
    endDate: repeats ? item.endDate : null,
    setAside: canSetAside(item.kind, schedule),
    remindDays: defaultRemindDays(item.kind, rhythm),
    active: true,
    // Кредит зі сценарію стає звичайним плановим платежем: борг і ставку додають уже в плані.
    loan: null,
  }
  return firstDate(fields) === null ? null : fields
}

/**
 * Вимкнення платежу з бюджетного місяця: остання дата за розкладом стає такою, щоб у цьому місяці
 * й далі не очікувалося жодного разу. Раз біля межі місяця з перенесенням із вихідних може
 * очікуватися по інший бік межі, тому рахується дата, на яку він очікується, а не дата за розкладом.
 */
function stopPatch(item: PlanItem, month: MonthKey, monthStarts: readonly MonthStartRule[]): PlanPatch | null {
  if (!item.active) return null
  const boundary = budgetMonthStart(month, monthStarts)
  const expected = (dueDate: IsoDate) => shiftWeekend(dueDate, item.schedule.weekendShift)
  if (item.schedule.unit === 'once') {
    // У разового платежу останньої дати немає: його лишається призупинити.
    return expected(item.schedule.anchorDate) >= boundary ? { active: false } : null
  }
  let endDate = addDays(boundary, -1)
  for (const dueDate of scheduleDates(item.schedule, addDays(boundary, -SHIFT_REACH), addDays(boundary, SHIFT_REACH))) {
    if (expected(dueDate) < boundary) {
      if (dueDate > endDate) endDate = dueDate
    } else if (dueDate <= endDate) {
      endDate = addDays(dueDate, -1)
    }
  }
  return item.endDate !== null && item.endDate <= endDate ? null : { endDate }
}

/** Нова сума з бюджетного місяця; `null`, якщо платіж і так має цю суму з цього місяця. */
function amountPatch(item: PlanItem, month: MonthKey, amount: number): PlanPatch | null {
  const amounts = setAmountFrom(item.amounts, month, amount)
  return JSON.stringify(amounts) === JSON.stringify(normalizeAmounts(item.amounts)) ? null : { amounts }
}

/**
 * Що сценарій означає для плану: які платежі з'являються і які наявні змінюються.
 * Пункти застосовуються за порядком: зміна суми й вимкнення того самого платежу складаються.
 */
export function scenarioPlan(items: readonly ScenarioItem[], planItems: ReadonlyMap<string, PlanItem>, env: ScenarioEnv): ScenarioPlan {
  const plan: ScenarioPlan = { created: [], updated: [], skipped: [] }
  const changed = new Map<string, { item: PlanItem; patch: PlanPatch }>()
  for (const item of items) {
    if (item.type === 'add') {
      const fields = addedFields(item, env)
      if (fields) plan.created.push({ id: item.id, fields })
      else plan.skipped.push({ itemId: item.id, reason: 'past' })
      continue
    }
    const target = changed.get(item.planItemId)?.item ?? planItems.get(item.planItemId)
    if (!target || target.deleted) {
      plan.skipped.push({ itemId: item.id, reason: 'missing' })
      continue
    }
    const month = effectiveMonth(item.fromMonth, env)
    const patch = item.type === 'stop' ? stopPatch(target, month, env.monthStarts) : amountPatch(target, month, item.amount)
    if (!patch) {
      plan.skipped.push({ itemId: item.id, reason: 'idle' })
      continue
    }
    changed.set(target.id, { item: { ...target, ...patch }, patch: { ...changed.get(target.id)?.patch, ...patch } })
  }
  for (const [id, { patch }] of changed) plan.updated.push({ id, patch })
  return plan
}

/**
 * Типи й персонажі, на які посилаються пункти «додати» чинних сценаріїв. Сценарій тримає їх так само,
 * як плановий платіж: тип із таким пунктом не видаляється, а йде в архів.
 */
export function scenarioHolds(scenarios: readonly Scenario[]): { deleted: boolean; categoryId: string; memberId: string | null }[] {
  return scenarios.flatMap((scenario) =>
    scenario.items.flatMap((item) =>
      item.type === 'add' ? [{ deleted: scenario.deleted, categoryId: item.categoryId, memberId: item.memberId }] : [],
    ),
  )
}

/** Чи сценарій хоч щось змінює в плані. */
export const changesPlan = (plan: ScenarioPlan) => plan.created.length + plan.updated.length > 0

const VIRTUAL: Omit<SyncFields, 'id'> = {
  rev: '',
  baseRev: null,
  createdAt: '',
  updatedAt: '',
  createdBy: null,
  updatedBy: null,
  deleted: false,
}

/**
 * План зі сценарієм поверх: нові платежі додано, змінені підмінено. Винятки й оплати ті самі.
 * Справжній довідник не змінюється.
 */
export function overlayIndex(index: PlanIndex, plan: ScenarioPlan): PlanIndex {
  const itemById = new Map(index.itemById)
  for (const { id, patch } of plan.updated) {
    const item = itemById.get(id)
    if (item) itemById.set(id, { ...item, ...patch })
  }
  for (const { id, fields } of plan.created) itemById.set(id, { ...(itemById.get(id) ?? { ...VIRTUAL, id }), ...fields })
  return { ...index, items: [...itemById.values()], itemById }
}

/* ---------- Результат ---------- */

/** Те саме число без сценарію і з ним. */
export interface Compared {
  base: number
  scenario: number
  /** Зі сценарієм − без сценарію. */
  diff: number
  /**
   * Різниця як частка числа без сценарію; для від'ємного числа ділиться на його модуль, щоб знак
   * відсотка збігався зі знаком різниці. `null` за нульового знаменника: показується «—».
   */
  share: number | null
}

export function compared(base: number, scenario: number): Compared {
  const diff = scenario - base
  return { base, scenario, diff, share: ratio(diff, Math.abs(base)) }
}

/** Чистий потік місяця прогнозу: надходження мінус планові й змінні витрати. */
export const netFlow = (row: ForecastMonth) => row.income - row.planned - row.variable

export interface ScenarioMonth {
  month: MonthKey
  from: IsoDate
  to: IsoDate
  isCurrent: boolean
  /** Чистий потік місяця; для поточного — те, що ще очікується до його кінця. */
  net: Compared
  /** Залишок на кінець місяця. */
  endBalance: Compared
  /** Резервний фонд, чинний для місяця. */
  reserve: number
}

export interface ScenarioResult {
  plan: ScenarioPlan
  /** Прогноз без сценарію і з ним на той самий горизонт. */
  base: Forecast
  scenario: Forecast
  months: ScenarioMonth[]
  /** Чистий потік за весь горизонт і залишок на кінець останнього місяця. */
  total: { net: Compared; endBalance: Compared }
}

const sum = (rows: readonly ForecastMonth[], pick: (row: ForecastMonth) => number) => rows.reduce((total, row) => total + pick(row), 0)

/**
 * Прогноз зі сценарієм поруч із прогнозом без нього. `input` — те саме, з чого рахується
 * звичайний прогноз; він лише читається.
 */
export function runScenario(input: ForecastInput, scenario: Pick<Scenario, 'horizonMonths' | 'items'>): ScenarioResult {
  const months = scenario.horizonMonths
  const env: ScenarioEnv = { today: input.today, monthStarts: input.monthStarts, baseCurrency: input.ctx.baseCurrency }
  const plan = scenarioPlan(scenario.items, input.index.itemById, env)
  const base = forecast({ ...input, months })
  const withScenario = forecast({ ...input, months, index: overlayIndex(input.index, plan) })
  const rows = base.months.map((row, i): ScenarioMonth => {
    const other = withScenario.months[i]!
    return {
      month: row.month,
      from: row.from,
      to: row.to,
      isCurrent: row.isCurrent,
      net: compared(netFlow(row), netFlow(other)),
      endBalance: compared(row.endBalance, other.endBalance),
      reserve: row.reserve,
    }
  })
  const last = rows[rows.length - 1]
  return {
    plan,
    base,
    scenario: withScenario,
    months: rows,
    total: {
      net: compared(sum(base.months, netFlow), sum(withScenario.months, netFlow)),
      endBalance: last ? last.endBalance : compared(base.balance, withScenario.balance),
    },
  }
}

/* ---------- Попередження ---------- */

/**
 * Що сценарій змінює в попередженнях прогнозу: `new` — попередження з'являється лише зі сценарієм,
 * `both` — воно є і без сценарію (місяць і сума можуть бути іншими), `gone` — зі сценарієм його немає.
 * Сума для `short` — на скільки залишок менший за резервний фонд, для `negative` — сам від'ємний залишок.
 */
export type ScenarioWarning =
  | { kind: 'short' | 'negative'; state: 'new'; month: MonthKey; amount: number }
  | { kind: 'short' | 'negative'; state: 'both'; month: MonthKey; amount: number; baseMonth: MonthKey; baseAmount: number }
  | { kind: 'short' | 'negative'; state: 'gone'; baseMonth: MonthKey; baseAmount: number }

/**
 * Попередження сценарію в порядку показу: спершу те, що станеться зі сценарієм, потім те, чого він дає уникнути.
 * Як і у звичайному прогнозі, «фонд зачеплено» показується, лише якщо це стається раніше, ніж гроші закінчаться.
 */
export function scenarioWarnings(base: Forecast, scenario: Forecast): ScenarioWarning[] {
  const short = (result: Forecast) => result.firstShortfall && { month: result.firstShortfall.month, amount: result.firstShortfall.shortfall }
  const negative = (result: Forecast) => result.firstNegative && { month: result.firstNegative.month, amount: result.firstNegative.endBalance }
  /** Те, що показав би звичайний прогноз: фонд окремо, лише якщо його зачеплено раніше, ніж гроші закінчаться. */
  const shown = (result: Forecast) => {
    const fund = short(result)
    const money = negative(result)
    return { short: fund && (!money || fund.month < money.month) ? fund : null, negative: money }
  }
  const facts = { short: short(base), negative: negative(base) }
  const before = shown(base)
  const after = shown(scenario)
  const out: ScenarioWarning[] = []
  for (const kind of ['short', 'negative'] as const) {
    const now = after[kind]
    if (!now) continue
    // Порівнюється з тим, що є без сценарію насправді, навіть якщо прогноз показав би це іншою карткою.
    const was = facts[kind]
    out.push(was ? { kind, state: 'both', ...now, baseMonth: was.month, baseAmount: was.amount } : { kind, state: 'new', ...now })
  }
  for (const kind of ['short', 'negative'] as const) {
    const was = before[kind]
    const still = kind === 'short' ? scenario.firstShortfall : scenario.firstNegative
    if (was && !still) out.push({ kind, state: 'gone', baseMonth: was.month, baseAmount: was.amount })
  }
  return out
}

/* ---------- Порівняння сценаріїв ---------- */

/** Одна лінія порівняння: прогноз без сценарію або з одним зі сценаріїв. */
export interface ScenarioLine {
  /** Залишок на кінець кожного місяця. */
  balances: number[]
  /** Залишок на кінець останнього місяця. */
  endBalance: number
  /** Найменший залишок на кінець місяця й перший місяць, де він такий. */
  lowest: { month: MonthKey; amount: number } | null
  /** Перший місяць, де залишок менший за резервний фонд, і на скільки. */
  firstShortfall: { month: MonthKey; amount: number } | null
  /** Перший місяць із від'ємним залишком. */
  firstNegative: { month: MonthKey; amount: number } | null
}

export interface ComparedScenario extends ScenarioLine {
  id: string
  name: string
  /** Залишок на кінець останнього місяця проти прогнозу без сценарію. */
  toBase: Compared
}

export interface ScenarioComparison {
  months: { month: MonthKey; from: IsoDate; to: IsoDate; isCurrent: boolean; reserve: number }[]
  base: ScenarioLine
  scenarios: ComparedScenario[]
}

function lineOf(result: Forecast): ScenarioLine {
  let lowest: ScenarioLine['lowest'] = null
  for (const row of result.months) {
    if (!lowest || row.endBalance < lowest.amount) lowest = { month: row.month, amount: row.endBalance }
  }
  const last = result.months[result.months.length - 1]
  return {
    balances: result.months.map((row) => row.endBalance),
    endBalance: last ? last.endBalance : result.balance,
    lowest,
    firstShortfall: result.firstShortfall && { month: result.firstShortfall.month, amount: result.firstShortfall.shortfall },
    firstNegative: result.firstNegative && { month: result.firstNegative.month, amount: result.firstNegative.endBalance },
  }
}

/** Кілька сценаріїв на одному горизонті поруч із прогнозом без сценарію. */
export function compareScenarios(
  input: ForecastInput,
  scenarios: readonly Pick<Scenario, 'id' | 'name' | 'items'>[],
  months: number,
): ScenarioComparison {
  const env: ScenarioEnv = { today: input.today, monthStarts: input.monthStarts, baseCurrency: input.ctx.baseCurrency }
  const baseForecast = forecast({ ...input, months })
  const base = lineOf(baseForecast)
  return {
    months: baseForecast.months.map(({ month, from, to, isCurrent, reserve }) => ({ month, from, to, isCurrent, reserve })),
    base,
    scenarios: scenarios.map((scenario) => {
      const plan = scenarioPlan(scenario.items, input.index.itemById, env)
      const line = lineOf(forecast({ ...input, months, index: overlayIndex(input.index, plan) }))
      return { id: scenario.id, name: scenario.name, ...line, toBase: compared(base.endBalance, line.endBalance) }
    }),
  }
}
