import { db, getLocal } from '../db/db'
import {
  canBecomeChild,
  nextOrder,
  planRemoval,
  reorder,
  type RemovalPlan,
} from '../lib/categories'
import { setAmountFrom } from '../lib/amounts'
import { isoOf, type IsoDate } from '../lib/date'
import { RECORD_SCHEMAS } from '../lib/exchange'
import { normalizeLoanRate } from '../lib/loan'
import { canBeLoan } from '../lib/loanPlan'
import { memberRemoval } from '../lib/members'
import {
  HOUSEHOLD_ID,
  SCENARIO_ITEMS_MAX,
  budgetId,
  occurrenceId,
  type BalanceCheck,
  type Budget,
  type Category,
  type Goal,
  type GoalEntry,
  type Household,
  type Kind,
  type Loan,
  type Member,
  type MemberKind,
  type Occurrence,
  type PlanItem,
  type Rate,
  type Rhythm,
  type Scenario,
  type ScenarioHorizon,
  type ScenarioItem,
  type Schedule,
  type TableName,
  type Transaction,
} from '../lib/model'
import { normalizeRate } from '../lib/money'
import { FIRST_MONTH, normalizeMonthStarts, type MonthKey } from '../lib/month'
import { toBaseAmount } from '../lib/rates'
import { createRecord, deleteRecord, undeleteRecord, updateRecord, type Stamp } from '../lib/record'
import { scenarioHolds, scenarioPlan } from '../lib/scenario'
import { canSetAside, rhythmOf, shiftWeekend } from '../lib/schedule'
import { usedIds } from '../lib/transactions'

/**
 * Запис даних у базу. Кожна правка отримує нову версію `rev` і позначку
 * «хто й коли»; видалення — це позначка `deleted`. Екрани звертаються лише сюди.
 */

/** Позначка правки: «хто я» на цьому телефоні й поточний час. */
export async function currentStamp(): Promise<Stamp> {
  return { by: (await getLocal<string>('memberId')) ?? null, now: new Date().toISOString() }
}

/** Перевіряє запис тією самою схемою, що й імпорт: у базу не потрапляє те, що не пройде обмін. */
export function checked<R>(table: TableName, record: R): R {
  return RECORD_SCHEMAS[table].parse(record) as R
}

/* ---------- Записи ---------- */

export interface TransactionInput {
  date: IsoDate
  kind: Kind
  amount: number
  currency: string
  categoryId: string
  rhythm: Rhythm
  memberId: string | null
  note: string
  /**
   * Плановий платіж і дата за розкладом, за які це оплата. Задаються разом; `null` знімає зв'язок.
   * Якщо поля не передано, зв'язок запису лишається таким, як був.
   */
  planItemId?: string | null
  dueDate?: IsoDate | null
  /**
   * Збір, із якого зроблено витрату; `null` знімає зв'язок. Якщо поля не передано, зв'язок лишається.
   * Надходження зі збору не буває.
   */
  goalId?: string | null
}

/** Для валюти ще немає курсу: суму нема чим перерахувати в базову. */
export class NoRateError extends Error {
  constructor(public currency: string) {
    super(`no rate for ${currency}`)
    this.name = 'NoRateError'
  }
}

export interface SaveOptions {
  /** Перерахувати суму в базовій валюті за чинним курсом, навіть якщо сума, валюта й дата ті самі. */
  recalculate?: boolean
}

/**
 * Створює або змінює запис. Сума в базовій валюті фіксується за курсом на дату запису
 * й перераховується лише тоді, коли змінилися сума, валюта чи дата або про це попросили явно.
 */
