import { db, getLocal } from '../db/db'
import {
  canBecomeChild,
  nextOrder,
  planRemoval,
  reorder,
  type RemovalPlan,
} from '../lib/categories'
import { isoOf, type IsoDate } from '../lib/date'
import { RECORD_SCHEMAS } from '../lib/exchange'
import { memberRemoval } from '../lib/members'
import {
  HOUSEHOLD_ID,
  type BalanceCheck,
  type Category,
  type Household,
  type Kind,
  type Member,
  type MemberKind,
  type Rate,
  type Rhythm,
  type TableName,
  type Transaction,
} from '../lib/model'
import { normalizeRate } from '../lib/money'
import { toBaseAmount } from '../lib/rates'
import { createRecord, deleteRecord, updateRecord, type Stamp } from '../lib/record'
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

    const data = { ...input, note: input.note.trim(), baseAmount }
    const record = existing
      ? updateRecord(existing, data, stamp)
      : createRecord<Transaction>({ ...data, planItemId: null, dueDate: null }, stamp)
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

/** Чи є записи, що посилаються на персонажа: як на власника або як на автора. */
async function isMemberUsed(id: string): Promise<boolean> {
  const all = await db.transactions.toArray()
  return (
    usedIds(all).members.has(id) || all.some((t) => !t.deleted && (t.createdBy === id || t.updatedBy === id))
  )
}

/**
 * Прибирає персонажа: без записів — позначка `deleted`, із записами — архів.
 * Типи, де він був персонажем за замовчуванням, перестають на нього посилатися.
 */
export async function removeMember(id: string): Promise<'archive' | 'remove'> {
  const stamp = await currentStamp()
  return db.transaction('rw', db.members, db.transactions, db.categories, async () => {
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

/** Прибирає тип: без записів — позначка `deleted`, із записами — архів (разом із підтипами за тим самим правилом). */
export async function removeCategory(id: string): Promise<RemovalPlan> {
  const stamp = await currentStamp()
  return db.transaction('rw', db.categories, db.transactions, async () => {
    const all = await db.categories.toArray()
    const used = usedIds(await db.transactions.toArray()).categories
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
