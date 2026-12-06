import { ADVICE_RULES } from './adviceRules'
import { amountFor } from './amounts'
import { addDays, diffDays, type IsoDate } from './date'
import { goalsMonth, type GoalState } from './goals'
import type { Occurrence, PlanItem, Rate, Rhythm, Transaction } from './model'
import { budgetMonthOf, budgetMonthRange, type MonthKey, type MonthStartRule } from './month'
import { toBaseAmount } from './rates'
import { firstDate, isScheduled, itemDates, shiftWeekend } from './schedule'

/**
 * Планові платежі й надходження: рази (дата за розкладом + що з нею сталося), статуси й попередження.
 * Раз платежу ніде не зберігається: він виводиться з розкладу, винятків (`occurrences`)
 * і записів, позначених цим платежем і датою (`planItemId` + `dueDate`).
 */

/** Ключ разу: платіж і дата за розкладом. */
export const occurrenceKey = (planItemId: string, dueDate: IsoDate) => `${planItemId}|${dueDate}`

export interface PlanIndex {
  /** Платежі без видалених. */
  items: PlanItem[]
  itemById: Map<string, PlanItem>
  /** Чинні винятки за ключем разу. */
  exceptions: Map<string, Occurrence>
  /** Записи, якими сплачено раз, за ключем разу. */
  paid: Map<string, Transaction[]>
  /** Дати за розкладом, про які є виняток або оплата: для кожного платежу. */
  touched: Map<string, Set<IsoDate>>
}

/** Збирає платежі, винятки й оплати в один довідник. Видалені записи пропускаються. */
export function buildPlanIndex(
  planItems: readonly PlanItem[],
  occurrences: readonly Occurrence[],
  transactions: readonly Transaction[],
): PlanIndex {
  const items = planItems.filter((item) => !item.deleted)
  const index: PlanIndex = {
    items,
    itemById: new Map(items.map((item) => [item.id, item])),
    exceptions: new Map(),
    paid: new Map(),
    touched: new Map(),
  }
  const touch = (planItemId: string, dueDate: IsoDate) => {
    const dates = index.touched.get(planItemId)
    if (dates) dates.add(dueDate)
    else index.touched.set(planItemId, new Set([dueDate]))
  }
  for (const exception of occurrences) {
    if (exception.deleted || !index.itemById.has(exception.planItemId)) continue
    index.exceptions.set(occurrenceKey(exception.planItemId, exception.dueDate), exception)
    touch(exception.planItemId, exception.dueDate)
  }
  for (const t of transactions) {
    if (t.deleted || !t.planItemId || !t.dueDate || !index.itemById.has(t.planItemId)) continue
    const key = occurrenceKey(t.planItemId, t.dueDate)
    const list = index.paid.get(key)
    if (list) list.push(t)
    else index.paid.set(key, [t])
    touch(t.planItemId, t.dueDate)
  }
  return index
}

/** Те, без чого не порахувати раз: бюджетний місяць для суми й курс для базової валюти. */
export interface PlanContext {
  monthStarts: readonly MonthStartRule[]
  rates: readonly Rate[]
  baseCurrency: string
}

export type OccurrenceStatus =
  /** Є запис із цим платежем і датою. */
  | 'paid'
  /** Цей раз пропущено. */
  | 'skipped'
  /** Дата минула, оплати немає. */
  | 'overdue'
  | 'expected'

/** Один раз планового платежу чи надходження. */
export interface PlanOccurrence {
  item: PlanItem
  /** Ключ разу: `occurrenceKey(item.id, dueDate)`. */
  key: string
  /** Дата за розкладом. */
  dueDate: IsoDate
  /** Дата, на якій раз стоїть у календарі й прогнозі: день оплати, перенесена дата або дата за розкладом з урахуванням вихідних. */
  date: IsoDate
  /** Чи дату цього разу змінено вручну. */
  moved: boolean
  status: OccurrenceStatus
  /** Сума у валюті платежу: для сплаченого — планова, а фактична стоїть у `baseAmount`. */
  amount: number
  /** Сума в базовій валюті: фактична для сплаченого, планова для решти; `null`, якщо для валюти немає курсу. */
  baseAmount: number | null
  /** Чи суму цього разу задано винятком. */
  customAmount: boolean
  /** Записи, якими раз сплачено. */
  paid: Transaction[]
  exception: Occurrence | null
}

const earliest = (list: readonly Transaction[]): IsoDate => list.reduce((min, t) => (t.date < min ? t.date : min), list[0]!.date)