export async function saveTransaction(input: TransactionInput, id?: string, options: SaveOptions = {}): Promise<string> {
  const stamp = await currentStamp()
  return db.transaction('rw', db.transactions, db.household, db.rates, async () => {
    const household = await db.household.get(HOUSEHOLD_ID)
    if (!household) throw new Error('household is not set up')
    const existing = id ? await db.transactions.get(id) : undefined
    if (id && !existing) throw new Error(`transaction ${id} not found`)

    let baseAmount = existing?.baseAmount ?? 0
    const sameMoney =
      existing && existing.amount === input.amount && existing.currency === input.currency && existing.date === input.date
    if (!sameMoney || options.recalculate) {
      const base = toBaseAmount(input.amount, input.currency, input.date, household.baseCurrency, await db.rates.toArray())
      if (!base) throw new NoRateError(input.currency)
      baseAmount = base.baseAmount
    }

    const { planItemId, dueDate, goalId, ...fields } = input
    const link =
      planItemId === undefined
        ? { planItemId: existing?.planItemId ?? null, dueDate: existing?.dueDate ?? null }
        : planItemId && dueDate
          ? { planItemId, dueDate }
          : { planItemId: null, dueDate: null }
    const goal = goalId === undefined ? (existing?.goalId ?? null) : goalId
    const data = { ...fields, ...link, goalId: fields.kind === 'expense' ? goal : null, note: fields.note.trim(), baseAmount }
    const record = existing ? updateRecord(existing, data, stamp) : createRecord<Transaction>(data, stamp)
    await db.transactions.put(checked('transactions', record))
    return record.id
  })
}

export async function deleteTransaction(id: string): Promise<void> {
  const stamp = await currentStamp()
  await db.transaction('rw', db.transactions, async () => {
    const existing = await db.transactions.get(id)
    if (existing) await db.transactions.put(deleteRecord(existing, stamp))
  })
}

/* ---------- План: платежі, винятки, ліміти ---------- */

export interface PlanItemInput {
  name: string
  kind: Kind
  categoryId: string
  memberId: string | null
  currency: string
  /**
   * Сума в мінімальних одиницях валюти платежу. Для наявного платежу `null` лишає суми як є:
   * так правка назви чи розкладу не стирає зміну суми, уже заплановану на майбутній місяць.
   */
  amount: number | null
  /**
   * З якого бюджетного місяця діє змінена сума; `null` — для всієї історії.
   * Для нового платежу значення не має: його сума одна на всі місяці.
   */
  amountFrom: MonthKey | null
  schedule: Schedule
  endDate: IsoDate | null
  setAside: boolean
  remindDays: number
  /**
   * Кредит для графіка погашення: борг на день і річна ставка; `null` — це не кредит.
   * Зберігається лише для витрати з розкладом, для якого графік рахується (`canBeLoan`).
   */
  loan: Loan | null
}

/** Кредит у тому вигляді, в якому він лежить у базі: ставка без зайвих нулів. Неправильну ставку відхилить схема. */
const storedLoan = (loan: Loan | null, kind: Kind, schedule: Schedule): Loan | null =>
  loan && canBeLoan(kind, schedule) ? { balance: loan.balance, date: loan.date, rate: normalizeLoanRate(loan.rate) ?? loan.rate } : null

/**
 * З якого дня платіж у плані: раніші дати за розкладом не очікуються, тож не стають простроченими.
 * Разовий платіж має одну дату й очікується саме на неї: якщо вона минула, він прострочений.
 */
const planStart = (schedule: Schedule, today: IsoDate): IsoDate | null =>
  schedule.unit !== 'once' && schedule.anchorDate < today ? today : null

const sameDates = (a: Schedule, b: Schedule) => a.unit === b.unit && a.every === b.every && a.anchorDate === b.anchorDate

/**
 * Створює або змінює плановий платіж. Ритм випливає з розкладу. Нова сума діє з вибраного місяця,
 * минулі місяці лишаються як були. Якщо змінилися дати розкладу, платіж очікується від сьогодні.
 */
