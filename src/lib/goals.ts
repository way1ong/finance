import { diffDays, type IsoDate } from './date'
import type { Goal, GoalEntry, Transaction } from './model'
import { addMonths, budgetMonthOf, budgetMonthRange, diffMonths, type MonthKey, type MonthStartRule } from './month'

/**
 * Збори (розділ «Збори» у SPEC.md): мета із сумою й датою, на яку відкладають частинами.
 * Відкладені гроші лишаються в залишку й лише перестають бути вільними. Внесок — не витрата:
 * витратою стає сама покупка, тобто звичайний запис, позначений збором (`goalId`).
 */

/** Готовий набір емодзі для збору; свій можна ввести з клавіатури. */
export const GOAL_EMOJI = ['🎯', '✈️', '🏖️', '🚗', '🚲', '💻', '📱', '🏠', '🛋️', '🎁', '🎓', '💍', '🎸', '⛺', '🦷', '🎄'] as const
export const DEFAULT_GOAL_EMOJI = GOAL_EMOJI[0]

export interface GoalIndex {
  /** Збори без видалених. */
  goals: Goal[]
  goalById: Map<string, Goal>
  /** Чинні внески й повернення кожного збору. */
  entries: Map<string, GoalEntry[]>
  /** Чинні витрати, зроблені зі збору. */
  expenses: Map<string, Transaction[]>
}

const push = <T>(map: Map<string, T[]>, key: string, value: T) => {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

/** Збирає збори, внески й витрати зі зборів в один довідник. Видалені записи пропускаються. */
export function buildGoalIndex(
  goals: readonly Goal[],
  entries: readonly GoalEntry[],
  transactions: readonly Transaction[],
): GoalIndex {
  const alive = goals.filter((goal) => !goal.deleted)
  const index: GoalIndex = { goals: alive, goalById: new Map(alive.map((goal) => [goal.id, goal])), entries: new Map(), expenses: new Map() }
  for (const entry of entries) {
    if (!entry.deleted && index.goalById.has(entry.goalId)) push(index.entries, entry.goalId, entry)
  }
  for (const t of transactions) {
    if (!t.deleted && t.goalId && t.kind === 'expense' && index.goalById.has(t.goalId)) push(index.expenses, t.goalId, t)
  }
  return index
}

/** Рух у зборі: внесок, повернення або витрата зі збору. */
export interface GoalMove {
  date: IsoDate
  /** На скільки рух змінює відкладене: внесок додає, повернення й витрата зменшують. */
  delta: number
  createdAt: string
  entry: GoalEntry | null
  expense: Transaction | null
}

/**
 * Рухи збору за порядком дат. У межах дня спершу внески, потім те, що зменшує відкладене:
 * відкласти й того ж дня витратити — звичайна річ, а навпаки гроші не ходять.
 */
export function goalMoves(goalId: string, index: GoalIndex): GoalMove[] {
  const moves: GoalMove[] = []
  for (const entry of index.entries.get(goalId) ?? []) {
    moves.push({ date: entry.date, delta: entry.amount, createdAt: entry.createdAt, entry, expense: null })
  }
  for (const expense of index.expenses.get(goalId) ?? []) {
    moves.push({ date: expense.date, delta: -expense.baseAmount, createdAt: expense.createdAt, entry: null, expense })
  }
  return moves.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1
    const up = Number(b.delta > 0) - Number(a.delta > 0)
    if (up !== 0) return up
    return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0
  })
}

interface Totals {
  /** Відкладено у зборі: не опускається нижче нуля. */
  saved: number
  /** Уже витрачено зі збору. */
  spent: number
}

/** Підсумки рухів із датою, ранішою за `before`; без `before` — усіх. */
function totalsOf(moves: readonly GoalMove[], before?: IsoDate): Totals {
  let saved = 0
  let spent = 0
  for (const move of moves) {
    if (before !== undefined && move.date >= before) break
    saved = Math.max(0, saved + move.delta)
    if (move.expense) spent += move.expense.baseAmount
  }
  return { saved, spent }
}