/** Дата, на яку раз очікується, доки його не сплачено. */
export function expectedDate(item: PlanItem, dueDate: IsoDate, exception: Occurrence | null | undefined): IsoDate {
  return exception?.date ?? shiftWeekend(dueDate, item.schedule.weekendShift)
}

/** Планова сума разу у валюті платежу: виняток або сума, чинна для бюджетного місяця дати за розкладом. */
export function plannedAmount(
  item: PlanItem,
  dueDate: IsoDate,
  exception: Occurrence | null | undefined,
  monthStarts: readonly MonthStartRule[],
): number {
  return exception?.amount ?? amountFor(item.amounts, budgetMonthOf(dueDate, monthStarts))
}

/** Збирає раз із розкладу, винятку й оплат. */
export function describeOccurrence(
  item: PlanItem,
  dueDate: IsoDate,
  index: PlanIndex,
  ctx: PlanContext,
  today: IsoDate,
): PlanOccurrence {
  const key = occurrenceKey(item.id, dueDate)
  const exception = index.exceptions.get(key) ?? null
  const paid = index.paid.get(key) ?? []
  const amount = plannedAmount(item, dueDate, exception, ctx.monthStarts)
  const expected = expectedDate(item, dueDate, exception)
  const base = {
    item,
    key,
    dueDate,
    amount,
    customAmount: exception?.amount != null,
    paid,
    exception,
    moved: exception?.date != null && exception.date !== shiftWeekend(dueDate, item.schedule.weekendShift),
  }
  if (paid.length > 0) {
    return { ...base, status: 'paid', date: earliest(paid), baseAmount: paid.reduce((sum, t) => sum + t.baseAmount, 0) }
  }
  const baseAmount = toBaseAmount(amount, item.currency, expected, ctx.baseCurrency, ctx.rates)?.baseAmount ?? null
  const status: OccurrenceStatus = exception?.skipped ? 'skipped' : expected < today ? 'overdue' : 'expected'
  return { ...base, status, date: expected, baseAmount }
}

/** Найдальший зсув дати з вихідного, у днях. */
const SHIFT_REACH = 2

/**
 * Рази одного платежу, що стоять на датах `from…to` включно.
 * Крім розкладу враховуються рази з винятком чи оплатою: перенесений раз стоїть на своїй новій даті,
 * а сплачений лишається в історії, навіть якщо розклад відтоді змінили або платіж призупинили.
 */
export function occurrencesOf(
  item: PlanItem,
  index: PlanIndex,
  ctx: PlanContext,
  from: IsoDate,
  to: IsoDate,
  today: IsoDate,
): PlanOccurrence[] {
  const dueDates = new Set(itemDates(item, addDays(from, -SHIFT_REACH), addDays(to, SHIFT_REACH)))
  for (const dueDate of index.touched.get(item.id) ?? []) {
    if (dueDates.has(dueDate)) continue
    const date = standsOn(item, dueDate, index)
    if (date < from || date > to) continue
    // Виняток для дати, якої в розкладі вже немає, нічого не означає; оплата лишається оплатою.
    if (index.paid.has(occurrenceKey(item.id, dueDate)) || isScheduled(item, dueDate)) dueDates.add(dueDate)
  }
  const out: PlanOccurrence[] = []
  for (const dueDate of dueDates) {
    const date = standsOn(item, dueDate, index)
    if (date >= from && date <= to) out.push(describeOccurrence(item, dueDate, index, ctx, today))
  }
  return out.sort(byDate)
}

/** Дата, на якій стоїть раз: день оплати, а для несплаченого — дата, на яку він очікується. */
function standsOn(item: PlanItem, dueDate: IsoDate, index: PlanIndex): IsoDate {
  const key = occurrenceKey(item.id, dueDate)
  const paid = index.paid.get(key)
  return paid?.length ? earliest(paid) : expectedDate(item, dueDate, index.exceptions.get(key))
}

const byDate = (a: PlanOccurrence, b: PlanOccurrence) =>
  a.date !== b.date
    ? a.date < b.date
      ? -1
      : 1
    : a.item.kind !== b.item.kind
      ? a.item.kind === 'income'
        ? -1
        : 1
      : a.item.name.localeCompare(b.item.name) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

/** Рази всіх платежів, що стоять на датах `from…to`, за порядком дат. */
export function listOccurrences(index: PlanIndex, ctx: PlanContext, from: IsoDate, to: IsoDate, today: IsoDate): PlanOccurrence[] {
  return index.items.flatMap((item) => occurrencesOf(item, index, ctx, from, to, today)).sort(byDate)
}