export async function savePlanItem(input: PlanItemInput, id?: string): Promise<string> {
  const stamp = await currentStamp()
  const today = isoOf(new Date(stamp.now))
  return db.transaction('rw', db.planItems, async () => {
    const existing = id ? await db.planItems.get(id) : undefined
    if (id && !existing) throw new Error(`plan item ${id} not found`)
    const { amount, amountFrom, ...fields } = input
    const schedule: Schedule = { ...fields.schedule, every: fields.schedule.unit === 'once' ? 1 : fields.schedule.every }
    const data = {
      ...fields,
      name: fields.name.trim(),
      schedule,
      rhythm: rhythmOf(schedule),
      endDate: schedule.unit === 'once' ? null : fields.endDate,
      setAside: fields.setAside && canSetAside(fields.kind, schedule),
      loan: storedLoan(fields.loan, fields.kind, schedule),
    }
    if (!existing && amount === null) throw new Error('a new plan item needs an amount')
    const record = existing
      ? updateRecord(
          existing,
          {
            ...data,
            // Вид платежу не змінюється: на нього вже можуть посилатися записи.
            kind: existing.kind,
            setAside: fields.setAside && canSetAside(existing.kind, schedule),
            loan: storedLoan(fields.loan, existing.kind, schedule),
            amounts: amount === null ? existing.amounts : setAmountFrom(existing.amounts, amountFrom, amount),
            startDate: sameDates(existing.schedule, schedule) ? existing.startDate : planStart(schedule, today),
          },
          stamp,
        )
      : createRecord<PlanItem>(
          { ...data, amounts: [{ fromMonth: FIRST_MONTH, amount: amount! }], startDate: planStart(schedule, today), active: true },
          stamp,
        )
    await db.planItems.put(checked('planItems', record))
    return record.id
  })
}

/**
 * Призупиняє платіж або повертає його в план. Після повернення він очікується від сьогодні:
 * дати, що минули за час паузи, простроченими не стають.
 */
export async function setPlanItemActive(id: string, active: boolean): Promise<void> {
  const stamp = await currentStamp()
  const today = isoOf(new Date(stamp.now))
  await db.transaction('rw', db.planItems, async () => {
    const existing = await db.planItems.get(id)
    if (!existing || existing.active === active) return
    const patch = active ? { active, startDate: planStart(existing.schedule, today) } : { active }
    await db.planItems.put(checked('planItems', updateRecord(existing, patch, stamp)))
  })
}

/**
 * Ставить платежу останню дату за розкладом: так план обрізають за графіком погашення кредиту.
 * Дата має бути датою розкладу цього платежу, не ранішою за першу.
 */
export async function setPlanItemEnd(id: string, endDate: IsoDate): Promise<void> {
  const stamp = await currentStamp()
  await db.transaction('rw', db.planItems, async () => {
    const existing = await db.planItems.get(id)
    if (!existing || existing.deleted) throw new Error(`plan item ${id} not found`)
    if (existing.schedule.unit === 'once' || endDate < existing.schedule.anchorDate) throw new Error('this end date does not fit the schedule')
    if (existing.endDate === endDate) return
    await db.planItems.put(checked('planItems', updateRecord(existing, { endDate }, stamp)))
  })
}

/** Прибирає платіж із плану. Записи, якими його сплачували, лишаються звичайними записами. */
export async function deletePlanItem(id: string): Promise<void> {
  const stamp = await currentStamp()
  await db.transaction('rw', db.planItems, async () => {
    const existing = await db.planItems.get(id)
    if (existing) await db.planItems.put(deleteRecord(existing, stamp))
  })
}

export interface OccurrencePatch {
  /** Дата, на яку платіж очікується цього разу; `null` — за розкладом. */
  date?: IsoDate | null
  skipped?: boolean
  /** Сума цього разу у валюті платежу; `null` — як у платежі. */
  amount?: number | null
}

/**
 * Змінює один раз планового платежу: інша дата, інша сума або пропуск.
 * Виняток зберігається, лише доки чимось відрізняється від розкладу; інакше він прибирається.
 */
export async function saveOccurrence(planItemId: string, dueDate: IsoDate, patch: OccurrencePatch): Promise<void> {
  const stamp = await currentStamp()
  await db.transaction('rw', db.planItems, db.occurrences, async () => {
    const item = await db.planItems.get(planItemId)
    if (!item || item.deleted) throw new Error(`plan item ${planItemId} not found`)
    const id = occurrenceId(planItemId, dueDate)
    const existing = await db.occurrences.get(id)
    const before = existing && !existing.deleted ? existing : null
    const next = {
      date: patch.date !== undefined ? patch.date : (before?.date ?? null),
      skipped: patch.skipped ?? before?.skipped ?? false,
      amount: patch.amount !== undefined ? patch.amount : (before?.amount ?? null),
    }
    // Дата, що збігається з розкладом, — не виняток.
    if (next.date === shiftWeekend(dueDate, item.schedule.weekendShift)) next.date = null
    const plain = next.date === null && !next.skipped && next.amount === null
    if (plain) {
      if (before) await db.occurrences.put(deleteRecord(before, stamp))
      return
    }
    const record = existing
      ? updateRecord(undeleteRecord(existing, stamp), next, stamp)
      : createRecord<Occurrence>({ planItemId, dueDate, ...next }, stamp, id)
    await db.occurrences.put(checked('occurrences', record))
  })
}