const toSpendOf = (goal: Goal, totals: Totals) => Math.max(0, goal.targetAmount - totals.spent)
const toCollectOf = (goal: Goal, totals: Totals) => Math.max(0, toSpendOf(goal, totals) - totals.saved)

/** Відкладування одного місяця. */
export interface GoalStep {
  month: MonthKey
  amount: number
}

export interface GoalState {
  goal: Goal
  /** Збір закрито: відкладеного в ньому немає, і в плані він не стоїть. */
  closed: boolean
  /** Відкладено у зборі. */
  saved: number
  /** Уже витрачено зі збору. */
  spent: number
  /** Лишилось витратити: сума збору без уже витраченого. */
  toSpend: number
  /** Лишилось зібрати: лишилось витратити без уже відкладеного. */
  toCollect: number
  /** Яка частка суми вже зібрана чи витрачена: від 0 до 1. */
  progress: number
  /** Бюджетний місяць дати збору. */
  targetMonth: MonthKey
  /** Бюджетні місяці від поточного до місяця дати збору включно; 0 — дата минула. */
  monthsLeft: number
  /** Дата збору минула, а витрачено ще не все. */
  pastDate: boolean
  /** Дата збору минула, а зібрано не все: уся решта стає сумою «ще відкласти». */
  late: boolean
  /** Мінімум місяця: лишилось зібрати на початок бюджетного місяця ÷ місяців лишилось, округлено вгору. */
  minimum: number
  /** Зібрано від початку місяця: на скільки зменшилось «лишилось зібрати». Від'ємне, якщо з початку місяця забрано. */
  collectedThisMonth: number
  /** Ще відкласти цього місяця. */
  toSaveNow: number
  /**
   * Мінімальні відкладування по місяцях: перший рядок — поточний місяць із тим, що ще треба відкласти,
   * далі кожен місяць до дати збору. Наступні місяці пораховано так, ніби цього місяця відкладено
   * рівно стільки, скільки ще треба; останній місяць забирає залишок від округлення.
   */
  schedule: GoalStep[]
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

/** Стан збору на сьогодні. */
export function goalState(goal: Goal, index: GoalIndex, monthStarts: readonly MonthStartRule[], today: IsoDate): GoalState {
  const moves = goalMoves(goal.id, index)
  const now = totalsOf(moves)
  const current = budgetMonthOf(today, monthStarts)
  const targetMonth = budgetMonthOf(goal.targetDate, monthStarts)
  const progressOf = (collect: number) => clamp(1 - collect / goal.targetAmount, 0, 1)

  if (goal.closedDate !== null) {
    return {
      goal,
      closed: true,
      saved: 0,
      spent: now.spent,
      toSpend: 0,
      toCollect: 0,
      progress: clamp(now.spent / goal.targetAmount, 0, 1),
      targetMonth,
      monthsLeft: 0,
      pastDate: false,
      late: false,
      minimum: 0,
      collectedThisMonth: 0,
      toSaveNow: 0,
      schedule: [],
    }
  }

  const toSpend = toSpendOf(goal, now)
  const toCollect = toCollectOf(goal, now)
  const passed = goal.targetDate < today
  const monthsLeft = passed ? 0 : diffMonths(current, targetMonth) + 1
  const atStart = toCollectOf(goal, totalsOf(moves, budgetMonthRange(current, monthStarts).from))
  const collectedThisMonth = atStart - toCollect
  // Дата минула: ділити нема на що, відкласти треба всю решту.
  const minimum = monthsLeft > 0 ? Math.ceil(atStart / monthsLeft) : toCollect
  const toSaveNow = monthsLeft > 0 ? clamp(minimum - collectedThisMonth, 0, toCollect) : toCollect

  const schedule: GoalStep[] = []
  if (toCollect > 0) {
    let rest = toCollect - toSaveNow
    schedule.push({ month: current, amount: toSaveNow })
    for (let k = 1; k < monthsLeft; k++) {
      const amount = Math.min(rest, Math.ceil(rest / (monthsLeft - k)))
      schedule.push({ month: addMonths(current, k), amount })
      rest -= amount
    }
  }

  return {
    goal,
    closed: false,
    saved: now.saved,
    spent: now.spent,
    toSpend,
    toCollect,
    progress: progressOf(toCollect),
    targetMonth,
    monthsLeft,
    pastDate: passed && toSpend > 0,
    late: passed && toCollect > 0,
    minimum,
    collectedThisMonth,
    toSaveNow,
    schedule,
  }
}

/** Стани всіх зборів: спершу чинні за датою (найближча зверху), потім закриті, найновіші зверху. */
export function goalStates(index: GoalIndex, monthStarts: readonly MonthStartRule[], today: IsoDate): GoalState[] {
  return index.goals
    .map((goal) => goalState(goal, index, monthStarts, today))
    .sort((a, b) => {
      if (a.closed !== b.closed) return a.closed ? 1 : -1
      if (a.closed) return a.goal.closedDate! > b.goal.closedDate! ? -1 : a.goal.closedDate! < b.goal.closedDate! ? 1 : byName(a, b)
      return a.goal.targetDate !== b.goal.targetDate ? (a.goal.targetDate < b.goal.targetDate ? -1 : 1) : byName(a, b)
    })
}

const byName = (a: GoalState, b: GoalState) => a.goal.name.localeCompare(b.goal.name) || (a.goal.id < b.goal.id ? -1 : 1)

/** Відкладено у зборах: сума по всіх чинних зборах. Стільки віднімається від вільного залишку. */
export function goalsSaved(states: readonly GoalState[]): number {
  return states.reduce((sum, state) => sum + state.saved, 0)
}

/* ---------- Попередження ---------- */

/** Скільки останніх днів бюджетного місяця збір із невідкладеним мінімумом виділяється як близький платіж. */
export const GOAL_REMIND_DAYS = 3

/** `late` — дата минула, а зібрано не все; `soon` — місяць закінчується, а мінімум іще не відкладено. */
export type GoalAttention = 'late' | 'soon'

export function goalAttention(state: GoalState, monthStarts: readonly MonthStartRule[], today: IsoDate): GoalAttention | null {
  if (state.closed) return null
  if (state.late) return 'late'
  if (state.toSaveNow <= 0) return null
  const monthEnd = budgetMonthRange(budgetMonthOf(today, monthStarts), monthStarts).to
  return diffDays(today, monthEnd) < GOAL_REMIND_DAYS ? 'soon' : null
}

/** Збори, у які цього місяця ще треба відкласти: для блоку на Огляді. */
export function goalsToSave(states: readonly GoalState[]): GoalState[] {
  return states.filter((state) => !state.closed && state.toSaveNow > 0)
}

/** Наскільки збір відстав за минулий бюджетний місяць. */
export interface GoalLag {
  /** Зібрано за минулий місяць: на скільки зменшилось «лишилось зібрати»; від'ємне, якщо зі збору забрали. */
  collected: number
  /** Мінімум, який треба було відкласти того місяця. */
  minimum: number
}

/**
 * Чи за минулий бюджетний місяць у збір відкладено менше за мінімум того місяця.
 * Збір, створений уже в минулому місяці чи пізніше, не відстає: цілого місяця на внесок він іще не мав.
 * `null` — збір не відстав, закритий або його дата вже минула (про це каже `late`).
 */
export function goalLag(goal: Goal, index: GoalIndex, monthStarts: readonly MonthStartRule[], today: IsoDate): GoalLag | null {
  if (goal.closedDate !== null || goal.targetDate < today) return null
  const current = budgetMonthOf(today, monthStarts)
  const previous = addMonths(current, -1)
  const from = budgetMonthRange(previous, monthStarts).from
  // День створення береться за UTC: на межі місяця він може відрізнятися від дня на телефоні на одну добу.
  if (goal.createdAt.slice(0, 10) >= from) return null
  const moves = goalMoves(goal.id, index)
  const before = toCollectOf(goal, totalsOf(moves, from))
  if (before <= 0) return null
  const after = toCollectOf(goal, totalsOf(moves, budgetMonthRange(current, monthStarts).from))
  const monthsLeft = diffMonths(previous, budgetMonthOf(goal.targetDate, monthStarts)) + 1
  const minimum = Math.ceil(before / monthsLeft)
  const collected = before - after
  return collected < minimum ? { collected, minimum } : null
}

/* ---------- План, календар і прогноз ---------- */

/**
 * Відкладування у збір, що припадає на місяць: для поточного місяця — уже зібране від його початку
 * разом із тим, що ще треба відкласти; для наступних — мінімум із графіка.
 */
export function goalSavingIn(state: GoalState, current: MonthKey, month: MonthKey): number {
  if (state.closed) return 0
  if (month === current) return Math.max(0, state.collectedThisMonth) + state.toSaveNow
  return state.schedule.find((step) => step.month === month)?.amount ?? 0
}

/**
 * Місяць, на який у плані й прогнозі стоїть майбутня витрата збору (сума — `toSpend`).
 * Якщо дата збору минула, витрата чекає в поточному місяці, як прострочений платіж.
 */
export function goalPurchaseMonth(state: GoalState, current: MonthKey): MonthKey | null {
  if (state.closed || state.toSpend <= 0) return null
  return state.targetMonth < current ? current : state.targetMonth
}

/**
 * Скільки буде відкладено у зборі на кінець місяця, якщо щомісяця відкладати мінімум,
 * а покупку зробити в місяці дати збору: покупка забирає відкладене.
 */
export function goalSavedAtEnd(state: GoalState, current: MonthKey, month: MonthKey): number {
  if (state.closed || month < current) return 0
  let saved = state.saved
  for (const step of state.schedule) if (step.month <= month) saved += step.amount
  const purchase = goalPurchaseMonth(state, current)
  return purchase !== null && purchase <= month ? Math.max(0, saved - state.toSpend) : saved
}

export interface GoalsMonth {
  /** Відкладування в усі збори цього місяця. */
  saving: number
  /** Майбутні витрати зборів, що стоять на цей місяць. */
  purchases: number
  /** Відкладено в усіх зборах на кінець місяця. */
  savedAtEnd: number
}

/** Рядки збору в плані одного місяця: «Відкласти у збір» і майбутня витрата. */
export interface GoalMonthLine {
  state: GoalState
  /** Місяць має рядок «Відкласти у збір». */
  saving: boolean
  /** Скільки відкласти: для поточного місяця — те, що ще лишилось, для наступних — мінімум із графіка. */
  toSave: number
  /** Лише для поточного місяця: уже зібрано від його початку. */
  collected: number | null
  /** Майбутня витрата збору, якщо вона стоїть на цей місяць; інакше 0. */
  purchase: number
}

/** Що збори додають у план місяця. Минулі місяці порожні: там є лише історія самого збору. */
export function goalMonthLines(states: readonly GoalState[], current: MonthKey, month: MonthKey): GoalMonthLine[] {
  if (month < current) return []
  const lines: GoalMonthLine[] = []
  for (const state of states) {
    if (state.closed) continue
    const isCurrent = month === current
    const step = state.schedule.find((item) => item.month === month)
    // У поточному місяці рядок лишається й після того, як мінімум відкладено: видно, що справу зроблено.
    const saving = isCurrent ? state.toCollect > 0 || state.collectedThisMonth > 0 : step !== undefined
    const purchase = goalPurchaseMonth(state, current) === month ? state.toSpend : 0
    if (!saving && purchase === 0) continue
    lines.push({
      state,
      saving,
      toSave: isCurrent ? state.toSaveNow : (step?.amount ?? 0),
      collected: isCurrent ? Math.max(0, state.collectedThisMonth) : null,
      purchase,
    })
  }
  return lines
}

/** Збори в одному місяці плану: скільки відкласти, скільки витратити й скільки лишиться відкладеним. */
export function goalsMonth(states: readonly GoalState[], current: MonthKey, month: MonthKey): GoalsMonth {
  const out: GoalsMonth = { saving: 0, purchases: 0, savedAtEnd: 0 }
  for (const state of states) {
    out.saving += goalSavingIn(state, current, month)
    if (goalPurchaseMonth(state, current) === month) out.purchases += state.toSpend
    out.savedAtEnd += goalSavedAtEnd(state, current, month)
  }
  return out
}