/** Рази, що стоять у бюджетному місяці. */
export function monthOccurrences(index: PlanIndex, ctx: PlanContext, month: MonthKey, today: IsoDate): PlanOccurrence[] {
  const range = budgetMonthRange(month, ctx.monthStarts)
  return listOccurrences(index, ctx, range.from, range.to, today)
}

/** Чи раз іще чекає оплати: не сплачений і не пропущений. */
export const isOpen = (occurrence: Pick<PlanOccurrence, 'status'>) =>
  occurrence.status === 'expected' || occurrence.status === 'overdue'

/* ---------- Попередження ---------- */

export type AttentionKind = 'overdue' | 'today' | 'soon'

export interface Attention {
  kind: AttentionKind
  /** Днів прострочення або днів до дати; 0 для сьогоднішнього. */
  days: number
}

/** Чи раз треба виділити: прострочений, сьогоднішній або близький (лишилось не більше `remindDays` днів). */
export function attentionOf(occurrence: PlanOccurrence, today: IsoDate): Attention | null {
  if (!isOpen(occurrence)) return null
  const days = diffDays(today, occurrence.date)
  if (days < 0) return { kind: 'overdue', days: -days }
  if (days === 0) return { kind: 'today', days: 0 }
  return days <= occurrence.item.remindDays ? { kind: 'soon', days } : null
}

/** Перший день, з якого платіж може мати неоплачені рази. */
function trackedFrom(item: PlanItem, index: PlanIndex): IsoDate | null {
  let from = firstDate(item)
  // Перенесений раз може очікуватись раніше за свою дату за розкладом.
  for (const dueDate of index.touched.get(item.id) ?? []) {
    const exception = index.exceptions.get(occurrenceKey(item.id, dueDate))
    const date = exception?.date ?? dueDate
    if (from === null || date < from) from = date
  }
  return from === null ? null : addDays(from, -SHIFT_REACH)
}

/** Рази одного платежу, що ще чекають оплати, з датою не пізнішою за `to`: прострочені теж. */
export function openOf(item: PlanItem, index: PlanIndex, ctx: PlanContext, to: IsoDate, today: IsoDate): PlanOccurrence[] {
  const from = trackedFrom(item, index)
  if (from === null || from > to) return []
  return occurrencesOf(item, index, ctx, from, to, today).filter(isOpen)
}

/** Усі рази, що ще чекають оплати, з датою не пізнішою за `to`: прострочені теж. */
export function openOccurrences(index: PlanIndex, ctx: PlanContext, to: IsoDate, today: IsoDate): PlanOccurrence[] {
  return index.items.flatMap((item) => openOf(item, index, ctx, to, today)).sort(byDate)
}

export interface AttentionItem extends Attention {
  occurrence: PlanOccurrence
}

/** «Потребують уваги»: прострочені, сьогоднішні й близькі, найдавніші зверху. */
export function needsAttention(index: PlanIndex, ctx: PlanContext, today: IsoDate): AttentionItem[] {
  const reach = index.items.reduce((max, item) => Math.max(max, item.remindDays), 0)
  const out: AttentionItem[] = []
  for (const occurrence of openOccurrences(index, ctx, addDays(today, reach), today)) {
    const attention = attentionOf(occurrence, today)
    if (attention) out.push({ ...attention, occurrence })
  }
  return out
}

/** Скільки днів уперед Огляд показує найближчі платежі. */
export const UPCOMING_DAYS = 14

/** Платежі й надходження на найближчі дні, яких іще немає серед тих, що потребують уваги. */
export function upcoming(index: PlanIndex, ctx: PlanContext, today: IsoDate, days = UPCOMING_DAYS): PlanOccurrence[] {
  return listOccurrences(index, ctx, addDays(today, 1), addDays(today, days), today).filter(
    (occurrence) => isOpen(occurrence) && attentionOf(occurrence, today) === null,
  )
}

/** Найближче надходження, що ще очікується: із сьогоднішньою або майбутньою датою. */
export function nextIncome(index: PlanIndex, ctx: PlanContext, today: IsoDate, horizonDays = 400): PlanOccurrence | null {
  const incomes = index.items.filter((item) => item.kind === 'income')
  let best: PlanOccurrence | null = null
  for (const item of incomes) {
    const next = occurrencesOf(item, index, ctx, today, addDays(today, horizonDays), today).find(isOpen)
    if (next && (!best || byDate(next, best) < 0)) best = next
  }
  return best
}