/**
 * Встановлює ліміт типу з бюджетного місяця `fromMonth`; сума 0 знімає ліміт із цього місяця.
 * Минулі місяці лишаються з тим лімітом, що був. Ліміт без жодної суми прибирається.
 */
export async function saveBudget(categoryId: string, amount: number, fromMonth: MonthKey): Promise<void> {
  const stamp = await currentStamp()
  await db.transaction('rw', db.budgets, async () => {
    const id = budgetId(categoryId)
    const existing = await db.budgets.get(id)
    const before = existing && !existing.deleted ? existing : null
    const amounts = setAmountFrom(before?.amounts ?? [], fromMonth, amount)
    if (!amounts.some((rule) => rule.amount > 0)) {
      if (before) await db.budgets.put(deleteRecord(before, stamp))
      return
    }
    const record = existing
      ? updateRecord(undeleteRecord(existing, stamp), { amounts }, stamp)
      : createRecord<Budget>({ categoryId, amounts }, stamp, id)
    await db.budgets.put(checked('budgets', record))
  })
}

/* ---------- Збори ---------- */

export interface GoalInput {
  name: string
  emoji: string
  /** Сума збору в мінімальних одиницях базової валюти. */
  targetAmount: number
  targetDate: IsoDate
  /** Тип майбутньої витрати. */
  categoryId: string
  memberId: string | null
}

/** Створює або змінює збір. Закритий збір лишається закритим: відкриває його `setGoalClosed`. */
export async function saveGoal(input: GoalInput, id?: string): Promise<string> {
  const stamp = await currentStamp()
  return db.transaction('rw', db.goals, async () => {
    const existing = id ? await db.goals.get(id) : undefined
    if (id && !existing) throw new Error(`goal ${id} not found`)
    const data = { ...input, name: input.name.trim(), emoji: input.emoji.trim() }
    const record = existing ? updateRecord(existing, data, stamp) : createRecord<Goal>({ ...data, closedDate: null }, stamp)
    await db.goals.put(checked('goals', record))
    return record.id
  })
}

/**
 * Завершує збір або відкриває його знову. У закритому зборі відкладеного немає: решта повертається
 * у вільний залишок, а майбутня витрата зникає з плану. Внески лишаються в історії.
 */
export async function setGoalClosed(id: string, closed: boolean): Promise<void> {
  const stamp = await currentStamp()
  const today = isoOf(new Date(stamp.now))
  await db.transaction('rw', db.goals, async () => {
    const existing = await db.goals.get(id)
    if (!existing || existing.deleted || (existing.closedDate !== null) === closed) return
    await db.goals.put(checked('goals', updateRecord(existing, { closedDate: closed ? today : null }, stamp)))
  })
}

/** Прибирає збір разом з історією внесків. Записи витрат лишаються звичайними записами. */
export async function deleteGoal(id: string): Promise<void> {
  const stamp = await currentStamp()
  await db.transaction('rw', db.goals, async () => {
    const existing = await db.goals.get(id)
    if (existing) await db.goals.put(deleteRecord(existing, stamp))
  })
}

export interface GoalEntryInput {
  goalId: string
  date: IsoDate
  /** Зі знаком: додатне — відкладено, від'ємне — забрано. */
  amount: number
  note: string
}

/** Додає або змінює внесок до збору чи повернення з нього. Залишку це не змінює. */
export async function saveGoalEntry(input: GoalEntryInput, id?: string): Promise<string> {
  const stamp = await currentStamp()
  return db.transaction('rw', db.goals, db.goalEntries, async () => {
    const goal = await db.goals.get(input.goalId)
    if (!goal || goal.deleted) throw new Error(`goal ${input.goalId} not found`)
    const existing = id ? await db.goalEntries.get(id) : undefined
    if (id && !existing) throw new Error(`goal entry ${id} not found`)
    const data = { ...input, note: input.note.trim() }
    const record = existing ? updateRecord(existing, data, stamp) : createRecord<GoalEntry>(data, stamp)
    await db.goalEntries.put(checked('goalEntries', record))
    return record.id
  })
}

