import type { IsoDate } from './date'
import type { BalanceCheck, Household, Transaction } from './model'

/**
 * Залишок і звірки. Звірка каже, скільки грошей було насправді в певну мить, і стає новою
 * точкою відліку: залишок = сума останньої звірки + усе, що внесено після неї.
 * Різниця між фактичною сумою й залишком за записами — незареєстровані транзакції. Вона
 * не зберігається, а рахується щоразу, тому забутий запис, внесений пізніше зі своєю датою,
 * сам зменшує незареєстровані й не чіпає залишку.
 */

type Opening = Pick<Household, 'openingBalance' | 'openingDate'>

/** Місце на осі часу: день і мить створення. Так впорядковані і записи, і звірки. */
export interface Point {
  date: IsoDate
  /** Час у UTC, ISO 8601. */
  createdAt: string
}

const timeOf = (stamp: string): number => {
  const ms = Date.parse(stamp)
  return Number.isNaN(ms) ? 0 : ms
}

/** Найпізніша мить дня: усе, що має цю дату, вже сталося. */
const END_OF_DAY = '9999-12-31T23:59:59.999Z'

/**
 * Чи запис уже був, коли робили звірку: його дата раніша за день звірки,
 * або дата та сама, а створено його не пізніше за звірку.
 */
export function isBeforeCheck(record: Point, check: Point): boolean {
  if (record.date !== check.date) return record.date < check.date
  return timeOf(record.createdAt) <= timeOf(check.createdAt)
}

const signed = (t: Pick<Transaction, 'kind' | 'baseAmount'>) => (t.kind === 'income' ? t.baseAmount : -t.baseAmount)

const counted = (t: Pick<Transaction, 'deleted' | 'date'>, household: Opening) =>
  !t.deleted && !(household.openingDate && t.date < household.openingDate)