/** Найближчий раз платежу, що ще чекає оплати (прострочений теж); для списку платежів. */
export function nextOpen(item: PlanItem, index: PlanIndex, ctx: PlanContext, today: IsoDate, horizonDays = 3700): PlanOccurrence | null {
  return openOf(item, index, ctx, addDays(today, horizonDays), today)[0] ?? null
}

/* ---------- Список платежів ---------- */

export const PLAN_GROUPS = ['income', 'fixed', 'periodic', 'oneoff', 'paused'] as const
export type PlanGroup = (typeof PLAN_GROUPS)[number]

/** Група у списку: надходження, планові щомісячні, періодичні, заплановані разові; призупинені окремо. */
export function groupOf(item: Pick<PlanItem, 'kind' | 'rhythm' | 'active'>): PlanGroup {
  if (!item.active) return 'paused'
  if (item.kind === 'income') return 'income'
  const rhythm: Rhythm = item.rhythm
  return rhythm === 'periodic' ? 'periodic' : rhythm === 'oneoff' ? 'oneoff' : 'fixed'
}

/** Платежі за групами, усередині групи — за назвою. Порожні групи пропускаються. */
export function groupItems(items: readonly PlanItem[]): { group: PlanGroup; items: PlanItem[] }[] {
  const sorted = items
    .filter((item) => !item.deleted)
    .sort((a, b) => a.name.localeCompare(b.name) || (a.createdAt < b.createdAt ? -1 : 1))
  return PLAN_GROUPS.map((group) => ({ group, items: sorted.filter((item) => groupOf(item) === group) })).filter(
    (entry) => entry.items.length > 0,
  )
}

export interface Remaining {
  /** Скільки платежів лишилось до останньої дати. */
  count: number
  /** Їх сума в базовій валюті. */
  amount: number
}

/** Залишок до сплати для платежу з останньою датою (кредит): рази, що ще чекають оплати. */
export function remainingOf(item: PlanItem, index: PlanIndex, ctx: PlanContext, today: IsoDate): Remaining | null {
  if (!item.endDate || !item.active) return null
  const open = openOf(item, index, ctx, addDays(item.endDate, 366), today)
  return { count: open.length, amount: open.reduce((sum, o) => sum + (o.baseAmount ?? 0), 0) }
}

/* ---------- Календар ---------- */

/** Місяць підсвічується, коли сума платежів перевищує середню на стільки й більше. */
export const HEAVY_MONTH_EXCESS = ADVICE_RULES.heavyMonthExcess

export interface CalendarMonth {
  month: MonthKey
  /** Сума планових платежів місяця в базовій валюті; пропущені не рахуються, сплачені — фактичною сумою. */
  expense: number
  /** Сума планових надходжень місяця. */
  income: number
  /** Скільки разів у місяці ще чекає оплати. */
  open: number
  /** Відкладування у збори цього місяця: для поточного — уже зібране разом із тим, що ще треба відкласти. */
  saving: number
  /**
   * Сума місяця в календарі: планові платежі й відкладування у збори. Сама витрата збору сюди не входить:
   * вона покрита відкладеним і вдруге не рахується.
   */
  total: number
  /** Сума місяця перевищує середню за показані місяці на 30% і більше. */
  heavy: boolean
}

/** Суми планових платежів, надходжень і відкладувань у збори по місяцях. */
export function planCalendar(
  index: PlanIndex,
  ctx: PlanContext,
  months: readonly MonthKey[],
  today: IsoDate,
  goals: readonly GoalState[] = [],
): CalendarMonth[] {
  const current = budgetMonthOf(today, ctx.monthStarts)
  const rows = months.map((month) => {
    let expense = 0
    let income = 0
    let open = 0
    for (const occurrence of monthOccurrences(index, ctx, month, today)) {
      if (occurrence.status === 'skipped') continue
      if (isOpen(occurrence)) open++
      if (occurrence.item.kind === 'income') income += occurrence.baseAmount ?? 0
      else expense += occurrence.baseAmount ?? 0
    }
    const saving = goalsMonth(goals, current, month).saving
    return { month, expense, income, open, saving, total: expense + saving, heavy: false }
  })
  const average = rows.length ? rows.reduce((sum, row) => sum + row.total, 0) / rows.length : 0
  for (const row of rows) row.heavy = average > 0 && row.total >= average * (1 + HEAVY_MONTH_EXCESS)
  return rows
}