export async function deleteGoalEntry(id: string): Promise<void> {
  const stamp = await currentStamp()
  await db.transaction('rw', db.goalEntries, async () => {
    const existing = await db.goalEntries.get(id)
    if (existing) await db.goalEntries.put(deleteRecord(existing, stamp))
  })
}

/* ---------- Сценарії «Що якби» ---------- */

export interface ScenarioInput {
  name: string
  horizonMonths: ScenarioHorizon
}

/** Сценарій уже перенесено в план: його пункти більше не змінюються. */
export class ScenarioAppliedError extends Error {
  constructor(public id: string) {
    super(`scenario ${id} is already applied`)
    this.name = 'ScenarioAppliedError'
  }
}

/** Створює сценарій без пунктів або змінює назву й горизонт наявного. */
export async function saveScenario(input: ScenarioInput, id?: string): Promise<string> {
  const stamp = await currentStamp()
  return db.transaction('rw', db.scenarios, async () => {
    const existing = id ? await db.scenarios.get(id) : undefined
    if (id && !existing) throw new Error(`scenario ${id} not found`)
    const data = { name: input.name.trim(), horizonMonths: input.horizonMonths }
    const record = existing
      ? updateRecord(existing, data, stamp)
      : createRecord<Scenario>({ ...data, items: [], appliedDate: null }, stamp)
    await db.scenarios.put(checked('scenarios', record))
    return record.id
  })
}

/** Прибирає сценарій. Якщо його вже перенесено, платежі в плані лишаються. */
export async function deleteScenario(id: string): Promise<void> {
  const stamp = await currentStamp()
  await db.transaction('rw', db.scenarios, async () => {
    const existing = await db.scenarios.get(id)
    if (existing) await db.scenarios.put(deleteRecord(existing, stamp))
  })
}

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never
/** Пункт сценарію без `id`: його дає сервіс. */
export type ScenarioItemInput = WithoutId<ScenarioItem>

/** Сценарій, який ще можна змінювати. */
async function editableScenario(id: string): Promise<Scenario> {
  const scenario = await db.scenarios.get(id)
  if (!scenario || scenario.deleted) throw new Error(`scenario ${id} not found`)
  if (scenario.appliedDate !== null) throw new ScenarioAppliedError(id)
  return scenario
}

/** Додає пункт до сценарію або замінює наявний. Справжніх записів і плану це не змінює. */
export async function saveScenarioItem(scenarioId: string, input: ScenarioItemInput, itemId?: string): Promise<string> {
  const stamp = await currentStamp()
  return db.transaction('rw', db.scenarios, async () => {
    const scenario = await editableScenario(scenarioId)
    if (itemId && !scenario.items.some((item) => item.id === itemId)) throw new Error(`scenario item ${itemId} not found`)
    if (!itemId && scenario.items.length >= SCENARIO_ITEMS_MAX) throw new Error('too many scenario items')
    const id = itemId ?? (stamp.uid ?? (() => crypto.randomUUID()))()
    let item: ScenarioItem
    if (input.type === 'add') {
      const once = input.schedule.unit === 'once'
      item = {
        ...input,
        id,
        name: input.name.trim(),
        schedule: { ...input.schedule, every: once ? 1 : input.schedule.every },
        endDate: once ? null : input.endDate,
      }
    } else {
      item = { ...input, id }
    }
    const items = itemId ? scenario.items.map((entry) => (entry.id === itemId ? item : entry)) : [...scenario.items, item]
    await db.scenarios.put(checked('scenarios', updateRecord(scenario, { items }, stamp)))
    return id
  })
}

export async function removeScenarioItem(scenarioId: string, itemId: string): Promise<void> {
  const stamp = await currentStamp()
  await db.transaction('rw', db.scenarios, async () => {
    const scenario = await editableScenario(scenarioId)
    const items = scenario.items.filter((item) => item.id !== itemId)
    await db.scenarios.put(checked('scenarios', updateRecord(scenario, { items }, stamp)))
  })
}