/** Чинні звірки за порядком: без видалених і без раніших за початок обліку. */
export function activeChecks(household: Opening, checks: readonly BalanceCheck[]): BalanceCheck[] {
  return checks
    .filter((check) => !check.deleted && !(household.openingDate && check.date < household.openingDate))
    .sort((a, b) =>
      a.date !== b.date
        ? a.date < b.date
          ? -1
          : 1
        : timeOf(a.createdAt) - timeOf(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
}

/** Остання звірка, зроблена не пізніше за `today`. */
export function lastCheck(household: Opening, checks: readonly BalanceCheck[], today: IsoDate): BalanceCheck | null {
  const done = activeChecks(household, checks).filter((check) => check.date <= today)
  return done[done.length - 1] ?? null
}

/**
 * Залишок за записами на мить `point`: сума останньої звірки перед нею плюс усі записи між ними.
 * Якщо звірок перед нею немає — початковий залишок плюс усі записи від `openingDate`.
 */
export function balanceAt(
  household: Opening,
  transactions: readonly Transaction[],
  checks: readonly BalanceCheck[],
  point: Point,
): number {
  const earlier = activeChecks(household, checks).filter((check) => isBeforeCheck(check, point))
  const anchor = earlier[earlier.length - 1]
  let balance = anchor ? anchor.amount : household.openingBalance
  for (const t of transactions) {
    if (!counted(t, household) || !isBeforeCheck(t, point)) continue
    if (anchor && isBeforeCheck(t, anchor)) continue
    balance += signed(t)
  }
  return balance
}

/**
 * Залишок на кінець дня `today`: сума останньої звірки плюс усе, що внесено після неї.
 * Записи й звірки з майбутньою датою не входять.
 */
export function balanceOn(
  household: Opening,
  transactions: readonly Transaction[],
  checks: readonly BalanceCheck[],
  today: IsoDate,
): number {
  return balanceAt(household, transactions, checks, { date: today, createdAt: END_OF_DAY })
}

export interface Unrecorded {
  check: BalanceCheck
  /** Залишок за записами на мить звірки. */
  expected: number
  /** Фактична сума мінус залишок за записами: від'ємна — незареєстровані витрати, додатна — надходження. */
  delta: number
}

/**
 * Незареєстровані транзакції кожної звірки, за порядком звірок:
 * фактична сума − фактична сума попередньої звірки − (надходження − витрати між ними).
 * Для першої звірки замість попередньої береться початковий залишок.
 */
export function unrecorded(
  household: Opening,
  transactions: readonly Transaction[],
  checks: readonly BalanceCheck[],
): Unrecorded[] {
  const ordered = activeChecks(household, checks)
  if (!ordered.length) return []
  // Запис належить до першої звірки, перед якою він уже був.
  const flows = ordered.map(() => 0)
  for (const t of transactions) {
    if (!counted(t, household)) continue
    const index = ordered.findIndex((check) => isBeforeCheck(t, check))
    if (index !== -1) flows[index]! += signed(t)
  }
  let previous = household.openingBalance
  return ordered.map((check, i) => {
    const expected = previous + flows[i]!
    previous = check.amount
    return { check, expected, delta: check.amount - expected }
  })
}

/**
 * Умовний тип незареєстрованих транзакцій. У таблиці типів його немає,
 * і у формі запису він не вибирається.
 */
export const UNRECORDED_CATEGORY_ID = 'virtual.unrecorded'
/** Емодзі звірки й незареєстрованих транзакцій у списках. */
export const UNRECORDED_EMOJI = '⚖️'
const UNRECORDED_PREFIX = 'unrecorded:'

/**
 * Незареєстровані як записи для підсумків і списків: по одному на звірку з ненульовою різницею.
 * У базі їх немає; дата — день звірки, персонажа немає («Спільне»), ритм — змінні.
 */
export function toEntries(items: readonly Unrecorded[], baseCurrency: string): Transaction[] {
  return items
    .filter((item) => item.delta !== 0)
    .map(({ check, delta }) => ({
      id: UNRECORDED_PREFIX + check.id,
      rev: check.rev,
      baseRev: check.baseRev,
      createdAt: check.createdAt,
      updatedAt: check.updatedAt,
      createdBy: check.createdBy,
      updatedBy: check.updatedBy,
      deleted: false,
      date: check.date,
      kind: delta < 0 ? 'expense' : 'income',
      amount: Math.abs(delta),
      currency: baseCurrency,
      baseAmount: Math.abs(delta),
      categoryId: UNRECORDED_CATEGORY_ID,
      rhythm: 'variable',
      memberId: null,
      note: check.note,
      planItemId: null,
      dueDate: null,
      goalId: null,
    }))
}

export function unrecordedEntries(
  household: Opening & Pick<Household, 'baseCurrency'>,
  transactions: readonly Transaction[],
  checks: readonly BalanceCheck[],
): Transaction[] {
  return toEntries(unrecorded(household, transactions, checks), household.baseCurrency)
}

export function isUnrecorded(entry: Pick<Transaction, 'categoryId'>): boolean {
  return entry.categoryId === UNRECORDED_CATEGORY_ID
}

/** Звірка, з якої взято запис про незареєстровані; `null` для звичайного запису. */
export function checkIdOf(entry: Pick<Transaction, 'id'>): string | null {
  return entry.id.startsWith(UNRECORDED_PREFIX) ? entry.id.slice(UNRECORDED_PREFIX.length) : null
}

/**
 * Перша звірка, у якій запис уже враховано; `null`, якщо він пізніший за всі звірки
 * або раніший за початок обліку: такого запису не рахує ні залишок, ні звірка.
 */
export function coveringCheck(household: Opening, checks: readonly BalanceCheck[], record: Point): BalanceCheck | null {
  if (household.openingDate && record.date < household.openingDate) return null
  return activeChecks(household, checks).find((check) => isBeforeCheck(record, check)) ?? null
}

/**
 * Скільки запис додає до залишку на `today`. Нуль, якщо його дата в майбутньому чи до початку
 * обліку або якщо його вже враховано в останній звірці: тоді він змінює незареєстровані, а не залишок.
 */
export function balanceEffect(
  household: Opening,
  checks: readonly BalanceCheck[],
  record: Point & Pick<Transaction, 'kind' | 'baseAmount'>,
  today: IsoDate,
): number {
  if (record.date > today) return 0
  if (household.openingDate && record.date < household.openingDate) return 0
  const last = lastCheck(household, checks, today)
  if (last && isBeforeCheck(record, last)) return 0
  return signed(record)
}