export interface TransferResult {
  /** Скільки планових платежів створено. */
  created: number
  /** Скільки наявних платежів змінено. */
  updated: number
}

/**
 * «Перенести в план»: пункти сценарію стають справжніми плановими платежами й змінами сум.
 * Що саме створити й змінити, каже `scenarioPlan` — та сама функція, з якої рахувався прогноз сценарію,
 * тож прогноз після перенесення дорівнює прогнозу сценарію. Новий платіж має `id` свого пункту:
 * повторне перенесення (на другому телефоні до обміну) не створює другого платежу.
 */
export async function transferScenario(id: string): Promise<TransferResult> {
  const stamp = await currentStamp()
  const today = isoOf(new Date(stamp.now))
  return db.transaction('rw', db.scenarios, db.planItems, db.household, async () => {
    const scenario = await editableScenario(id)
    const household = await db.household.get(HOUSEHOLD_ID)
    if (!household) throw new Error('household is not set up')
    const all = await db.planItems.toArray()
    const byId = new Map(all.map((item) => [item.id, item]))
    const plan = scenarioPlan(scenario.items, new Map(all.filter((item) => !item.deleted).map((item) => [item.id, item])), {
      today,
      monthStarts: normalizeMonthStarts(household.monthStarts),
      baseCurrency: household.baseCurrency,
    })
    const puts: PlanItem[] = []
    for (const { id: planItemId, patch } of plan.updated) puts.push(updateRecord(byId.get(planItemId)!, patch, stamp))
    for (const { id: planItemId, fields } of plan.created) {
      const existing = byId.get(planItemId)
      puts.push(existing ? updateRecord(undeleteRecord(existing, stamp), fields, stamp) : createRecord<PlanItem>(fields, stamp, planItemId))
    }
    await db.planItems.bulkPut(puts.map((record) => checked('planItems', record)))
    await db.scenarios.put(checked('scenarios', updateRecord(scenario, { appliedDate: today }, stamp)))
    return { created: plan.created.length, updated: plan.updated.length }
  })
}

/* ---------- Звірка залишку ---------- */

export interface BalanceCheckInput {
  /** Скільки грошей є насправді, у мінімальних одиницях базової валюти. */
  amount: number
  note: string
}

/** Облік починається пізніше, ніж сьогодні: звірка з сьогоднішньою датою не діяла б. */
export class CheckBeforeOpeningError extends Error {
  constructor(public openingDate: IsoDate) {
    super(`balance check before the opening date ${openingDate}`)
    this.name = 'CheckBeforeOpeningError'
  }
}

/**
 * Нова звірка завжди про «зараз»: дата й час беруться з годинника телефона, заднім числом
 * звірити не можна. У наявній звірці змінюються лише сума й примітка — мить звірки лишається.
 */
export async function saveBalanceCheck(input: BalanceCheckInput, id?: string): Promise<string> {
  const stamp = await currentStamp()
  return db.transaction('rw', db.balanceChecks, db.household, async () => {
    const household = await db.household.get(HOUSEHOLD_ID)
    if (!household) throw new Error('household is not set up')
    const data = { amount: input.amount, note: input.note.trim() }
    let record: BalanceCheck
    if (id) {
      const existing = await db.balanceChecks.get(id)
      if (!existing) throw new Error(`balance check ${id} not found`)
      record = updateRecord(existing, data, stamp)
    } else {
      const date = isoOf(new Date(stamp.now))
      if (household.openingDate && date < household.openingDate) throw new CheckBeforeOpeningError(household.openingDate)
      record = createRecord<BalanceCheck>({ ...data, date }, stamp)
    }
    await db.balanceChecks.put(checked('balanceChecks', record))
    return record.id
  })
}

/** Прибирає звірку: залишок знову рахується від попередньої, її незареєстровані зникають. */
export async function deleteBalanceCheck(id: string): Promise<void> {
  const stamp = await currentStamp()
  await db.transaction('rw', db.balanceChecks, async () => {
    const existing = await db.balanceChecks.get(id)
    if (existing) await db.balanceChecks.put(deleteRecord(existing, stamp))
  })
}

/* ---------- Персонажі ---------- */

export interface MemberInput {
  name: string
  kind: MemberKind
  emoji: string
  color: string
}

export async function saveMember(input: MemberInput, id?: string): Promise<string> {
  const stamp = await currentStamp()
  return db.transaction('rw', db.members, async () => {
    const data = { ...input, name: input.name.trim() }
    const existing = id ? await db.members.get(id) : undefined
    if (id && !existing) throw new Error(`member ${id} not found`)
    const record = existing
      ? updateRecord(existing, data, stamp)
      : createRecord<Member>({ ...data, archived: false }, stamp)
    await db.members.put(checked('members', record))
    return record.id
  })
}

/**
 * Чи є записи, планові платежі, збори або сценарії, що посилаються на персонажа:
 * як на власника або як на автора.
 */
async function isMemberUsed(id: string): Promise<boolean> {
  const scenarios = await db.scenarios.toArray()
  const all = [...(await db.transactions.toArray()), ...(await db.planItems.toArray()), ...(await db.goals.toArray())]
  return (
    usedIds([...all, ...scenarioHolds(scenarios)]).members.has(id) ||
    [...all, ...scenarios].some((t) => !t.deleted && (t.createdBy === id || t.updatedBy === id))
  )
}

/**
 * Прибирає персонажа: без записів — позначка `deleted`, із записами — архів.
 * Типи, де він був персонажем за замовчуванням, перестають на нього посилатися.
 */
export async function removeMember(id: string): Promise<'archive' | 'remove'> {
  const stamp = await currentStamp()
  return db.transaction('rw', [db.members, db.transactions, db.planItems, db.goals, db.scenarios, db.categories], async () => {
    const member = await db.members.get(id)
    if (!member) throw new Error(`member ${id} not found`)
    const action = memberRemoval(await isMemberUsed(id))
    await db.members.put(
      action === 'archive' ? updateRecord(member, { archived: true }, stamp) : deleteRecord(member, stamp),
    )
    const linked = (await db.categories.toArray()).filter((c) => !c.deleted && c.defaultMemberId === id)
    await db.categories.bulkPut(linked.map((c) => updateRecord(c, { defaultMemberId: null }, stamp)))
    return action
  })
}

export async function restoreMember(id: string): Promise<void> {
  const stamp = await currentStamp()
  await db.transaction('rw', db.members, async () => {
    const member = await db.members.get(id)
    if (member) await db.members.put(updateRecord(member, { archived: false }, stamp))
  })
}

/* ---------- Типи надходжень і витрат ---------- */

export interface CategoryInput {
  /** `null` — показувати переклад початкової назви. */
  name: string | null
  emoji: string
  kind: Kind
  parentId: string | null
  defaultRhythm: Rhythm
  defaultMemberId: string | null
}

export async function saveCategory(input: CategoryInput, id?: string): Promise<string> {
  const stamp = await currentStamp()
  return db.transaction('rw', db.categories, async () => {
    const all = await db.categories.toArray()
    const existing = id ? all.find((c) => c.id === id) : undefined
    if (id && !existing) throw new Error(`category ${id} not found`)
    const name = input.name?.trim() || null
    if (!name && !existing?.presetKey) throw new Error('category name is required')

    if (input.parentId) {
      const parent = all.find((c) => c.id === input.parentId)
      if (!parent || parent.deleted || parent.parentId || parent.kind !== input.kind || parent.id === id) {
        throw new Error('invalid parent category')
      }
      if (id && !canBecomeChild(all, id)) throw new Error('a category with subcategories cannot become a subcategory')
    }

    const data = { ...input, name }
    let record: Category
    if (existing) {
      // Вид типу не змінюється: на нього вже можуть посилатися записи.
      const moved = existing.parentId !== input.parentId
      record = updateRecord(
        existing,
        { ...data, kind: existing.kind, ...(moved ? { order: nextOrder(all, existing.kind, input.parentId) } : {}) },
        stamp,
      )
    } else {
      record = createRecord<Category>(
        { ...data, presetKey: null, order: nextOrder(all, input.kind, input.parentId), archived: false },
        stamp,
      )
    }
    await db.categories.put(checked('categories', record))
    return record.id
  })
}

/**
 * Прибирає тип: без записів, планових платежів, зборів і пунктів сценаріїв — позначка `deleted`,
 * з ними — архів (разом із підтипами за тим самим правилом).
 */
export async function removeCategory(id: string): Promise<RemovalPlan> {
  const stamp = await currentStamp()
  return db.transaction('rw', db.categories, db.transactions, db.planItems, db.goals, db.scenarios, async () => {
    const all = await db.categories.toArray()
    const used = usedIds([
      ...(await db.transactions.toArray()),
      ...(await db.planItems.toArray()),
      ...(await db.goals.toArray()),
      ...scenarioHolds(await db.scenarios.toArray()),
    ]).categories
    const plan = planRemoval(all, used, id)
    const byId = new Map(all.map((c) => [c.id, c]))
    const changed: Category[] = []
    for (const cid of plan.remove) changed.push(deleteRecord(byId.get(cid)!, stamp))
    for (const cid of plan.archive) changed.push(updateRecord(byId.get(cid)!, { archived: true }, stamp))
    await db.categories.bulkPut(changed)
    return plan
  })
}

/** Повертає тип з архіву; разом із ним повертається й архівний батько. */
export async function restoreCategory(id: string): Promise<void> {
  const stamp = await currentStamp()
  await db.transaction('rw', db.categories, async () => {
    const category = await db.categories.get(id)
    if (!category) return
    const changed = [updateRecord(category, { archived: false }, stamp)]
    const parent = category.parentId ? await db.categories.get(category.parentId) : undefined
    if (parent && !parent.deleted) changed.push(updateRecord(parent, { archived: false }, stamp))
    await db.categories.bulkPut(changed)
  })
}

/** Пересуває тип на одну позицію вгору (−1) або вниз (+1) серед сусідів. */
export async function moveCategory(id: string, direction: -1 | 1): Promise<void> {
  const stamp = await currentStamp()
  await db.transaction('rw', db.categories, async () => {
    const all = await db.categories.toArray()
    const category = all.find((c) => c.id === id)
    if (!category) return
    const siblings = all.filter(
      (c) => !c.deleted && c.kind === category.kind && c.parentId === category.parentId && c.archived === category.archived,
    )
    const byId = new Map(all.map((c) => [c.id, c]))
    const changed = reorder(siblings, id, direction).map(({ id: cid, order }) =>
      updateRecord(byId.get(cid)!, { order }, stamp),
    )
    await db.categories.bulkPut(changed)
  })
}

/* ---------- Валюти, курси, спільні налаштування ---------- */

export async function addRate(currency: string, fromDate: IsoDate, rateText: string): Promise<string> {
  const rate = normalizeRate(rateText)
  if (!rate) throw new Error('invalid rate')
  const stamp = await currentStamp()
  const record = checked('rates', createRecord<Rate>({ currency, fromDate, rate }, stamp))
  await db.rates.put(record)
  return record.id
}

export async function deleteRate(id: string): Promise<void> {
  const stamp = await currentStamp()
  await db.transaction('rw', db.rates, async () => {
    const existing = await db.rates.get(id)
    if (existing) await db.rates.put(deleteRecord(existing, stamp))
  })
}

export type HouseholdPatch = Partial<
  Pick<Household, 'currencies' | 'openingBalance' | 'openingDate' | 'monthStarts' | 'reserveFund'>
>

/** Змінює спільні налаштування. Базова валюта не змінюється: у ній зафіксовані всі суми. */
export async function updateHousehold(patch: HouseholdPatch): Promise<void> {
  const stamp = await currentStamp()
  await db.transaction('rw', db.household, async () => {
    const household = await db.household.get(HOUSEHOLD_ID)
    if (!household) throw new Error('household is not set up')
    const next = { ...patch }
    if (next.currencies) {
      // Базова валюта завжди перша й завжди в списку.
      next.currencies = [household.baseCurrency, ...next.currencies.filter((c) => c !== household.baseCurrency)]
      next.currencies = [...new Set(next.currencies)]
    }
    await db.household.put(checked('household', updateRecord(household, next, stamp)))
  })
}
