import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { beforeEach, describe, expect, it } from 'vitest'
import { DB_VERSION, FinanceDb, db, getLocal, setLocal, type LocalSetting, type Snapshot } from '../db/db'
import { balanceOn, unrecorded } from '../lib/balance'
import { SEED_REV, presetKeys } from '../lib/categories'
import { addDays, isoOf } from '../lib/date'
import { FORMAT_VERSION, buildLegacyExport, parseExport } from '../lib/exchange'
import { generateFakeData } from '../lib/fakeData'
import { forecast, type ForecastInput } from '../lib/forecast'
import { buildGoalIndex, goalStates } from '../lib/goals'
import { sortMembers } from '../lib/members'
import { acceptAll, type MergeChoice, type MergePlan } from '../lib/merge'
import { HOUSEHOLD_ID, SCENARIO_ITEMS_MAX, TABLE_NAMES, alive, budgetId, occurrenceId, type Tables } from '../lib/model'
import { FIRST_MONTH, addMonths, budgetMonthOf, budgetMonthStart, normalizeMonthStarts, setMonthStart } from '../lib/month'
import { buildPlanIndex } from '../lib/plan'
import { normalizeReserveFund, reserveFor, setReserveFund } from '../lib/reserve'
import { runScenario } from '../lib/scenario'
import {
  MAX_IMPORT_BYTES,
  MergeBlockedError,
  checkImport,
  checkImportFile,
  getSnapshotTime,
  hasData,
  mergeFromFile,
  prepareExport,
  previewImport,
  readTables,
  restoreFromFile,
  undoLastImport,
} from './exchange'
import { checkMigration } from './migration'
import { chooseMe, createMe, startFresh, type FreshStart } from './onboarding'
import {
  CheckBeforeOpeningError,
  NoRateError,
  ScenarioAppliedError,
  addRate,
  deleteBalanceCheck,
  deleteGoal,
  deleteGoalEntry,
  deletePlanItem,
  deleteRate,
  deleteScenario,
  deleteTransaction,
  moveCategory,
  removeCategory,
  removeMember,
  removeScenarioItem,
  restoreCategory,
  restoreMember,
  saveBalanceCheck,
  saveBudget,
  saveCategory,
  saveGoal,
  saveGoalEntry,
  saveMember,
  saveOccurrence,
  savePlanItem,
  saveScenario,
  saveScenarioItem,
  saveTransaction,
  setGoalClosed,
  setPlanItemActive,
  setPlanItemEnd,
  transferScenario,
  updateHousehold,
  type GoalInput,
  type PlanItemInput,
  type ScenarioItemInput,
  type TransactionInput,
} from './store'

type PlanItemRow = Tables['planItems'][number]

const fresh: FreshStart = {
  me: { name: ' Адам ', kind: 'adult', emoji: '🧔', color: '#0f766e' },
  others: [
    { name: 'Єва', kind: 'adult', emoji: '👩', color: '#db2777' },
    { name: 'Мурчик', kind: 'pet', emoji: '🐱', color: '#ea580c' },
    { name: '   ', kind: 'child', emoji: '🧒', color: '#2563eb' },
  ],
  baseCurrency: 'HUF',
  monthStartDay: 10,
  openingBalance: 250_000,
  openingDate: '2026-12-01',
  reserveFund: 0,
}

type TablesV5 = Omit<Tables, 'planItems'> & { planItems: Omit<PlanItemRow, 'loan'>[] }

/** Таблиці такими, якими вони були у форматі 5 і в базі версії 6: планові платежі ще не мають поля кредиту. */
function toV5(tables: Tables): TablesV5 {
  return { ...tables, planItems: tables.planItems.map(({ loan: _loan, ...item }) => item) }
}

/** Планові платежі старої бази такими, якими їх бачить ця версія: жоден не є кредитом із графіком. */
const withoutLoan = (rows: readonly PlanItemRow[]): PlanItemRow[] => rows.map((item) => ({ ...item, loan: null }))

/** Таблиці такими, якими вони були у форматі 4 і в базі версії 5: ще й без сценаріїв «Що якби». */
function toV4(tables: Tables): Omit<TablesV5, 'scenarios'> {
  const { scenarios: _scenarios, ...rest } = toV5(tables)
  return rest
}

/** Таблиці такими, якими вони були у форматі 3 і в базі версії 4: ще й без зборів, записи ще не знають про збір. */
function toV3(tables: Tables): Record<string, unknown[]> {
  const { goals: _goals, goalEntries: _entries, transactions, ...rest } = toV4(tables)
  return { ...rest, transactions: transactions.map(({ goalId: _goal, ...t }) => t) }
}

/** Таблиці такими, якими вони були у форматі 2 і в базі версії 3: ще й без плану й лімітів, записи не позначені платежами. */
function toV2(tables: Tables): Record<string, unknown[]> {
  const { planItems: _items, occurrences: _occurrences, budgets: _budgets, transactions, ...rest } = toV3(tables)
  return { ...rest, transactions: transactions!.map((t) => ({ ...(t as object), planItemId: null, dueDate: null })) }
}

/** Таблиці такими, якими вони були у форматі 1 і в базі версії 2: ще й без звірок і без резервного фонду. */
function toV1(tables: Tables): Record<string, unknown[]> {
  const { balanceChecks: _checks, household, ...rest } = toV2(tables)
  return { ...rest, household: (household as Tables['household']).map(({ reserveFund: _fund, ...row }) => row) }
}

const expense = (over: Partial<TransactionInput> = {}): TransactionInput => ({
  date: '2026-12-05',
  kind: 'expense',
  amount: 12_500,
  currency: 'HUF',
  categoryId: 'preset.expense.food.groceries',
  rhythm: 'variable',
  memberId: null,
  note: '',
  ...over,
})

/** Порожня база, як на новому телефоні. */
async function wipe() {
  await db.delete()
  await db.open()
}

beforeEach(wipe)

describe('перший запуск', () => {
  it('персонажі стоять у списках так, як їх вводили, і я перший', async () => {
    const names = ['Борис', 'Анна', 'Дарина', 'Віктор', 'Ганна']
    await startFresh({
      ...fresh,
      me: { ...fresh.me, name: 'Яна' },
      others: names.map((name) => ({ name, kind: 'adult' as const, emoji: '🧑', color: '#2563eb' })),
    })
    expect(sortMembers(await db.members.toArray()).map((m) => m.name)).toEqual(['Яна', ...names])
  })

  it('створює мене, сім\'ю, налаштування й початкові типи', async () => {
    expect(await hasData()).toBe(false)
    await startFresh(fresh)
    expect(await hasData()).toBe(true)

    const meId = await getLocal<string>('memberId')
    const members = await db.members.toArray()
    expect(new Set(members.map((m) => m.name))).toEqual(new Set(['Адам', 'Єва', 'Мурчик']))
    const me = members.find((m) => m.id === meId)!
    expect(me.name).toBe('Адам')
    for (const m of members) expect(m.createdBy).toBe(meId)

    const household = (await db.household.get(HOUSEHOLD_ID))!
    expect(household.baseCurrency).toBe('HUF')
    expect(household.currencies).toEqual(['HUF'])
    expect(household.openingBalance).toBe(250_000)
    expect(household.openingDate).toBe('2026-12-01')
    expect(household.monthStarts).toEqual([{ fromMonth: '1970-01', day: 10 }])

    const categories = await db.categories.toArray()
    expect(categories).toHaveLength(presetKeys().length)
    expect(categories.every((c) => c.rev === SEED_REV)).toBe(true)
  })

  it('список валют починається лише з базової', async () => {
    await startFresh({ ...fresh, baseCurrency: 'EUR' })
    expect((await db.household.get(HOUSEHOLD_ID))!.currencies).toEqual(['EUR'])
  })

  it('без резервного фонду правил немає; із фондом він діє від початку', async () => {
    await startFresh(fresh)
    expect((await db.household.get(HOUSEHOLD_ID))!.reserveFund).toEqual([])
    await wipe()
    await startFresh({ ...fresh, reserveFund: 500_000 })
    const household = (await db.household.get(HOUSEHOLD_ID))!
    expect(household.reserveFund).toEqual([{ fromMonth: '1970-01', amount: 500_000 }])
    expect(reserveFor('2026-12', household.reserveFund)).toBe(500_000)
    await wipe()
    await expect(startFresh({ ...fresh, reserveFund: -1 })).rejects.toThrow()
    expect(await hasData()).toBe(false)
  })

  it('не запускається вдруге поверх наявних даних', async () => {
    await startFresh(fresh)
    await expect(startFresh(fresh)).rejects.toThrow('already set up')
    expect(await db.members.count()).toBe(3)
  })
})

describe('записи', () => {
  beforeEach(() => startFresh(fresh))

  it('зберігає запис із позначкою «хто вніс»', async () => {
    const meId = await getLocal<string>('memberId')
    const id = await saveTransaction(expense({ note: '  Lidl  ' }))
    const t = (await db.transactions.get(id))!
    expect(t.amount).toBe(12_500)
    expect(t.baseAmount).toBe(12_500)
    expect(t.note).toBe('Lidl')
    expect(t.createdBy).toBe(meId)
    expect(t.updatedBy).toBe(meId)
    expect(t.baseRev).toBeNull()
    expect(t.deleted).toBe(false)
  })

  it('правку з іншого телефона видно в «хто змінив», автор лишається', async () => {
    const meId = await getLocal<string>('memberId')
    const id = await saveTransaction(expense())
    const eve = (await db.members.toArray()).find((m) => m.name === 'Єва')!
    await chooseMe(eve.id)
    await saveTransaction(expense({ note: 'ринок' }), id)
    const t = (await db.transactions.get(id))!
    expect(t.createdBy).toBe(meId)
    expect(t.updatedBy).toBe(eve.id)
  })

  it('без курсу іншу валюту зберегти не можна', async () => {
    await expect(saveTransaction(expense({ currency: 'EUR', amount: 2500 }))).rejects.toBeInstanceOf(NoRateError)
    expect(await db.transactions.count()).toBe(0)
  })

  it('фіксує суму в базовій валюті за курсом на дату запису', async () => {
    await addRate('EUR', '2026-01-01', '380')
    await addRate('EUR', '2026-12-01', '395,5')
    const old = await saveTransaction(expense({ currency: 'EUR', amount: 2500, date: '2026-06-10' }))
    const now = await saveTransaction(expense({ currency: 'EUR', amount: 2500 }))
    expect((await db.transactions.get(old))!.baseAmount).toBe(9500)
    expect((await db.transactions.get(now))!.baseAmount).toBe(9888)
  })

  it('історія не перераховується: новий курс не чіпає збережені записи', async () => {
    await addRate('EUR', '2026-01-01', '380')
    const id = await saveTransaction(expense({ currency: 'EUR', amount: 2500 }))
    await addRate('EUR', '2026-11-01', '400')
    await saveTransaction(expense({ currency: 'EUR', amount: 2500, note: 'лише примітка' }), id)
    expect((await db.transactions.get(id))!.baseAmount).toBe(9500)
    // Зміна суми — це вже нова сума: береться курс, чинний на дату запису.
    await saveTransaction(expense({ currency: 'EUR', amount: 3000, note: 'лише примітка' }), id)
    expect((await db.transactions.get(id))!.baseAmount).toBe(12000)
  })

  it('явний перерахунок бере чинний курс для тих самих суми й дати', async () => {
    const wrong = await addRate('EUR', '2026-01-01', '3800')
    const id = await saveTransaction(expense({ currency: 'EUR', amount: 2500 }))
    expect((await db.transactions.get(id))!.baseAmount).toBe(95000)
    // Помилку в курсі виправлено: запис лишається зі старою сумою, доки не попросять перерахувати.
    await deleteRate(wrong)
    await addRate('EUR', '2026-01-01', '380')
    await saveTransaction(expense({ currency: 'EUR', amount: 2500 }), id)
    expect((await db.transactions.get(id))!.baseAmount).toBe(95000)
    await saveTransaction(expense({ currency: 'EUR', amount: 2500 }), id, { recalculate: true })
    expect((await db.transactions.get(id))!.baseAmount).toBe(9500)
  })

  it('запис із зафіксованою сумою можна правити й без курсу', async () => {
    const rate = await addRate('EUR', '2026-01-01', '380')
    const id = await saveTransaction(expense({ currency: 'EUR', amount: 2500 }))
    await deleteRate(rate)
    await saveTransaction(expense({ currency: 'EUR', amount: 2500, note: 'корм' }), id)
    const saved = (await db.transactions.get(id))!
    expect(saved.note).toBe('корм')
    expect(saved.baseAmount).toBe(9500)
    await expect(saveTransaction(expense({ currency: 'EUR', amount: 2500 }), id, { recalculate: true })).rejects.toBeInstanceOf(NoRateError)
  })

  it('порожня правка не змінює версію', async () => {
    const id = await saveTransaction(expense())
    const before = (await db.transactions.get(id))!
    await saveTransaction(expense(), id)
    expect((await db.transactions.get(id))!.rev).toBe(before.rev)
  })

  it('видалення лишає запис із позначкою', async () => {
    const id = await saveTransaction(expense())
    await deleteTransaction(id)
    const t = (await db.transactions.get(id))!
    expect(t.deleted).toBe(true)
    expect(t.amount).toBe(12_500)
  })

  it('не пропускає в базу неправильний запис', async () => {
    await expect(saveTransaction(expense({ amount: 0 }))).rejects.toThrow()
    await expect(saveTransaction(expense({ amount: 10.5 }))).rejects.toThrow()
    await expect(saveTransaction(expense({ date: '2026-02-30' }))).rejects.toThrow()
    await expect(saveTransaction(expense({ note: 'x'.repeat(501) }))).rejects.toThrow()
    expect(await db.transactions.count()).toBe(0)
  })

  it('видалений курс перестає діяти', async () => {
    await addRate('EUR', '2026-01-01', '380')
    const wrong = await addRate('EUR', '2026-12-01', '3955')
    await deleteRate(wrong)
    const id = await saveTransaction(expense({ currency: 'EUR', amount: 100 }))
    expect((await db.transactions.get(id))!.baseAmount).toBe(380)
    await expect(addRate('EUR', '2026-12-01', 'нуль')).rejects.toThrow('invalid rate')
  })
})

describe('персонажі', () => {
  beforeEach(() => startFresh(fresh))

  it('додає й перейменовує', async () => {
    const id = await saveMember({ name: 'Марко', kind: 'child', emoji: '👦', color: '#2563eb' })
    await saveMember({ name: 'Марко-молодший', kind: 'child', emoji: '👦', color: '#2563eb' }, id)
    expect((await db.members.get(id))!.name).toBe('Марко-молодший')
    await expect(saveMember({ name: '  ', kind: 'child', emoji: '', color: '#2563eb' })).rejects.toThrow()
  })

  it('без записів видаляється, із записами — в архів і назад', async () => {
    const members = await db.members.toArray()
    const cat = members.find((m) => m.name === 'Мурчик')!
    const eve = members.find((m) => m.name === 'Єва')!
    await saveTransaction(expense({ categoryId: 'preset.expense.pets.petfood', memberId: cat.id }))

    expect(await removeMember(eve.id)).toBe('remove')
    expect((await db.members.get(eve.id))!.deleted).toBe(true)

    expect(await removeMember(cat.id)).toBe('archive')
    const archived = (await db.members.get(cat.id))!
    expect(archived.archived).toBe(true)
    expect(archived.deleted).toBe(false)

    await restoreMember(cat.id)
    expect((await db.members.get(cat.id))!.archived).toBe(false)
  })

  it('автор записів теж лишається в архіві, щоб було видно, хто вніс', async () => {
    const eve = (await db.members.toArray()).find((m) => m.name === 'Єва')!
    const adamId = (await getLocal<string>('memberId'))!
    await chooseMe(eve.id)
    await saveTransaction(expense())
    await chooseMe(adamId)
    expect(await removeMember(eve.id)).toBe('archive')
  })

  it('прибраний персонаж зникає з типів, де був за замовчуванням', async () => {
    const cat = (await db.members.toArray()).find((m) => m.name === 'Мурчик')!
    const petfood = (await db.categories.get('preset.expense.pets.petfood'))!
    await saveCategory({ ...petfood, defaultMemberId: cat.id }, petfood.id)
    await removeMember(cat.id)
    expect((await db.categories.get(petfood.id))!.defaultMemberId).toBeNull()
  })

  it('другий телефон додає себе', async () => {
    const id = await createMe({ name: 'Єва-2', kind: 'adult', emoji: '👩', color: '#7c3aed' })
    expect(await getLocal('memberId')).toBe(id)
    expect((await db.members.get(id))!.createdBy).toBe(id)
  })
})

describe('типи надходжень і витрат', () => {
  beforeEach(() => startFresh(fresh))

  const input = (over = {}) => ({
    name: 'Спорт',
    emoji: '🏃',
    kind: 'expense' as const,
    parentId: null,
    defaultRhythm: 'variable' as const,
    defaultMemberId: null,
    ...over,
  })

  it('додає тип у кінець і підтип під ним', async () => {
    const id = await saveCategory(input())
    const sub = await saveCategory(input({ name: 'Басейн', parentId: id }))
    const top = (await db.categories.get(id))!
    expect(top.order).toBe(120)
    expect(top.presetKey).toBeNull()
    expect((await db.categories.get(sub))!.parentId).toBe(id)
    expect((await db.categories.get(sub))!.order).toBe(10)
  })

  it('перейменований початковий тип зберігає ключ, а порожня назва повертає переклад', async () => {
    const food = (await db.categories.get('preset.expense.food'))!
    await saveCategory({ ...food, name: 'Харчі' }, food.id)
    expect((await db.categories.get(food.id))!.name).toBe('Харчі')
    expect((await db.categories.get(food.id))!.presetKey).toBe('expense.food')
    expect((await db.categories.get(food.id))!.rev).not.toBe(SEED_REV)
    await saveCategory({ ...food, name: '  ' }, food.id)
    expect((await db.categories.get(food.id))!.name).toBeNull()
  })

  it('власний тип без назви не зберігається', async () => {
    await expect(saveCategory(input({ name: ' ' }))).rejects.toThrow('category name is required')
  })

  it('тримає два рівні й один вид', async () => {
    await expect(saveCategory(input({ parentId: 'preset.expense.food.cafe' }))).rejects.toThrow('invalid parent')
    await expect(saveCategory(input({ parentId: 'preset.income.salary' }))).rejects.toThrow('invalid parent')
    const food = (await db.categories.get('preset.expense.food'))!
    await expect(saveCategory({ ...food, parentId: 'preset.expense.car' }, food.id)).rejects.toThrow('subcategories')
  })

  it('переносить підтип під інший тип, записи не змінюються', async () => {
    const txId = await saveTransaction(expense({ categoryId: 'preset.expense.food.cafe' }))
    const cafe = (await db.categories.get('preset.expense.food.cafe'))!
    await saveCategory({ ...cafe, parentId: 'preset.expense.leisure' }, cafe.id)
    const moved = (await db.categories.get(cafe.id))!
    expect(moved.parentId).toBe('preset.expense.leisure')
    expect(moved.order).toBe(10)
    expect((await db.transactions.get(txId))!.categoryId).toBe(cafe.id)
  })

  it('прибирає: без записів — видалення, із записами — архів; повертає з архіву', async () => {
    await saveTransaction(expense({ categoryId: 'preset.expense.food.cafe' }))
    expect(await removeCategory('preset.expense.clothes')).toEqual({ remove: ['preset.expense.clothes'], archive: [] })
    expect((await db.categories.get('preset.expense.clothes'))!.deleted).toBe(true)

    const plan = await removeCategory('preset.expense.food')
    expect(plan.archive.sort()).toEqual(['preset.expense.food', 'preset.expense.food.cafe'])
    expect(plan.remove).toEqual(['preset.expense.food.groceries'])
    expect((await db.categories.get('preset.expense.food'))!.archived).toBe(true)
    expect((await db.categories.get('preset.expense.food.groceries'))!.deleted).toBe(true)

    await restoreCategory('preset.expense.food.cafe')
    expect((await db.categories.get('preset.expense.food.cafe'))!.archived).toBe(false)
    expect((await db.categories.get('preset.expense.food'))!.archived).toBe(false)
  })

  it('пересуває тип серед сусідів', async () => {
    await moveCategory('preset.expense.food', -1)
    const food = (await db.categories.get('preset.expense.food'))!
    const housing = (await db.categories.get('preset.expense.housing'))!
    expect(food.order).toBeLessThan(housing.order)
    expect(food.rev).not.toBe(SEED_REV)
    const loans = (await db.categories.get('preset.expense.loans'))!
    expect(loans.rev).toBe(SEED_REV)
  })
})

describe('спільні налаштування', () => {
  beforeEach(() => startFresh(fresh))

  it('змінює залишок, дату й список валют; базова валюта завжди перша', async () => {
    await updateHousehold({ openingBalance: 1_000_000, openingDate: '2026-11-01', currencies: ['USD', 'EUR', 'USD'] })
    const household = (await db.household.get(HOUSEHOLD_ID))!
    expect(household.openingBalance).toBe(1_000_000)
    expect(household.openingDate).toBe('2026-11-01')
    expect(household.currencies).toEqual(['HUF', 'USD', 'EUR'])
    expect(household.baseCurrency).toBe('HUF')
  })

  it('зберігає правило початку бюджетного місяця з вибраного місяця', async () => {
    const household = (await db.household.get(HOUSEHOLD_ID))!
    await updateHousehold({ monthStarts: setMonthStart(household.monthStarts, '2027-01', 1) })
    expect((await db.household.get(HOUSEHOLD_ID))!.monthStarts).toEqual([
      { fromMonth: '1970-01', day: 10 },
      { fromMonth: '2027-01', day: 1 },
    ])
    await expect(updateHousehold({ monthStarts: [{ fromMonth: '2027-01', day: 31 }] })).rejects.toThrow()
  })
})

describe('резервний фонд', () => {
  beforeEach(() => startFresh({ ...fresh, reserveFund: 500_000 }))

  it('нова сума діє з вибраного місяця, попередня лишається для минулих', async () => {
    const before = (await db.household.get(HOUSEHOLD_ID))!
    await updateHousehold({ reserveFund: setReserveFund(before.reserveFund, '2026-12', 600_000) })
    const after = (await db.household.get(HOUSEHOLD_ID))!
    expect(after.reserveFund).toEqual([
      { fromMonth: '1970-01', amount: 500_000 },
      { fromMonth: '2026-12', amount: 600_000 },
    ])
    expect(after.rev).not.toBe(before.rev)
    expect(reserveFor('2026-11', after.reserveFund)).toBe(500_000)
    expect(reserveFor('2026-12', after.reserveFund)).toBe(600_000)
  })

  it('нуль вимикає фонд із вибраного місяця', async () => {
    const before = (await db.household.get(HOUSEHOLD_ID))!
    await updateHousehold({ reserveFund: setReserveFund(before.reserveFund, '2026-12', 0) })
    expect(reserveFor('2026-12', (await db.household.get(HOUSEHOLD_ID))!.reserveFund)).toBe(0)
  })

  it('неправильне правило в базу не потрапляє', async () => {
    await expect(updateHousehold({ reserveFund: [{ fromMonth: '2026-12', amount: -5 }] })).rejects.toThrow()
    await expect(updateHousehold({ reserveFund: [{ fromMonth: 'грудень', amount: 5 }] })).rejects.toThrow()
    expect((await db.household.get(HOUSEHOLD_ID))!.reserveFund).toEqual([{ fromMonth: '1970-01', amount: 500_000 }])
  })
})

describe('звірка залишку', () => {
  const today = isoOf(new Date())
  beforeEach(async () => {
    await startFresh({ ...fresh, openingBalance: 1_000_000, openingDate: null })
    await saveTransaction(expense({ date: today, amount: 250_000 }))
    await saveTransaction(expense({ date: today, kind: 'income', amount: 500_000, categoryId: 'preset.income.salary' }))
  })

  const state = async () => {
    const household = (await db.household.get(HOUSEHOLD_ID))!
    const transactions = await db.transactions.toArray()
    const checks = await db.balanceChecks.toArray()
    return {
      checks,
      balance: balanceOn(household, transactions, checks, today),
      deltas: unrecorded(household, transactions, checks).map((item) => item.delta),
    }
  }

  it('нова звірка: сьогоднішня дата, «хто вніс», залишок стає фактичним', async () => {
    expect((await state()).balance).toBe(1_250_000)
    const id = await saveBalanceCheck({ amount: 1_234_567, note: '  готівка  ' })
    const check = (await db.balanceChecks.get(id))!
    expect(check).toMatchObject({ date: today, amount: 1_234_567, note: 'готівка', deleted: false, baseRev: null })
    expect(check.createdBy).toBe(await getLocal('memberId'))
    expect(Date.parse(check.createdAt)).toBeLessThanOrEqual(Date.now())
    expect(await state()).toMatchObject({ balance: 1_234_567, deltas: [-15_433] })
  })

  it('запис, внесений після звірки, змінює залишок; забутий, із минулою датою, — лише незареєстровані', async () => {
    await saveBalanceCheck({ amount: 1_234_567, note: '' })
    await new Promise((r) => setTimeout(r, 5))
    await saveTransaction(expense({ date: today, amount: 2_000 }))
    expect(await state()).toMatchObject({ balance: 1_232_567, deltas: [-15_433] })
    const yesterday = isoOf(new Date(Date.now() - 86_400_000))
    await saveTransaction(expense({ date: yesterday, amount: 10_000 }))
    expect(await state()).toMatchObject({ balance: 1_232_567, deltas: [-5_433] })
  })

  it('правка змінює суму й примітку, мить звірки лишається', async () => {
    const id = await saveBalanceCheck({ amount: 1_234_567, note: '' })
    const before = (await db.balanceChecks.get(id))!
    await new Promise((r) => setTimeout(r, 5))
    await saveBalanceCheck({ amount: 1_240_000, note: 'перерахували' }, id)
    const after = (await db.balanceChecks.get(id))!
    expect(after).toMatchObject({ amount: 1_240_000, note: 'перерахували', date: before.date, createdAt: before.createdAt })
    expect(after.rev).not.toBe(before.rev)
    expect(after.updatedAt > before.updatedAt).toBe(true)
    expect(await state()).toMatchObject({ balance: 1_240_000, deltas: [-10_000] })
  })

  it('від\'ємна фактична сума теж зберігається, дробова — ні', async () => {
    await saveBalanceCheck({ amount: -50_000, note: '' })
    expect((await state()).balance).toBe(-50_000)
    await expect(saveBalanceCheck({ amount: 10.5, note: '' })).rejects.toThrow()
    await expect(saveBalanceCheck({ amount: 1, note: 'x'.repeat(501) })).rejects.toThrow()
    expect((await state()).checks).toHaveLength(1)
  })

  it('видалення лишає звірку з позначкою, залишок знову рахується за записами', async () => {
    const id = await saveBalanceCheck({ amount: 1_234_567, note: '' })
    await deleteBalanceCheck(id)
    expect((await db.balanceChecks.get(id))!.deleted).toBe(true)
    expect(await state()).toMatchObject({ balance: 1_250_000, deltas: [] })
    await deleteBalanceCheck('немає такої')
  })

  it('невідому звірку правити не можна', async () => {
    await expect(saveBalanceCheck({ amount: 1, note: '' }, 'немає такої')).rejects.toThrow(/not found/)
  })

  it('поки облік не почався, звірити не можна', async () => {
    await updateHousehold({ openingDate: '2999-01-01' })
    await expect(saveBalanceCheck({ amount: 1, note: '' })).rejects.toThrow(CheckBeforeOpeningError)
    expect(await db.balanceChecks.count()).toBe(0)
  })
})

describe('експорт і відновлення', () => {
  /** Телефон А з вигаданими даними за три місяці й видаленим записом. */
  async function phoneA() {
    const fake = generateFakeData({ today: '2026-12-05', months: 3 })
    for (const name of TABLE_NAMES) {
      await (db[name] as { bulkPut: (rows: unknown[]) => Promise<unknown> }).bulkPut(fake.tables[name])
    }
    await setLocal('memberId', fake.meId)
    await setLocal('deviceId', 'device-a')
    const id = await saveTransaction(expense({ note: 'видалений' }))
    await deleteTransaction(id)
    return fake
  }

  it('файл містить усе, зокрема видалені записи, і проходить перевірку', async () => {
    const fake = await phoneA()
    const prepared = await prepareExport('0.2.0')
    expect(prepared.name).toMatch(/^finance-\d{4}-\d\d-\d\d-\d{4}-Адам\.json$/)
    const parsed = parseExport(prepared.text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.file.deviceId).toBe('device-a')
    expect(parsed.file.memberId).toBe(fake.meId)
    expect(parsed.file.tables.transactions).toHaveLength(fake.tables.transactions.length + 1)
    expect(parsed.file.tables.transactions.filter((t) => t.deleted)).toHaveLength(1)
  })

  it('експорт з одного телефона відновлюється на другому без втрат', async () => {
    await phoneA()
    const before = await readTables()
    const prepared = await prepareExport('0.2.0')

    await wipe()
    await setLocal('deviceId', 'device-b')
    const check = await checkImport(prepared.text)
    expect(check.ok).toBe(true)
    if (!check.ok) return
    await restoreFromFile(check.file)

    const sort = (rows: readonly { id: string; rev: string }[]) => [...rows].sort((a, b) => (a.id < b.id ? -1 : 1))
    const after = await readTables()
    for (const name of TABLE_NAMES) expect(sort(after[name])).toEqual(sort(before[name]))
    // Порожня база: знімка немає, «хто я» ще не вибрано — телефон спитає.
    expect(await getSnapshotTime()).toBeNull()
    expect(await getLocal('memberId')).toBeUndefined()
    expect(await getLocal('importHistory')).toEqual({ 'device-a': prepared.exportedAt })

    // Інший учасник, ніж автор файлу: це другий телефон, усі записи прийнято з файлу.
    await createMe({ name: 'Єва', kind: 'adult', emoji: '👩', color: '#db2777' })
    const settled = await readTables()
    for (const name of TABLE_NAMES) {
      const known = sort(settled[name]).filter((r) => before[name].some((b) => b.id === r.id))
      expect(known).toEqual(sort(before[name]).map((r) => ({ ...r, baseRev: r.rev })))
    }
  })

  it('новий телефон: вибір «хто я» вирішує, чия це була копія', async () => {
    const fake = await phoneA()
    // Запис, який А змінив після останнього обміну: спільною лишається стара версія.
    const edited = fake.tables.transactions[0]!
    await db.transactions.put({ ...edited, baseRev: edited.rev })
    await saveTransaction({ ...expense(), date: edited.date, amount: edited.amount + 1, currency: 'HUF', categoryId: edited.categoryId }, edited.id)
    const prepared = await prepareExport('0.4.0')
    const check = await checkImport(prepared.text)
    if (!check.ok) throw new Error('expected ok')
    const inFile = check.file.tables.transactions.find((t) => t.id === edited.id)!
    expect(inFile.baseRev).toBe(edited.rev)
    expect(inFile.rev).not.toBe(edited.rev)
    const eve = fake.tables.members.find((m) => m.name === 'Єва')!.id

    // Другий телефон: файл чужий, усі записи прийнято — baseRev дорівнює rev.
    await wipe()
    await setLocal('deviceId', 'device-b')
    await restoreFromFile(check.file)
    expect(await getLocal('restoredFrom')).toBe(fake.meId)
    expect((await db.transactions.get(edited.id))!.baseRev).toBe(edited.rev)
    await chooseMe(eve)
    expect(await getLocal('restoredFrom')).toBeUndefined()
    for (const name of TABLE_NAMES) for (const r of (await readTables())[name]) expect(r.baseRev, `${name}/${r.id}`).toBe(r.rev)

    // Той самий учасник на новому телефоні: це власна копія, baseRev лишаються як у файлі.
    await wipe()
    await setLocal('deviceId', 'device-a-new')
    await restoreFromFile(check.file)
    await chooseMe(fake.meId)
    expect(await getLocal('restoredFrom')).toBeUndefined()
    expect(await readTables()).toEqual(check.file.tables)

    // «Мене немає в списку» — теж другий телефон.
    await wipe()
    await restoreFromFile(check.file)
    const me = await createMe({ name: 'Гість', kind: 'adult', emoji: '🧑', color: '#2563eb' })
    expect(await getLocal('restoredFrom')).toBeUndefined()
    expect((await db.transactions.get(edited.id))!.baseRev).toBe(inFile.rev)
    expect((await db.members.get(me))!.baseRev).toBeNull()
  })

  it('старіший файл із того самого телефона не зливається, але відновити з нього можна', async () => {
    await phoneA()
    const older = await prepareExport('0.2.0')
    await new Promise((r) => setTimeout(r, 5))
    const newer = await prepareExport('0.2.0')
    await wipe()
    await setLocal('deviceId', 'device-b')
    const first = await checkImport(newer.text)
    const stale = await checkImport(older.text)
    if (!first.ok || !stale.ok) throw new Error('expected ok')
    await restoreFromFile(first.file)
    await createMe({ name: 'Єва', kind: 'adult', emoji: '👩', color: '#db2777' })

    expect(await previewImport(stale.file)).toMatchObject({ mode: 'stale', plan: null, lastImportedAt: newer.exportedAt })
    await expect(mergeFromFile(stale.file, {})).rejects.toBeInstanceOf(MergeBlockedError)
    // Той самий файл можна імпортувати ще раз: він не старіший за себе.
    expect((await previewImport(first.file)).mode).toBe('merge')

    await restoreFromFile(stale.file)
    expect(await getLocal('importHistory')).toEqual({ 'device-a': older.exportedAt })
    expect((await previewImport(first.file)).mode).toBe('merge')
  })

  it('відновлення поверх наявних даних робить знімок і скасовується', async () => {
    await phoneA()
    const prepared = await prepareExport('0.2.0')

    await wipe()
    await startFresh(fresh)
    const mine = await saveTransaction(expense({ note: 'моє' }))
    const meId = await getLocal<string>('memberId')
    const before = await readTables()

    const check = await checkImport(prepared.text)
    if (!check.ok) throw new Error('expected ok')
    await restoreFromFile(check.file)
    expect(await db.transactions.get(mine)).toBeUndefined()
    expect(await getLocal('memberId')).toBeUndefined()
    expect(await getSnapshotTime()).not.toBeNull()

    expect(await undoLastImport()).toBe(true)
    expect(await readTables()).toEqual(before)
    expect(await getLocal('memberId')).toBe(meId)
    expect(await getLocal('importHistory')).toEqual({})
    expect(await getSnapshotTime()).toBeNull()
    expect(await undoLastImport()).toBe(false)
  })

  it('власна копія: «хто я» лишається, записи повертаються такими, як у файлі', async () => {
    const fake = await phoneA()
    const prepared = await prepareExport('0.2.0')
    const before = await readTables()
    await saveTransaction(expense({ note: 'після копії' }))
    const check = await checkImport(prepared.text)
    if (!check.ok) throw new Error('expected ok')
    expect(await previewImport(check.file)).toMatchObject({ mode: 'own', plan: null })
    await expect(mergeFromFile(check.file, {})).rejects.toBeInstanceOf(MergeBlockedError)
    await restoreFromFile(check.file)
    expect(await getLocal('memberId')).toBe(fake.meId)
    expect((await db.transactions.toArray()).some((t) => t.note === 'після копії')).toBe(false)
    // baseRev не чіпається: другий телефон цих версій міг і не бачити.
    expect(await readTables()).toEqual(before)
    expect(before.transactions.every((t) => t.baseRev === null)).toBe(true)
  })

  it('власну копію впізнає й за учасником: після перевстановлення телефон має новий deviceId', async () => {
    await phoneA()
    const prepared = await prepareExport('0.2.0')
    const check = await checkImport(prepared.text)
    if (!check.ok) throw new Error('expected ok')
    await setLocal('deviceId', 'device-a-reinstalled')
    expect((await previewImport(check.file)).mode).toBe('own')
  })

  it('файл формату 1 відновлюється: звірок і резервного фонду в ньому ще немає', async () => {
    const fake = generateFakeData({ today: '2026-12-05', months: 3 })
    const old = buildLegacyExport(toV1(fake.tables), 1, {
      appVersion: '0.2.1',
      exportedAt: '2026-12-05T12:00:00.000Z',
      deviceId: 'device-a',
      memberId: fake.meId,
    })
    const check = await checkImport(JSON.stringify(old))
    expect(check.ok).toBe(true)
    if (!check.ok) return
    expect(check.file.formatVersion).toBe(FORMAT_VERSION)
    await restoreFromFile(check.file)
    const after = await readTables()
    expect(after.balanceChecks).toEqual([])
    expect(after.household[0]!.reserveFund).toEqual([])
    expect(after.transactions).toHaveLength(fake.tables.transactions.length)
    expect(after.household[0]!.rev).toBe(fake.tables.household[0]!.rev)
    // Після відновлення можна одразу звіряти залишок і задавати фонд.
    await chooseMe(fake.meId)
    await updateHousehold({ reserveFund: setReserveFund(after.household[0]!.reserveFund, '2026-12', 400_000) })
    await saveBalanceCheck({ amount: 1_000_000, note: '' })
    expect((await prepareExport('0.3.0')).text).toContain(`"formatVersion":${FORMAT_VERSION}`)
  })

  it('звірки й резервний фонд ідуть у файл і повертаються з нього', async () => {
    const fake = await phoneA()
    expect(fake.tables.balanceChecks).toHaveLength(1)
    const extra = await saveBalanceCheck({ amount: 123_456, note: 'видалена' })
    await deleteBalanceCheck(extra)
    const prepared = await prepareExport('0.3.0')
    await wipe()
    const check = await checkImport(prepared.text)
    if (!check.ok) throw new Error('expected ok')
    await restoreFromFile(check.file)
    const after = await readTables()
    expect(after.balanceChecks).toHaveLength(2)
    expect(after.balanceChecks.find((c) => c.id === extra)).toMatchObject({ deleted: true, amount: 123_456 })
    expect(after.household[0]!.reserveFund).toEqual(fake.tables.household[0]!.reserveFund)
  })

  it('пошкоджений файл нічого не змінює', async () => {
    await phoneA()
    const before = await readTables()
    const check = await checkImport('{"format":"finance.way1ong.eu","formatVersion":1}')
    expect(check.ok).toBe(false)
    expect(await readTables()).toEqual(before)
  })

  it('вибраний файл читається й перевіряється; тип файлу значення не має', async () => {
    await phoneA()
    const prepared = await prepareExport('0.2.0')
    for (const type of ['application/json', 'text/plain', 'application/octet-stream', '']) {
      const check = await checkImportFile(new Blob([prepared.text], { type }))
      expect(check.ok).toBe(true)
    }
    expect(await checkImportFile(new Blob(['це фото, а не експорт']))).toEqual({ ok: false, reason: 'not-json' })
  })

  it('завеликий файл не читається взагалі', async () => {
    let read = false
    const huge = {
      size: MAX_IMPORT_BYTES + 1,
      text: async () => {
        read = true
        return ''
      },
    } as unknown as Blob
    expect(await checkImportFile(huge)).toEqual({ ok: false, reason: 'not-finance' })
    expect(read).toBe(false)
  })

  it('файл, який телефон не дав прочитати, дає окрему помилку', async () => {
    const broken = { size: 10, text: () => Promise.reject(new Error('gone')) } as unknown as Blob
    expect(await checkImportFile(broken)).toEqual({ ok: false, reason: 'unreadable' })
  })
})

describe('злиття', () => {
  /** Усе, що лежить на одному телефоні. */
  interface PhoneState {
    tables: Tables
    local: LocalSetting[]
    snapshots: Snapshot[]
  }
  const save = async (): Promise<PhoneState> => ({
    tables: await readTables(),
    local: await db.local.toArray(),
    snapshots: await db.snapshots.toArray(),
  })
  /** Перемикає тест на інший телефон. */
  const load = async (state: PhoneState) => {
    await wipe()
    for (const name of TABLE_NAMES) {
      await (db[name] as { bulkPut: (rows: unknown[]) => Promise<unknown> }).bulkPut(state.tables[name])
    }
    await db.local.bulkPut(state.local)
    await db.snapshots.bulkPut(state.snapshots)
  }
  /** Файл обміну з телефона, на якому зараз тест. */
  const exportFile = async () => {
    const check = await checkImport((await prepareExport('0.4.0')).text)
    if (!check.ok) throw new Error('expected ok')
    return check.file
  }
  const choose = (plan: MergePlan | null, pick: (group: string) => MergeChoice | undefined) => {
    const out: Record<string, MergeChoice> = {}
    for (const item of plan?.items ?? []) {
      const choice = pick(item.group)
      if (choice) out[item.key] = choice
    }
    return out
  }
  const content = (data: Tables) =>
    Object.fromEntries(
      TABLE_NAMES.map((name) => [
        name,
        [...data[name]].sort((a, b) => (a.id < b.id ? -1 : 1)).map(({ baseRev: _base, ...rest }) => rest),
      ]),
    )

  /** А веде облік; Б приєднується, відновивши файл А й вибравши себе. Повертає стан обох телефонів. */
  async function twoPhones() {
    const fake = generateFakeData({ today: '2026-12-05', months: 2 })
    for (const name of TABLE_NAMES) {
      await (db[name] as { bulkPut: (rows: unknown[]) => Promise<unknown> }).bulkPut(fake.tables[name])
    }
    await setLocal('memberId', fake.meId)
    await setLocal('deviceId', 'device-a')
    const file = await exportFile()
    const a = await save()

    await wipe()
    await setLocal('deviceId', 'device-b')
    await restoreFromFile(file)
    await chooseMe(fake.tables.members.find((m) => m.name === 'Єва')!.id)
    const b = await save()
    return { a, b, ids: fake.tables.transactions.map((t) => t.id) }
  }

  it('обмін А→Б→А дає однакові дані на обох телефонах', async () => {
    const phones = await twoPhones()
    const [both, gone, onlyB] = phones.ids as [string, string, string]
    const input = async (id: string) => {
      const t = (await db.transactions.get(id))!
      return { date: t.date, kind: t.kind, amount: t.amount, currency: t.currency, categoryId: t.categoryId, rhythm: t.rhythm, memberId: t.memberId, note: t.note }
    }

    await load(phones.a)
    await saveTransaction({ ...(await input(both)), note: 'А: ринок' }, both)
    await deleteTransaction(gone)
    const fromA = await saveTransaction(expense({ note: 'нове з А', amount: 4_200 }))
    const sameOnA = await saveTransaction(expense({ note: 'хліб', amount: 990 }))
    await saveBalanceCheck({ amount: 700_000, note: 'звірка на А' })
    const fileA = await exportFile()
    phones.a = await save()

    await load(phones.b)
    await saveTransaction({ ...(await input(both)), amount: 55_500 }, both)
    await saveTransaction({ ...(await input(onlyB)), note: 'Б: уточнено' }, onlyB)
    const fromB = await saveTransaction(expense({ note: 'нове з Б', amount: 7_300 }))
    const sameOnB = await saveTransaction(expense({ note: 'хліб, каса 2', amount: 990 }))

    // Крок 1: Б імпортує файл А. Конфлікт — лишаю версію Б; однакова покупка — дубль.
    const preview = await previewImport(fileA)
    expect(preview.mode).toBe('merge')
    expect(preview.plan!.counts).toEqual({ new: 2, changed: 0, deleted: 1, conflict: 1, duplicate: 1 })
    const first = await mergeFromFile(fileA, {
      ...acceptAll(preview.plan!),
      ...choose(preview.plan, (group) => (group === 'conflict' || group === 'duplicate' ? 'keep' : undefined)),
    })
    expect(first).toMatchObject({ accepted: 3, kept: 1, duplicates: 1, skipped: 0 })
    expect(first.outgoing).toBeGreaterThan(0)
    expect(await getLocal('importHistory')).toMatchObject({ 'device-a': fileA.exportedAt })
    const fileB = await exportFile()
    phones.b = await save()

    // Крок 2: А імпортує файл Б.
    await load(phones.a)
    const back = await previewImport(fileB)
    expect(back.plan!.counts).toEqual({ new: 2, changed: 2, deleted: 1, conflict: 0, duplicate: 0 })
    const second = await mergeFromFile(fileB, acceptAll(back.plan!))
    expect(second).toMatchObject({ skipped: 0, outgoing: 0 })
    phones.a = await save()

    expect(content(phones.a.tables)).toEqual(content(phones.b.tables))
    const final = Object.fromEntries(phones.a.tables.transactions.map((t) => [t.id, t]))
    expect(final[both]).toMatchObject({ amount: 55_500, deleted: false })
    expect(final[gone]!.deleted).toBe(true)
    expect(final[onlyB]!.note).toBe('Б: уточнено')
    expect(final[fromA]!.deleted).toBe(false)
    expect(final[fromB]!.deleted).toBe(false)
    expect(final[sameOnA]!.deleted).toBe(true)
    expect(final[sameOnB]!.deleted).toBe(false)
    expect(phones.a.tables.balanceChecks.some((c) => c.note === 'звірка на А')).toBe(true)
    // Залишок на обох телефонах рахується з однакових даних.
    const balance = (state: PhoneState) =>
      balanceOn(state.tables.household[0]!, state.tables.transactions.filter((t) => !t.deleted), state.tables.balanceChecks.filter((c) => !c.deleted), '2026-12-31')
    expect(balance(phones.a)).toBe(balance(phones.b))

    // Далі обмінюватися нема чим у жоден бік.
    expect((await previewImport(fileB)).plan!.items).toEqual([])
    const fileA2 = await exportFile()
    await load(phones.b)
    expect((await previewImport(fileA2)).plan!.items).toEqual([])
  })

  it('конфлікт показує обидві версії; вибір зберігається одним записом у базу', async () => {
    const phones = await twoPhones()
    const id = phones.ids[0]!
    await load(phones.a)
    const t = (await db.transactions.get(id))!
    const same = { date: t.date, kind: t.kind, amount: t.amount, currency: t.currency, categoryId: t.categoryId, rhythm: t.rhythm, memberId: t.memberId }
    await saveTransaction({ ...same, note: 'версія А' }, id)
    const fileA = await exportFile()

    await load(phones.b)
    await saveTransaction({ ...same, note: 'версія Б' }, id)
    const preview = await previewImport(fileA)
    const [item] = preview.plan!.items
    expect(preview.plan!.items).toHaveLength(1)
    expect(item).toMatchObject({ group: 'conflict', defaultChoice: null, diff: ['note'] })
    expect((item!.local as { note: string }).note).toBe('версія Б')
    expect((item!.incoming as { note: string }).note).toBe('версія А')

    // Без вибору конфлікт пропускається: запис не змінюється, знімок не робиться.
    expect(await mergeFromFile(fileA, {})).toMatchObject({ accepted: 0, kept: 0, skipped: 1 })
    expect((await db.transactions.get(id))!.note).toBe('версія Б')
    expect(await getSnapshotTime()).toBeNull()

    expect(await mergeFromFile(fileA, { [item!.key]: 'accept' })).toMatchObject({ accepted: 1, skipped: 0, outgoing: 0 })
    const merged = (await db.transactions.get(id))!
    expect(merged.note).toBe('версія А')
    expect(merged.baseRev).toBe(merged.rev)
    expect(await getSnapshotTime()).not.toBeNull()
  })

  it('останній імпорт скасовується: дані, історія обмінів і «хто я» повертаються', async () => {
    const phones = await twoPhones()
    await load(phones.a)
    await saveTransaction(expense({ note: 'нове з А' }))
    const fileA = await exportFile()

    await load(phones.b)
    const mine = await saveTransaction(expense({ note: 'нове з Б', amount: 300 }))
    const before = await save()
    const preview = await previewImport(fileA)
    await mergeFromFile(fileA, acceptAll(preview.plan!))
    expect((await db.transactions.toArray()).some((t) => t.note === 'нове з А')).toBe(true)
    expect(await getLocal('importHistory')).not.toEqual(before.local.find((l) => l.key === 'importHistory')!.value)

    expect(await undoLastImport()).toBe(true)
    expect(await readTables()).toEqual(before.tables)
    expect(await getLocal('importHistory')).toEqual(before.local.find((l) => l.key === 'importHistory')!.value)
    expect(await getLocal('memberId')).toBe(before.local.find((l) => l.key === 'memberId')!.value)
    expect(await db.transactions.get(mine)).toBeDefined()
    expect(await undoLastImport()).toBe(false)
    // Скасований імпорт можна повторити: файл не став «старішим».
    expect((await previewImport(fileA)).plan!.counts.new).toBe(1)
  })

  it('імпорт без видимих змін не стирає знімок попереднього імпорту', async () => {
    const phones = await twoPhones()
    await load(phones.a)
    await saveTransaction(expense({ note: 'нове з А' }))
    const fileA = await exportFile()
    await load(phones.b)
    await mergeFromFile(fileA, acceptAll((await previewImport(fileA)).plan!))
    const taken = await getSnapshotTime()
    await new Promise((r) => setTimeout(r, 5))
    // Той самий файл удруге: усе вже однакове.
    const again = await previewImport(fileA)
    expect(again.plan!.items).toEqual([])
    expect(await mergeFromFile(fileA, {})).toEqual({ accepted: 0, kept: 0, duplicates: 0, skipped: 0, outgoing: 0 })
    expect(await getSnapshotTime()).toBe(taken)
  })

  it('записи з файлу, що не проходять перевірку, у базу не потрапляють, і нічого не змінюється', async () => {
    const phones = await twoPhones()
    await load(phones.a)
    await saveTransaction(expense({ note: 'нове з А' }))
    const fileA = await exportFile()
    await load(phones.b)
    const before = await save()
    const broken = { ...fileA, tables: { ...fileA.tables, transactions: fileA.tables.transactions.map((t) => (t.note === 'нове з А' ? { ...t, amount: -5 } : t)) } }
    await expect(mergeFromFile(broken, acceptAll((await previewImport(broken)).plan!))).rejects.toThrow()
    expect(await readTables()).toEqual(before.tables)
    expect(await getSnapshotTime()).toBeNull()
    expect(await getLocal('importHistory')).toEqual(before.local.find((l) => l.key === 'importHistory')!.value)
  })

  it('інша базова валюта: файл не зливається', async () => {
    const phones = await twoPhones()
    await load(phones.a)
    const fileA = await exportFile()
    await load(phones.b)
    const euro = { ...fileA, tables: { ...fileA.tables, household: fileA.tables.household.map((h) => ({ ...h, baseCurrency: 'EUR', rev: 'other' })) } }
    expect(await previewImport(euro)).toMatchObject({ mode: 'currency', plan: null })
    await expect(mergeFromFile(euro, {})).rejects.toMatchObject({ mode: 'currency' })
  })

  it('перед злиттям видно, скільки записів на телефоні й у файлі', async () => {
    const phones = await twoPhones()
    await load(phones.a)
    await saveTransaction(expense({ note: 'нове з А' }))
    const fileA = await exportFile()
    await load(phones.b)
    const preview = await previewImport(fileA)
    expect(preview.inFile.transactions).toBe(preview.onPhone.transactions + 1)
    expect(preview.inFile.members).toBe(preview.onPhone.members)
  })
})

describe('оновлення бази з версії 2', () => {
  const name = 'finance-upgrade-test'
  const fake = generateFakeData({ today: '2026-12-05', months: 3 })
  const v1 = toV1(fake.tables)

  /** База такою, якою її створював випуск 0.2.1. */
  function declareV2(dbName: string): Dexie {
    const old = new Dexie(dbName)
    old.version(1).stores({ local: 'key', wallpapers: 'id' })
    old.version(2).stores({
      members: 'id',
      categories: 'id',
      transactions: 'id, date, createdAt',
      rates: 'id',
      household: 'id',
      snapshots: 'key',
    })
    return old
  }

  async function seedV2(options: { data?: boolean; snapshot?: boolean; language?: string } = {}) {
    const { data = true, snapshot = false, language } = options
    await Dexie.delete(name)
    const old = declareV2(name)
    await old.open()
    if (data) for (const [table, rows] of Object.entries(v1)) await old.table(table).bulkPut(rows)
    await old.table('local').bulkPut([
      { key: 'deviceId', value: 'device-old' },
      { key: 'memberId', value: fake.meId },
      { key: 'wallpaper', value: { mode: 'all' } },
      ...(language ? [{ key: 'language', value: language }] : []),
    ])
    if (snapshot) {
      await old.table('snapshots').put({ key: 'lastImport', takenAt: '2026-12-01T10:00:00.000Z', tables: v1, memberId: null, importHistory: {} })
    }
    old.close()
  }

  /** Версія бази на диску, без оновлення. */
  async function versionOnDisk(): Promise<number> {
    const peek = new Dexie(name)
    await peek.open()
    const version = peek.verno
    peek.close()
    return version
  }

  it('пропонує копію перед оновленням: файл формату 1 з усіма даними, база ще не змінена', async () => {
    await seedV2({ language: 'hu' })
    const now = new Date(2026, 11, 5, 15, 42)
    const pending = await checkMigration('0.3.0', name, now)
    expect(pending).not.toBeNull()
    expect(pending!.from).toBe(2)
    expect(pending!.language).toBe('hu')
    expect(pending!.copy.name).toBe('finance-2026-12-05-1542-Адам.json')
    expect(pending!.copy.exportedAt).toBe(now.toISOString())

    const raw = JSON.parse(pending!.copy.text) as { formatVersion: number; appVersion: string; deviceId: string; memberId: string; tables: Record<string, unknown[]> }
    expect(raw).toMatchObject({ formatVersion: 1, appVersion: '0.3.0', deviceId: 'device-old', memberId: fake.meId })
    expect(Object.keys(raw.tables).sort()).toEqual(['categories', 'household', 'members', 'rates', 'transactions'])
    expect(raw.tables.transactions).toHaveLength(fake.tables.transactions.length)
    expect(raw.tables.household![0]).not.toHaveProperty('reserveFund')

    // Копію відкриє ця версія застосунку.
    const parsed = parseExport(pending!.copy.text)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.file.tables.transactions).toHaveLength(fake.tables.transactions.length)

    // Сама перевірка нічого не оновлює, і її можна повторити.
    expect(await versionOnDisk()).toBe(2)
    expect((await checkMigration('0.3.0', name))?.from).toBe(2)
    await Dexie.delete(name)
  })

  it('оновлення додає порожній фонд і таблицю звірок, решта даних лишається як була', async () => {
    await seedV2({ snapshot: true })
    const upgraded = new FinanceDb(name)
    await upgraded.open()
    expect(upgraded.verno).toBe(DB_VERSION)
    const household = (await upgraded.household.get(HOUSEHOLD_ID))!
    expect(household.reserveFund).toEqual([])
    expect(household.rev).toBe(fake.tables.household[0]!.rev)
    expect(household.updatedAt).toBe(fake.tables.household[0]!.updatedAt)
    expect(await upgraded.balanceChecks.count()).toBe(0)
    expect(await upgraded.transactions.count()).toBe(fake.tables.transactions.length)
    expect(await upgraded.transactions.get(fake.tables.transactions[0]!.id)).toEqual({ ...(v1.transactions![0] as object), goalId: null })
    expect(await upgraded.planItems.count()).toBe(0)
    expect(await upgraded.goals.count()).toBe(0)
    expect((await upgraded.local.get('wallpaper'))?.value).toEqual({ mode: 'all' })

    // Знімок для «скасувати відновлення» теж оновлено: він має повертатися в базу цієї версії.
    const snapshot = (await upgraded.snapshots.get('lastImport'))!
    expect(snapshot.tables.balanceChecks).toEqual([])
    expect(snapshot.tables.planItems).toEqual([])
    expect(snapshot.tables.budgets).toEqual([])
    expect(snapshot.tables.goals).toEqual([])
    expect(snapshot.tables.goalEntries).toEqual([])
    expect(snapshot.tables.transactions.every((t) => t.goalId === null)).toBe(true)
    expect(snapshot.tables.household[0]!.reserveFund).toEqual([])
    expect(snapshot.tables.transactions).toHaveLength(fake.tables.transactions.length)

    // Оновлена база проходить ту саму перевірку, що й файл обміну.
    const members = await upgraded.members.toArray()
    expect(members).toHaveLength(fake.tables.members.length)
    upgraded.close()

    // Після оновлення пропонувати вже нічого.
    expect(await checkMigration('0.3.0', name)).toBeNull()
    await Dexie.delete(name)
  })

  it('без даних копія не пропонується', async () => {
    await seedV2({ data: false })
    expect(await checkMigration('0.3.0', name)).toBeNull()
    expect(await versionOnDisk()).toBe(2)
    await Dexie.delete(name)
  })

  it('база етапу 0 (версія 1) оновлюється без запитань', async () => {
    await Dexie.delete(name)
    const first = new Dexie(name)
    first.version(1).stores({ local: 'key', wallpapers: 'id' })
    await first.open()
    await first.table('local').put({ key: 'language', value: 'en' })
    first.close()
    expect(await checkMigration('0.3.0', name)).toBeNull()
    const upgraded = new FinanceDb(name)
    await upgraded.open()
    expect(upgraded.verno).toBe(DB_VERSION)
    expect((await upgraded.local.get('language'))?.value).toBe('en')
    expect(await upgraded.household.count()).toBe(0)
    upgraded.close()
    await Dexie.delete(name)
  })

  it('нового телефона це не стосується: бази немає, і перевірка її не створює', async () => {
    await Dexie.delete(name)
    expect(await checkMigration('0.3.0', name)).toBeNull()
    expect(await Dexie.exists(name)).toBe(false)
  })

  it('база цієї версії відкривається одразу', async () => {
    await startFresh(fresh)
    expect(await checkMigration('0.3.0')).toBeNull()
    // Перевірка не закрила й не зачепила робочу базу.
    expect(await hasData()).toBe(true)
  })

  it('невибрана або невідома мова не передається', async () => {
    await seedV2({ language: 'de' })
    expect((await checkMigration('0.3.0', name))?.language).toBeNull()
    await seedV2()
    expect((await checkMigration('0.3.0', name))?.language).toBeNull()
    await Dexie.delete(name)
  })
})

describe('оновлення бази з версії 3', () => {
  const name = 'finance-upgrade-v3-test'
  const fake = generateFakeData({ today: '2026-12-05', months: 3 })
  const v2 = toV2(fake.tables)

  /** База такою, якою її створював випуск 0.4.0. */
  async function seedV3(options: { snapshot?: boolean } = {}) {
    await Dexie.delete(name)
    const old = new Dexie(name)
    old.version(1).stores({ local: 'key', wallpapers: 'id' })
    old.version(2).stores({
      members: 'id',
      categories: 'id',
      transactions: 'id, date, createdAt',
      rates: 'id',
      household: 'id',
      snapshots: 'key',
    })
    old.version(3).stores({ balanceChecks: 'id, date' })
    await old.open()
    for (const [table, rows] of Object.entries(v2)) await old.table(table).bulkPut(rows)
    await old.table('local').bulkPut([
      { key: 'deviceId', value: 'device-old' },
      { key: 'memberId', value: fake.meId },
      { key: 'language', value: 'uk' },
    ])
    if (options.snapshot) {
      await old.table('snapshots').put({ key: 'lastImport', takenAt: '2026-12-01T10:00:00.000Z', tables: v2, memberId: null, importHistory: {} })
    }
    old.close()
  }

  it('пропонує копію у форматі 2 з усіма даними; сама перевірка базу не змінює', async () => {
    await seedV3()
    const pending = await checkMigration('0.5.0', name, new Date(2026, 11, 5, 15, 42))
    expect(pending?.from).toBe(3)
    expect(pending!.language).toBe('uk')
    const raw = JSON.parse(pending!.copy.text) as { formatVersion: number; tables: Record<string, unknown[]> }
    expect(raw.formatVersion).toBe(2)
    expect(Object.keys(raw.tables).sort()).toEqual(['balanceChecks', 'categories', 'household', 'members', 'rates', 'transactions'])
    expect(raw.tables.balanceChecks).toHaveLength(fake.tables.balanceChecks.length)

    // Копію відкриє і ця версія застосунку.
    const parsed = parseExport(pending!.copy.text)
    expect(parsed.ok && parsed.file.tables.transactions.length).toBe(fake.tables.transactions.length)

    const peek = new Dexie(name)
    await peek.open()
    expect(peek.verno).toBe(3)
    peek.close()
    await Dexie.delete(name)
  })

  it('оновлення додає порожні таблиці плану, наявні записи не змінюються', async () => {
    await seedV3({ snapshot: true })
    const upgraded = new FinanceDb(name)
    await upgraded.open()
    expect(upgraded.verno).toBe(DB_VERSION)
    expect(await upgraded.planItems.count()).toBe(0)
    expect(await upgraded.occurrences.count()).toBe(0)
    expect(await upgraded.budgets.count()).toBe(0)
    expect(await upgraded.transactions.count()).toBe(fake.tables.transactions.length)
    expect(await upgraded.transactions.get(fake.tables.transactions[0]!.id)).toEqual({ ...(v2.transactions![0] as object), goalId: null })
    expect(await upgraded.household.get(HOUSEHOLD_ID)).toEqual(fake.tables.household[0])
    expect(await upgraded.balanceChecks.count()).toBe(fake.tables.balanceChecks.length)

    // Знімок для «скасувати імпорт» теж має таблиці плану: він повертається в базу цієї версії.
    const snapshot = (await upgraded.snapshots.get('lastImport'))!
    expect(snapshot.tables.planItems).toEqual([])
    expect(snapshot.tables.occurrences).toEqual([])
    expect(snapshot.tables.budgets).toEqual([])
    expect(snapshot.tables.transactions).toHaveLength(fake.tables.transactions.length)

    // Пошук оплат за плановим платежем: записи без платежу в індекс не потрапляють.
    expect(await upgraded.transactions.orderBy('planItemId').count()).toBe(0)
    const paid = { ...fake.tables.transactions[0]!, id: 'paid-1', planItemId: 'item-1', dueDate: '2026-12-01' }
    await upgraded.transactions.put(paid)
    expect(await upgraded.transactions.orderBy('planItemId').toArray()).toEqual([paid])
    upgraded.close()

    expect(await checkMigration('0.5.0', name)).toBeNull()
    await Dexie.delete(name)
  })
})

describe('оновлення бази з версії 4', () => {
  const name = 'finance-upgrade-v4-test'
  const fake = generateFakeData({ today: '2026-12-05', months: 3 })
  const v3 = toV3(fake.tables)

  /** База такою, якою її створював випуск 0.5.0. */
  async function seedV4(options: { snapshot?: boolean } = {}) {
    await Dexie.delete(name)
    const old = new Dexie(name)
    old.version(1).stores({ local: 'key', wallpapers: 'id' })
    old.version(2).stores({
      members: 'id',
      categories: 'id',
      transactions: 'id, date, createdAt',
      rates: 'id',
      household: 'id',
      snapshots: 'key',
    })
    old.version(3).stores({ balanceChecks: 'id, date' })
    old.version(4).stores({ planItems: 'id', occurrences: 'id', budgets: 'id', transactions: 'id, date, createdAt, planItemId' })
    await old.open()
    for (const [table, rows] of Object.entries(v3)) await old.table(table).bulkPut(rows)
    await old.table('local').bulkPut([
      { key: 'deviceId', value: 'device-old' },
      { key: 'memberId', value: fake.meId },
      { key: 'language', value: 'uk' },
    ])
    if (options.snapshot) {
      await old.table('snapshots').put({ key: 'lastImport', takenAt: '2026-12-01T10:00:00.000Z', tables: v3, memberId: null, importHistory: {} })
    }
    old.close()
  }

  it('пропонує копію у форматі 3 з усіма даними; сама перевірка базу не змінює', async () => {
    await seedV4()
    const pending = await checkMigration('0.6.0', name, new Date(2026, 11, 5, 15, 42))
    expect(pending?.from).toBe(4)
    const raw = JSON.parse(pending!.copy.text) as { formatVersion: number; tables: Record<string, unknown[]> }
    expect(raw.formatVersion).toBe(3)
    expect(Object.keys(raw.tables).sort()).toEqual([
      'balanceChecks',
      'budgets',
      'categories',
      'household',
      'members',
      'occurrences',
      'planItems',
      'rates',
      'transactions',
    ])
    expect(raw.tables.planItems).toHaveLength(fake.tables.planItems.length)
    expect(raw.tables.transactions![0]).not.toHaveProperty('goalId')

    // Копію відкриє і ця версія застосунку.
    const parsed = parseExport(pending!.copy.text)
    expect(parsed.ok && parsed.file.tables.transactions.length).toBe(fake.tables.transactions.length)
    expect(parsed.ok && parsed.file.tables.goals).toEqual([])

    const peek = new Dexie(name)
    await peek.open()
    expect(peek.verno).toBe(4)
    peek.close()
    await Dexie.delete(name)
  })

  it('оновлення додає порожні таблиці зборів і поле goalId; версії записів не змінюються', async () => {
    await seedV4({ snapshot: true })
    const upgraded = new FinanceDb(name)
    await upgraded.open()
    expect(upgraded.verno).toBe(DB_VERSION)
    expect(await upgraded.goals.count()).toBe(0)
    expect(await upgraded.goalEntries.count()).toBe(0)
    const before = v3.transactions as { id: string; rev: string }[]
    const after = await upgraded.transactions.toArray()
    expect(after).toHaveLength(before.length)
    expect(after.every((t) => t.goalId === null)).toBe(true)
    const revs = new Map(before.map((t) => [t.id, t.rev]))
    expect(after.every((t) => t.rev === revs.get(t.id))).toBe(true)
    expect(await upgraded.planItems.count()).toBe(fake.tables.planItems.length)
    expect(await upgraded.budgets.count()).toBe(fake.tables.budgets.length)
    expect(await upgraded.household.get(HOUSEHOLD_ID)).toEqual(fake.tables.household[0])

    // Знімок для «скасувати імпорт» теж має збори: він повертається в базу цієї версії.
    const snapshot = (await upgraded.snapshots.get('lastImport'))!
    expect(snapshot.tables.goals).toEqual([])
    expect(snapshot.tables.goalEntries).toEqual([])
    expect(snapshot.tables.transactions.every((t) => t.goalId === null)).toBe(true)

    // Пошук витрат зі зборів: записи без збору в індекс не потрапляють, оплати за планом знаходяться, як і раніше.
    expect(await upgraded.transactions.orderBy('goalId').count()).toBe(0)
    expect(await upgraded.transactions.orderBy('planItemId').count()).toBe(
      fake.tables.transactions.filter((t) => t.planItemId !== null).length,
    )
    const spent = { ...fake.tables.transactions[0]!, id: 'spent-1', goalId: 'goal-1' }
    await upgraded.transactions.put(spent)
    expect(await upgraded.transactions.orderBy('goalId').toArray()).toEqual([spent])
    upgraded.close()

    expect(await checkMigration('0.6.0', name)).toBeNull()
    await Dexie.delete(name)
  })
})

describe('оновлення бази з версії 5', () => {
  const name = 'finance-upgrade-v5-test'
  const fake = generateFakeData({ today: '2026-12-05', months: 3 })
  const v4 = toV4(fake.tables) as Record<string, unknown[]>

  /** База такою, якою її створював випуск 0.7.0. */
  async function seedV5(options: { snapshot?: boolean } = {}) {
    await Dexie.delete(name)
    const old = new Dexie(name)
    old.version(1).stores({ local: 'key', wallpapers: 'id' })
    old.version(2).stores({
      members: 'id',
      categories: 'id',
      transactions: 'id, date, createdAt',
      rates: 'id',
      household: 'id',
      snapshots: 'key',
    })
    old.version(3).stores({ balanceChecks: 'id, date' })
    old.version(4).stores({ planItems: 'id', occurrences: 'id', budgets: 'id', transactions: 'id, date, createdAt, planItemId' })
    old.version(5).stores({ goals: 'id', goalEntries: 'id', transactions: 'id, date, createdAt, planItemId, goalId' })
    await old.open()
    for (const [table, rows] of Object.entries(v4)) await old.table(table).bulkPut(rows)
    await old.table('local').bulkPut([
      { key: 'deviceId', value: 'device-old' },
      { key: 'memberId', value: fake.meId },
      { key: 'language', value: 'uk' },
    ])
    if (options.snapshot) {
      await old.table('snapshots').put({ key: 'lastImport', takenAt: '2026-12-01T10:00:00.000Z', tables: v4, memberId: null, importHistory: {} })
    }
    old.close()
  }

  it('пропонує копію у форматі 4 з усіма даними; сама перевірка базу не змінює', async () => {
    await seedV5()
    const pending = await checkMigration('0.8.0', name, new Date(2026, 11, 5, 15, 42))
    expect(pending?.from).toBe(5)
    const raw = JSON.parse(pending!.copy.text) as { formatVersion: number; tables: Record<string, unknown[]> }
    expect(raw.formatVersion).toBe(4)
    expect(Object.keys(raw.tables).sort()).toEqual(Object.keys(v4).sort())
    expect(raw.tables).not.toHaveProperty('scenarios')
    expect(raw.tables.goals).toHaveLength(fake.tables.goals.length)
    expect(raw.tables.planItems).toHaveLength(fake.tables.planItems.length)

    // Копію відкриє і ця версія застосунку: сценаріїв у ній немає, решта та сама.
    const parsed = parseExport(pending!.copy.text)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      // База повертає рядки за ідентифікатором, тому порівнюється вміст, а не порядок.
      const sort = (rows: readonly { id: string }[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id))
      for (const table of TABLE_NAMES) {
        const expected = table === 'scenarios' ? [] : table === 'planItems' ? withoutLoan(fake.tables.planItems) : fake.tables[table]
        expect(sort(parsed.file.tables[table]), table).toEqual(sort(expected))
      }
    }

    const peek = new Dexie(name)
    await peek.open()
    expect(peek.verno).toBe(5)
    peek.close()
    await Dexie.delete(name)
  })

  it('оновлення додає порожню таблицю сценаріїв, наявні записи не змінюються', async () => {
    await seedV5({ snapshot: true })
    const upgraded = new FinanceDb(name)
    await upgraded.open()
    expect(upgraded.verno).toBe(DB_VERSION)
    expect(await upgraded.scenarios.count()).toBe(0)
    const sort = <T extends { id: string }>(rows: T[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id))
    for (const table of Object.keys(v4)) {
      // Плановим платежам наступне оновлення (версія 7) дописує порожнє поле кредиту.
      const expected = table === 'planItems' ? withoutLoan(fake.tables.planItems) : (v4[table] as { id: string }[])
      expect(sort(await upgraded.table<{ id: string }>(table).toArray()), table).toEqual(sort(expected))
    }

    // Знімок для «скасувати імпорт» теж має таблицю сценаріїв: він повертається в базу цієї версії.
    const snapshot = (await upgraded.snapshots.get('lastImport'))!
    expect(snapshot.tables.scenarios).toEqual([])
    expect(snapshot.tables.planItems).toEqual(withoutLoan(fake.tables.planItems))
    upgraded.close()

    expect(await checkMigration('0.8.0', name)).toBeNull()
    await Dexie.delete(name)
  })
})

describe('оновлення бази з версії 6', () => {
  const name = 'finance-upgrade-v6-test'
  const fake = generateFakeData({ today: '2026-12-05', months: 3 })
  const v5 = toV5(fake.tables) as Record<string, unknown[]>

  /** База такою, якою її створював випуск 0.10.0. */
  async function seedV6(options: { snapshot?: boolean } = {}) {
    await Dexie.delete(name)
    const old = new Dexie(name)
    old.version(1).stores({ local: 'key', wallpapers: 'id' })
    old.version(2).stores({
      members: 'id',
      categories: 'id',
      transactions: 'id, date, createdAt',
      rates: 'id',
      household: 'id',
      snapshots: 'key',
    })
    old.version(3).stores({ balanceChecks: 'id, date' })
    old.version(4).stores({ planItems: 'id', occurrences: 'id', budgets: 'id', transactions: 'id, date, createdAt, planItemId' })
    old.version(5).stores({ goals: 'id', goalEntries: 'id', transactions: 'id, date, createdAt, planItemId, goalId' })
    old.version(6).stores({ scenarios: 'id' })
    await old.open()
    for (const [table, rows] of Object.entries(v5)) await old.table(table).bulkPut(rows)
    await old.table('local').bulkPut([
      { key: 'deviceId', value: 'device-old' },
      { key: 'memberId', value: fake.meId },
      { key: 'language', value: 'uk' },
    ])
    if (options.snapshot) {
      await old.table('snapshots').put({ key: 'lastImport', takenAt: '2026-12-01T10:00:00.000Z', tables: v5, memberId: null, importHistory: {} })
    }
    old.close()
  }

  it('вигадані дані мають кредит, а стара база про нього ще не знає', () => {
    expect(fake.tables.planItems.some((item) => item.loan !== null)).toBe(true)
    for (const item of v5.planItems!) expect(item).not.toHaveProperty('loan')
  })

  it('пропонує копію у форматі 5 з усіма даними; сама перевірка базу не змінює', async () => {
    await seedV6()
    const pending = await checkMigration('0.11.0', name, new Date(2026, 11, 5, 15, 42))
    expect(pending?.from).toBe(6)
    expect(pending?.copy.encrypted).toBe(false)
    const raw = JSON.parse(pending!.copy.text) as { formatVersion: number; tables: Record<string, unknown[]> }
    expect(raw.formatVersion).toBe(5)
    expect(Object.keys(raw.tables).sort()).toEqual([...TABLE_NAMES].sort())
    expect(raw.tables.planItems).toHaveLength(fake.tables.planItems.length)
    for (const item of raw.tables.planItems!) expect(item).not.toHaveProperty('loan')
    expect(raw.tables.scenarios).toHaveLength(fake.tables.scenarios.length)

    // Копію відкриє і ця версія застосунку: жоден платіж у ній не є кредитом, решта та сама.
    const parsed = parseExport(pending!.copy.text)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      const sort = (rows: readonly { id: string }[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id))
      for (const table of TABLE_NAMES) {
        const expected = table === 'planItems' ? withoutLoan(fake.tables.planItems) : fake.tables[table]
        expect(sort(parsed.file.tables[table]), table).toEqual(sort(expected))
      }
    }

    const peek = new Dexie(name)
    await peek.open()
    expect(peek.verno).toBe(6)
    peek.close()
    await Dexie.delete(name)
  })

  it('оновлення дописує платежам порожнє поле кредиту; версії записів і решта даних не змінюються', async () => {
    await seedV6({ snapshot: true })
    const upgraded = new FinanceDb(name)
    await upgraded.open()
    expect(upgraded.verno).toBe(DB_VERSION)
    const sort = <T extends { id: string }>(rows: T[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id))
    for (const table of Object.keys(v5)) {
      const expected = table === 'planItems' ? withoutLoan(fake.tables.planItems) : (v5[table] as { id: string }[])
      expect(sort(await upgraded.table<{ id: string }>(table).toArray()), table).toEqual(sort(expected))
    }
    const items = await upgraded.planItems.toArray()
    expect(items.every((item) => item.loan === null)).toBe(true)
    const revs = new Map(fake.tables.planItems.map((item) => [item.id, item.rev]))
    expect(items.every((item) => item.rev === revs.get(item.id))).toBe(true)

    // Знімок для «скасувати імпорт» теж отримує поле: він повертається в базу цієї версії.
    const snapshot = (await upgraded.snapshots.get('lastImport'))!
    expect(snapshot.tables.planItems).toEqual(withoutLoan(fake.tables.planItems))
    expect(snapshot.tables.scenarios).toEqual(fake.tables.scenarios)
    upgraded.close()

    expect(await checkMigration('0.11.0', name)).toBeNull()
    await Dexie.delete(name)
  })
})

describe('збори', () => {
  beforeEach(() => startFresh(fresh))

  const trip = (over: Partial<GoalInput> = {}): GoalInput => ({
    name: '  Подорож  ',
    emoji: '✈️',
    targetAmount: 600_000,
    targetDate: '2099-06-10',
    categoryId: 'preset.expense.leisure',
    memberId: null,
    ...over,
  })

  it('новий збір: назва без пробілів, позначка «хто вніс», збір діє', async () => {
    const meId = await getLocal<string>('memberId')
    const id = await saveGoal(trip())
    expect((await db.goals.get(id))!).toMatchObject({
      name: 'Подорож',
      targetAmount: 600_000,
      targetDate: '2099-06-10',
      closedDate: null,
      createdBy: meId,
      deleted: false,
    })
    await saveGoal(trip({ targetDate: '2099-09-10' }), id)
    expect((await db.goals.get(id))!.targetDate).toBe('2099-09-10')
    await expect(saveGoal(trip({ targetAmount: 0 }))).rejects.toThrow()
    await expect(saveGoal(trip({ name: ' ' }))).rejects.toThrow()
    await expect(saveGoal(trip(), 'missing')).rejects.toThrow()
    expect(await db.goals.count()).toBe(1)
  })

  it('внесок і повернення — не записи: залишок не змінюється', async () => {
    const id = await saveGoal(trip())
    const household = (await db.household.get(HOUSEHOLD_ID))!
    const balance = async () => balanceOn(household, await db.transactions.toArray(), await db.balanceChecks.toArray(), isoOf(new Date()))
    const before = await balance()
    const entry = await saveGoalEntry({ goalId: id, date: '2026-12-05', amount: 200_000, note: ' премія ' })
    await saveGoalEntry({ goalId: id, date: '2026-12-06', amount: -50_000, note: '' })
    expect(await balance()).toBe(before)
    expect(await db.transactions.count()).toBe(0)
    expect((await db.goalEntries.get(entry))!).toMatchObject({ goalId: id, amount: 200_000, note: 'премія' })
    await saveGoalEntry({ goalId: id, date: '2026-12-05', amount: 150_000, note: '' }, entry)
    expect((await db.goalEntries.get(entry))!.amount).toBe(150_000)
    await deleteGoalEntry(entry)
    expect((await db.goalEntries.get(entry))!.deleted).toBe(true)
    await expect(saveGoalEntry({ goalId: id, date: '2026-12-05', amount: 0, note: '' })).rejects.toThrow()
    await expect(saveGoalEntry({ goalId: 'missing', date: '2026-12-05', amount: 100, note: '' })).rejects.toThrow()
  })

  it('витрата зі збору — звичайний запис із goalId; надходження збором не позначається', async () => {
    const id = await saveGoal(trip())
    const txId = await saveTransaction(expense({ amount: 150_000, rhythm: 'oneoff', goalId: id }))
    expect((await db.transactions.get(txId))!.goalId).toBe(id)
    // Правка без поля збору зв'язку не чіпає.
    await saveTransaction(expense({ amount: 151_000, rhythm: 'oneoff' }), txId)
    expect((await db.transactions.get(txId))!).toMatchObject({ amount: 151_000, goalId: id })
    expect((await db.transactions.orderBy('goalId').toArray()).map((t) => t.id)).toEqual([txId])
    await saveTransaction(expense({ amount: 151_000, rhythm: 'oneoff', goalId: null }), txId)
    expect((await db.transactions.get(txId))!.goalId).toBeNull()
    const income = await saveTransaction({ ...expense({ goalId: id }), kind: 'income', categoryId: 'preset.income.salary' })
    expect((await db.transactions.get(income))!.goalId).toBeNull()
    // Запис без збору в індекс не потрапляє.
    await saveTransaction(expense())
    expect(await db.transactions.orderBy('goalId').count()).toBe(0)
  })

  it('завершити й відкрити знову; прибраний збір лишається з позначкою, а його витрати — записами', async () => {
    const id = await saveGoal(trip())
    await saveGoalEntry({ goalId: id, date: '2026-12-05', amount: 100_000, note: '' })
    const txId = await saveTransaction(expense({ goalId: id }))
    await setGoalClosed(id, true)
    const closed = (await db.goals.get(id))!
    expect(closed.closedDate).toBe(isoOf(new Date()))
    // Повторне завершення нічого не змінює.
    await setGoalClosed(id, true)
    expect((await db.goals.get(id))!.rev).toBe(closed.rev)
    await setGoalClosed(id, false)
    expect((await db.goals.get(id))!.closedDate).toBeNull()

    await deleteGoal(id)
    expect((await db.goals.get(id))!.deleted).toBe(true)
    expect((await db.transactions.get(txId))!.deleted).toBe(false)
    expect(await db.goalEntries.count()).toBe(1)
    await expect(saveGoalEntry({ goalId: id, date: '2026-12-05', amount: 100, note: '' })).rejects.toThrow()
  })

  it('тип і персонаж зі збором не видаляються, а йдуть в архів', async () => {
    const cat = (await db.members.toArray()).find((m) => m.name === 'Мурчик')!
    await saveGoal(trip({ name: 'Операція', categoryId: 'preset.expense.pets.vet', memberId: cat.id }))
    expect(await removeMember(cat.id)).toBe('archive')
    const plan = await removeCategory('preset.expense.pets')
    expect(plan.archive.sort()).toEqual(['preset.expense.pets', 'preset.expense.pets.vet'])
    expect(plan.remove).toContain('preset.expense.pets.petfood')
  })

  it('збори, внески й витрати зі зборів ідуть у файл обміну й повертаються з нього', async () => {
    const id = await saveGoal(trip())
    await saveGoalEntry({ goalId: id, date: '2026-12-05', amount: 200_000, note: '' })
    await saveTransaction(expense({ goalId: id }))
    const before = await readTables()
    const check = await checkImport((await prepareExport('0.6.0')).text)
    expect(check.ok).toBe(true)
    if (!check.ok) return
    expect(check.file.formatVersion).toBe(FORMAT_VERSION)
    expect(check.file.tables.goals).toEqual(before.goals)
    await wipe()
    await restoreFromFile(check.file)
    const after = await readTables()
    expect(after.goals.map((r) => r.id)).toEqual([id])
    expect(after.goalEntries).toHaveLength(1)
    expect(after.transactions[0]!.goalId).toBe(id)
  })
})

describe('план: платежі, винятки, ліміти', () => {
  beforeEach(() => startFresh(fresh))

  const today = isoOf(new Date())
  const rent = (over: Partial<PlanItemInput> = {}): PlanItemInput => ({
    name: '  Оренда  ',
    kind: 'expense',
    categoryId: 'preset.expense.housing.rent',
    memberId: null,
    currency: 'HUF',
    amount: 290_000,
    amountFrom: null,
    schedule: { unit: 'month', every: 1, anchorDate: '2099-01-01', weekendShift: 'none' },
    endDate: null,
    setAside: false,
    remindDays: 3,
    loan: null,
    ...over,
  })

  it('новий платіж: сума на всю історію, ритм із розкладу, позначка «хто вніс»', async () => {
    const meId = await getLocal<string>('memberId')
    const id = await savePlanItem(rent())
    const item = (await db.planItems.get(id))!
    expect(item.name).toBe('Оренда')
    expect(item.amounts).toEqual([{ fromMonth: FIRST_MONTH, amount: 290_000 }])
    expect(item.rhythm).toBe('fixed')
    expect(item.active).toBe(true)
    expect(item.startDate).toBeNull()
    expect(item.createdBy).toBe(meId)
    expect(item.deleted).toBe(false)
  })

  it('перша дата в минулому: платіж очікується від сьогодні, минулі дати не стають простроченими', async () => {
    const id = await savePlanItem(rent({ schedule: { unit: 'month', every: 1, anchorDate: '2020-01-10', weekendShift: 'none' } }))
    expect((await db.planItems.get(id))!.startDate).toBe(today)
  })

  it('разовий платіж із датою в минулому лишається на своїй даті: він одразу прострочений, а не зникає', async () => {
    const id = await savePlanItem(rent({ schedule: { unit: 'once', every: 1, anchorDate: '2020-01-10', weekendShift: 'none' } }))
    expect((await db.planItems.get(id))!.startDate).toBeNull()
    // Після паузи разовий платіж теж повертається на свою дату.
    await setPlanItemActive(id, false)
    await setPlanItemActive(id, true)
    expect((await db.planItems.get(id))!).toMatchObject({ active: true, startDate: null })
    // Розклад із повторенням і першою датою в минулому починається від сьогодні.
    await savePlanItem(rent({ schedule: { unit: 'month', every: 1, anchorDate: '2020-01-10', weekendShift: 'none' } }), id)
    expect((await db.planItems.get(id))!.startDate).toBe(today)
    await savePlanItem(rent({ schedule: { unit: 'once', every: 1, anchorDate: '2020-01-10', weekendShift: 'none' } }), id)
    expect((await db.planItems.get(id))!.startDate).toBeNull()
  })

  it('ритм: раз на пів року — періодичний, один раз — разовий без кроку й останньої дати', async () => {
    const half = await savePlanItem(
      rent({ schedule: { unit: 'month', every: 6, anchorDate: '2099-03-20', weekendShift: 'none' }, setAside: true }),
    )
    expect((await db.planItems.get(half))!).toMatchObject({ rhythm: 'periodic', setAside: true })
    const once = await savePlanItem(
      rent({ schedule: { unit: 'once', every: 7, anchorDate: '2099-03-20', weekendShift: 'none' }, endDate: '2099-12-31', setAside: true }),
    )
    const item = (await db.planItems.get(once))!
    expect(item.rhythm).toBe('oneoff')
    expect(item.schedule.every).toBe(1)
    expect(item.endDate).toBeNull()
    // Відкладати частками можна лише на періодичну витрату.
    expect(item.setAside).toBe(false)
    const salary = await savePlanItem(
      rent({ kind: 'income', categoryId: 'preset.income.salary', schedule: { unit: 'year', every: 1, anchorDate: '2099-03-20', weekendShift: 'none' }, setAside: true }),
    )
    expect((await db.planItems.get(salary))!.setAside).toBe(false)
  })

  it('зміна суми з місяця не чіпає минулі місяці; «для всієї історії» лишає одну суму', async () => {
    const id = await savePlanItem(rent())
    await savePlanItem(rent({ amount: 310_000, amountFrom: '2027-01' }), id)
    expect((await db.planItems.get(id))!.amounts).toEqual([
      { fromMonth: FIRST_MONTH, amount: 290_000 },
      { fromMonth: '2027-01', amount: 310_000 },
    ])
    // Правка без нової суми не стирає зміну, заплановану на майбутній місяць.
    await savePlanItem(rent({ name: 'Оренда квартири', amount: null }), id)
    expect((await db.planItems.get(id))!).toMatchObject({ name: 'Оренда квартири' })
    expect((await db.planItems.get(id))!.amounts).toHaveLength(2)
    await savePlanItem(rent({ amount: 300_000, amountFrom: null }), id)
    expect((await db.planItems.get(id))!.amounts).toEqual([{ fromMonth: FIRST_MONTH, amount: 300_000 }])
    await expect(savePlanItem(rent({ amount: null }))).rejects.toThrow()
  })

  it('правка без змін не дає нової версії; вид платежу не змінюється', async () => {
    const id = await savePlanItem(rent())
    const before = (await db.planItems.get(id))!
    await savePlanItem(rent(), id)
    expect((await db.planItems.get(id))!.rev).toBe(before.rev)
    await savePlanItem(rent({ kind: 'income', name: 'Оренда-2' }), id)
    expect((await db.planItems.get(id))!).toMatchObject({ kind: 'expense', name: 'Оренда-2' })
  })

  it('зміна дат розкладу на минулі починає платіж від сьогодні; інші правки дату початку не чіпають', async () => {
    const id = await savePlanItem(rent())
    await savePlanItem(rent({ remindDays: 5, schedule: { unit: 'month', every: 1, anchorDate: '2099-01-01', weekendShift: 'before' } }), id)
    expect((await db.planItems.get(id))!.startDate).toBeNull()
    await savePlanItem(rent({ schedule: { unit: 'month', every: 1, anchorDate: '2020-01-05', weekendShift: 'none' } }), id)
    expect((await db.planItems.get(id))!.startDate).toBe(today)
  })

  it('пауза й повернення: після повернення платіж очікується від сьогодні', async () => {
    const id = await savePlanItem(rent({ schedule: { unit: 'month', every: 1, anchorDate: '2020-01-10', weekendShift: 'none' } }))
    await db.planItems.update(id, { startDate: '2020-01-10' })
    await setPlanItemActive(id, false)
    expect((await db.planItems.get(id))!).toMatchObject({ active: false, startDate: '2020-01-10' })
    await setPlanItemActive(id, true)
    expect((await db.planItems.get(id))!).toMatchObject({ active: true, startDate: today })
  })

  it('неправильний платіж у базу не потрапляє', async () => {
    await expect(savePlanItem(rent({ name: '   ' }))).rejects.toThrow()
    await expect(savePlanItem(rent({ amount: 10.5 }))).rejects.toThrow()
    await expect(savePlanItem(rent({ remindDays: 400 }))).rejects.toThrow()
    await expect(savePlanItem(rent({ schedule: { unit: 'month', every: 0, anchorDate: '2099-01-01', weekendShift: 'none' } }))).rejects.toThrow()
    await expect(savePlanItem(rent(), 'missing')).rejects.toThrow()
    expect(await db.planItems.count()).toBe(0)
  })

  it('кредит: борг, дата й ставка зберігаються з платежем; ставка — без зайвих нулів і з крапкою', async () => {
    const loan = { balance: 3_200_000, date: '2026-12-06', rate: '8,490' }
    const id = await savePlanItem(rent({ name: 'Кредит', loan }))
    expect((await db.planItems.get(id))!.loan).toEqual({ balance: 3_200_000, date: '2026-12-06', rate: '8.49' })

    // Та сама ставка, записана інакше, — не зміна: версія запису лишається.
    const before = (await db.planItems.get(id))!
    await savePlanItem(rent({ name: 'Кредит', loan: { ...loan, rate: '8.49' } }), id)
    expect((await db.planItems.get(id))!.rev).toBe(before.rev)

    await savePlanItem(rent({ name: 'Кредит', loan: { balance: 3_100_000, date: '2027-01-06', rate: '7.9' } }), id)
    const changed = (await db.planItems.get(id))!
    expect(changed.loan).toEqual({ balance: 3_100_000, date: '2027-01-06', rate: '7.9' })
    expect(changed.rev).not.toBe(before.rev)
    expect(changed.baseRev).toBe(before.baseRev)

    await savePlanItem(rent({ name: 'Кредит', loan: null }), id)
    expect((await db.planItems.get(id))!.loan).toBeNull()
  })

  it('кредит буває лише у витрати раз на 1, 2, 3, 4, 6 чи 12 місяців: для решти поле лишається порожнім', async () => {
    const loan = { balance: 500_000, date: '2026-12-06', rate: '12' }
    const every = (unit: 'week' | 'month' | 'year' | 'once', step: number) => ({ unit, every: step, anchorDate: '2099-01-01', weekendShift: 'none' as const })
    const stored = async (over: Partial<PlanItemInput>) => (await db.planItems.get(await savePlanItem(rent({ loan, ...over }))))!.loan
    expect(await stored({ kind: 'income', categoryId: 'preset.income.salary' })).toBeNull()
    expect(await stored({ schedule: every('week', 2) })).toBeNull()
    expect(await stored({ schedule: every('month', 5) })).toBeNull()
    expect(await stored({ schedule: every('year', 2) })).toBeNull()
    expect(await stored({ schedule: every('once', 1) })).toBeNull()
    for (const step of [1, 2, 3, 4, 6, 12]) expect(await stored({ schedule: every('month', step) }), String(step)).toEqual(loan)
    expect(await stored({ schedule: every('year', 1) })).toEqual(loan)

    // Розклад змінили на тижневий: графік більше не рахується, кредит знімається.
    const id = await savePlanItem(rent({ loan }))
    await savePlanItem(rent({ loan, schedule: every('week', 1) }), id)
    expect((await db.planItems.get(id))!.loan).toBeNull()
  })

  it('неправильний кредит у базу не потрапляє', async () => {
    const good = { balance: 500_000, date: '2026-12-06', rate: '12' }
    await expect(savePlanItem(rent({ loan: { ...good, balance: 0 } }))).rejects.toThrow()
    await expect(savePlanItem(rent({ loan: { ...good, balance: 10.5 } }))).rejects.toThrow()
    await expect(savePlanItem(rent({ loan: { ...good, date: '2026-02-30' } }))).rejects.toThrow()
    await expect(savePlanItem(rent({ loan: { ...good, rate: '101' } }))).rejects.toThrow()
    await expect(savePlanItem(rent({ loan: { ...good, rate: 'abc' } }))).rejects.toThrow()
    expect(await db.planItems.count()).toBe(0)
  })

  it('остання дата з графіка кредиту: ставиться одним записом, решта полів платежу не змінюється', async () => {
    const id = await savePlanItem(rent({ loan: { balance: 500_000, date: '2026-12-06', rate: '12' } }))
    const before = (await db.planItems.get(id))!
    await setPlanItemEnd(id, '2099-06-01')
    const after = (await db.planItems.get(id))!
    expect(after).toEqual({ ...before, endDate: '2099-06-01', rev: after.rev, updatedAt: after.updatedAt })
    expect(after.rev).not.toBe(before.rev)

    // Та сама дата вдруге — без нової версії.
    await setPlanItemEnd(id, '2099-06-01')
    expect((await db.planItems.get(id))!.rev).toBe(after.rev)

    await expect(setPlanItemEnd(id, '2098-12-01')).rejects.toThrow()
    await expect(setPlanItemEnd(id, '2099-02-30')).rejects.toThrow()
    await expect(setPlanItemEnd('missing', '2099-06-01')).rejects.toThrow()
    const once = await savePlanItem(rent({ schedule: { unit: 'once', every: 1, anchorDate: '2099-01-01', weekendShift: 'none' } }))
    await expect(setPlanItemEnd(once, '2099-06-01')).rejects.toThrow()
    await deletePlanItem(id)
    await expect(setPlanItemEnd(id, '2099-07-01')).rejects.toThrow()
    expect((await db.planItems.get(id))!.endDate).toBe('2099-06-01')
  })

  it('«Сплачено»: запис позначається платежем і датою за розкладом; зв\'язок знімається й лишається при правці', async () => {
    const itemId = await savePlanItem(rent())
    const txId = await saveTransaction(expense({ amount: 290_000, planItemId: itemId, dueDate: '2099-01-01' }))
    expect((await db.transactions.get(txId))!).toMatchObject({ planItemId: itemId, dueDate: '2099-01-01' })
    // Правка без полів плану зв'язку не чіпає.
    await saveTransaction(expense({ amount: 291_000 }), txId)
    expect((await db.transactions.get(txId))!).toMatchObject({ amount: 291_000, planItemId: itemId, dueDate: '2099-01-01' })
    // Пошук оплат за плановим платежем.
    expect((await db.transactions.orderBy('planItemId').toArray()).map((t) => t.id)).toEqual([txId])
    await saveTransaction(expense({ amount: 291_000, planItemId: null, dueDate: null }), txId)
    expect((await db.transactions.get(txId))!).toMatchObject({ planItemId: null, dueDate: null })
    // Платіж без дати за розкладом — не зв'язок.
    const loose = await saveTransaction(expense({ planItemId: itemId, dueDate: null }))
    expect((await db.transactions.get(loose))!.planItemId).toBeNull()
  })

  it('виняток: інша дата, інша сума, пропуск; сталий id; без відмінностей прибирається', async () => {
    const itemId = await savePlanItem(rent())
    const due = '2099-02-01'
    await saveOccurrence(itemId, due, { date: '2099-02-05' })
    const id = occurrenceId(itemId, due)
    expect((await db.occurrences.get(id))!).toMatchObject({ planItemId: itemId, dueDate: due, date: '2099-02-05', skipped: false, amount: null })
    await saveOccurrence(itemId, due, { amount: 300_000 })
    expect((await db.occurrences.get(id))!).toMatchObject({ date: '2099-02-05', amount: 300_000 })
    await saveOccurrence(itemId, due, { skipped: true })
    expect((await db.occurrences.get(id))!).toMatchObject({ date: '2099-02-05', amount: 300_000, skipped: true })
    expect(await db.occurrences.count()).toBe(1)

    await saveOccurrence(itemId, due, { date: null, amount: null, skipped: false })
    expect((await db.occurrences.get(id))!.deleted).toBe(true)
    // Той самий раз змінюють знову: запис повертається, а не створюється другий.
    await saveOccurrence(itemId, due, { skipped: true })
    expect((await db.occurrences.get(id))!).toMatchObject({ deleted: false, skipped: true, date: null, amount: null })
    expect(await db.occurrences.count()).toBe(1)
  })

  it('дата, що збігається з розкладом, — не виняток', async () => {
    // 2099-08-01 — субота; за правилом «на п'ятницю перед» платіж очікується 31 липня.
    const itemId = await savePlanItem(rent({ schedule: { unit: 'month', every: 1, anchorDate: '2099-01-01', weekendShift: 'before' } }))
    await saveOccurrence(itemId, '2099-08-01', { date: '2099-07-31' })
    expect(await db.occurrences.count()).toBe(0)
    await saveOccurrence(itemId, '2099-08-01', { date: '2099-08-03' })
    expect((await db.occurrences.get(occurrenceId(itemId, '2099-08-01')))!.date).toBe('2099-08-03')
    await expect(saveOccurrence('missing', '2099-08-01', { skipped: true })).rejects.toThrow()
  })

  it('прибраний платіж лишається з позначкою, а його оплати — звичайними записами', async () => {
    const itemId = await savePlanItem(rent())
    const txId = await saveTransaction(expense({ planItemId: itemId, dueDate: '2099-01-01' }))
    await deletePlanItem(itemId)
    expect((await db.planItems.get(itemId))!.deleted).toBe(true)
    expect((await db.transactions.get(txId))!.deleted).toBe(false)
    await expect(saveOccurrence(itemId, '2099-02-01', { skipped: true })).rejects.toThrow()
  })

  it('тип і персонаж із плановим платежем не видаляються, а йдуть в архів', async () => {
    const cat = (await db.members.toArray()).find((m) => m.name === 'Мурчик')!
    await savePlanItem(rent({ name: 'Щеплення', categoryId: 'preset.expense.pets.vet', memberId: cat.id }))
    expect(await removeMember(cat.id)).toBe('archive')
    const plan = await removeCategory('preset.expense.pets')
    expect(plan.archive.sort()).toEqual(['preset.expense.pets', 'preset.expense.pets.vet'])
    expect(plan.remove).toContain('preset.expense.pets.petfood')
  })

  it('ліміт: діє з вибраного місяця, минулі лишаються; нуль знімає; без сум прибирається', async () => {
    const food = 'preset.expense.food'
    await saveBudget(food, 200_000, '2026-10')
    const id = budgetId(food)
    expect((await db.budgets.get(id))!).toMatchObject({ categoryId: food, amounts: [{ fromMonth: '2026-10', amount: 200_000 }] })
    await saveBudget(food, 215_000, '2026-12')
    expect((await db.budgets.get(id))!.amounts).toEqual([
      { fromMonth: '2026-10', amount: 200_000 },
      { fromMonth: '2026-12', amount: 215_000 },
    ])
    await saveBudget(food, 0, '2027-02')
    expect((await db.budgets.get(id))!.amounts).toHaveLength(3)
    expect((await db.budgets.get(id))!.deleted).toBe(false)
    // Нуль від найпершого місяця не лишає жодної суми: ліміт прибирається.
    await saveBudget(food, 0, '2026-10')
    expect((await db.budgets.get(id))!.deleted).toBe(true)
    await saveBudget(food, 180_000, '2027-01')
    expect((await db.budgets.get(id))!).toMatchObject({ deleted: false, amounts: [{ fromMonth: '2027-01', amount: 180_000 }] })
    expect(await db.budgets.count()).toBe(1)
    await expect(saveBudget(food, -5, '2027-01')).rejects.toThrow()
  })

  it('план і ліміти йдуть у файл обміну й повертаються з нього', async () => {
    const itemId = await savePlanItem(rent())
    await saveOccurrence(itemId, '2099-02-01', { skipped: true })
    await saveBudget('preset.expense.food', 200_000, '2026-12')
    await saveTransaction(expense({ planItemId: itemId, dueDate: '2099-01-01' }))
    const before = await readTables()
    const check = await checkImport((await prepareExport('0.5.0')).text)
    expect(check.ok).toBe(true)
    if (!check.ok) return
    expect(check.file.tables.planItems).toEqual(before.planItems)
    await wipe()
    await restoreFromFile(check.file)
    const after = await readTables()
    expect(after.planItems.map((r) => r.id)).toEqual(before.planItems.map((r) => r.id))
    expect(after.occurrences).toHaveLength(1)
    expect(after.budgets).toHaveLength(1)
    expect(after.transactions[0]!).toMatchObject({ planItemId: itemId, dueDate: '2099-01-01' })
  })
})

describe('сценарії «Що якби»', () => {
  beforeEach(() => startFresh(fresh))

  // Дати рахуються від сьогодні: тест не залежить від того, коли його запускають.
  const today = isoOf(new Date())
  const rules = normalizeMonthStarts([{ fromMonth: FIRST_MONTH, day: fresh.monthStartDay }])
  const month = budgetMonthOf(today, rules)
  /** Третій день бюджетного місяця, зсунутого на `shift` від поточного. */
  const dayIn = (shift: number) => addDays(budgetMonthStart(addMonths(month, shift), rules), 2)

  const planned = (over: Partial<PlanItemInput> = {}): PlanItemInput => ({
    name: 'Оренда',
    kind: 'expense',
    categoryId: 'preset.expense.housing.rent',
    memberId: null,
    currency: 'HUF',
    amount: 290_000,
    amountFrom: null,
    schedule: { unit: 'month', every: 1, anchorDate: dayIn(1), weekendShift: 'none' },
    endDate: null,
    setAside: false,
    remindDays: 3,
    loan: null,
    ...over,
  })

  const added = (over: Partial<Extract<ScenarioItemInput, { type: 'add' }>> = {}): ScenarioItemInput => ({
    type: 'add',
    name: '  Кредит за авто  ',
    kind: 'expense',
    categoryId: 'preset.expense.loans',
    memberId: null,
    amount: 62_000,
    schedule: { unit: 'month', every: 1, anchorDate: dayIn(1), weekendShift: 'none' },
    endDate: null,
    ...over,
  })

  /** Те саме, з чого рахує прогноз екран: усе читається з бази. */
  async function forecastInput(): Promise<ForecastInput> {
    const tables = await readTables()
    const household = tables.household[0]!
    const monthStarts = normalizeMonthStarts(household.monthStarts)
    const goalIndex = buildGoalIndex(tables.goals, tables.goalEntries, tables.transactions.filter((t) => t.goalId !== null))
    return {
      household,
      monthStarts,
      reserveFund: normalizeReserveFund(household.reserveFund),
      transactions: alive(tables.transactions),
      checks: alive(tables.balanceChecks),
      categories: alive(tables.categories),
      budgets: alive(tables.budgets),
      index: buildPlanIndex(tables.planItems, tables.occurrences, tables.transactions.filter((t) => t.planItemId !== null)),
      ctx: { monthStarts, rates: alive(tables.rates), baseCurrency: household.baseCurrency },
      goals: goalStates(goalIndex, monthStarts, today),
      today,
    }
  }

  /** План із доходом і двома витратами та сценарій з усіма трьома видами змін. */
  async function seed() {
    const salary = await savePlanItem(
      planned({ name: 'Зарплата', kind: 'income', categoryId: 'preset.income.salary', amount: 650_000 }),
    )
    const rent = await savePlanItem(planned())
    const gym = await savePlanItem(planned({ name: 'Спортзал', categoryId: 'preset.expense.subscriptions', amount: 18_000 }))
    await saveTransaction(expense({ date: today, amount: 9_500 }))
    const id = await saveScenario({ name: '  Нове авто  ', horizonMonths: 12 })
    const loan = await saveScenarioItem(id, added({ endDate: null }))
    const deposit = await saveScenarioItem(
      id,
      added({ name: 'Перший внесок', amount: 450_000, schedule: { unit: 'once', every: 5, anchorDate: dayIn(2), weekendShift: 'none' }, endDate: dayIn(9) }),
    )
    const stop = await saveScenarioItem(id, { type: 'stop', planItemId: gym, fromMonth: addMonths(month, 2) })
    const cheaper = await saveScenarioItem(id, { type: 'amount', planItemId: rent, fromMonth: addMonths(month, 3), amount: 250_000 })
    return { id, salary, rent, gym, items: { loan, deposit, stop, cheaper } }
  }

  it('новий сценарій: назва без пробілів, без пунктів, не перенесений', async () => {
    const id = await saveScenario({ name: '  Нове авто  ', horizonMonths: 6 })
    const me = (await getLocal<string>('memberId'))!
    expect(await db.scenarios.get(id)).toMatchObject({
      name: 'Нове авто',
      horizonMonths: 6,
      items: [],
      appliedDate: null,
      deleted: false,
      createdBy: me,
      baseRev: null,
    })
    await expect(saveScenario({ name: '   ', horizonMonths: 6 })).rejects.toThrow()
    await expect(saveScenario({ name: 'X', horizonMonths: 4 as 3 })).rejects.toThrow()
    await expect(saveScenario({ name: 'X', horizonMonths: 6 }, 'nope')).rejects.toThrow()
  })

  it('назва й горизонт змінюються, пункти при цьому лишаються', async () => {
    const id = await saveScenario({ name: 'Авто', horizonMonths: 12 })
    const itemId = await saveScenarioItem(id, added())
    const before = (await db.scenarios.get(id))!
    await saveScenario({ name: 'Авто в кредит', horizonMonths: 3 }, id)
    const after = (await db.scenarios.get(id))!
    expect(after).toMatchObject({ name: 'Авто в кредит', horizonMonths: 3 })
    expect(after.items.map((item) => item.id)).toEqual([itemId])
    expect(after.rev).not.toBe(before.rev)
  })

  it('пункти: додаються по черзі, змінюються на місці, прибираються', async () => {
    const { id, rent, gym, items } = await seed()
    const scenario = (await db.scenarios.get(id))!
    expect(scenario.items.map((item) => [item.id, item.type])).toEqual([
      [items.loan, 'add'],
      [items.deposit, 'add'],
      [items.stop, 'stop'],
      [items.cheaper, 'amount'],
    ])
    expect(new Set(Object.values(items)).size).toBe(4)
    // Назва без пробілів; разовий платіж не має ні повторення, ні останньої дати.
    expect(scenario.items[0]).toMatchObject({ name: 'Кредит за авто', amount: 62_000 })
    expect(scenario.items[1]).toMatchObject({ schedule: { unit: 'once', every: 1 }, endDate: null })
    expect(scenario.items[2]).toEqual({ type: 'stop', id: items.stop, planItemId: gym, fromMonth: addMonths(month, 2) })

    await saveScenarioItem(id, { type: 'amount', planItemId: rent, fromMonth: addMonths(month, 1), amount: 270_000 }, items.cheaper)
    await removeScenarioItem(id, items.deposit)
    const after = (await db.scenarios.get(id))!
    expect(after.items.map((item) => item.id)).toEqual([items.loan, items.stop, items.cheaper])
    expect(after.items[2]).toMatchObject({ fromMonth: addMonths(month, 1), amount: 270_000 })

    await expect(saveScenarioItem(id, added(), 'nope')).rejects.toThrow()
    await expect(saveScenarioItem('nope', added())).rejects.toThrow()
    await expect(saveScenarioItem(id, added({ amount: 0 }))).rejects.toThrow()
    await expect(saveScenarioItem(id, added({ name: '  ' }))).rejects.toThrow()
    expect((await db.scenarios.get(id))!.items).toHaveLength(3)
  })

  it('у сценарії не більше пунктів, ніж дозволяє файл обміну', async () => {
    const id = await saveScenario({ name: 'Багато', horizonMonths: 3 })
    for (let i = 0; i < SCENARIO_ITEMS_MAX; i++) await saveScenarioItem(id, added({ name: `Платіж ${i + 1}` }))
    await expect(saveScenarioItem(id, added())).rejects.toThrow()
    expect((await db.scenarios.get(id))!.items).toHaveLength(SCENARIO_ITEMS_MAX)
    // Наявний пункт змінити можна й тоді.
    const first = (await db.scenarios.get(id))!.items[0]!.id
    await saveScenarioItem(id, added({ name: 'Інша назва' }), first)
    expect((await db.scenarios.get(id))!.items[0]).toMatchObject({ name: 'Інша назва' })
  })

  it('сценарій не змінює справжніх записів і плану, доки його не перенесли', async () => {
    await saveBudget('preset.expense.food', 200_000, month)
    const goalId = await saveGoal({
      name: 'Подорож',
      emoji: '✈️',
      targetAmount: 600_000,
      targetDate: dayIn(7),
      categoryId: 'preset.expense.leisure',
      memberId: null,
    })
    await saveGoalEntry({ goalId, date: today, amount: 40_000, note: '' })
    const watched = ['transactions', 'planItems', 'occurrences', 'budgets', 'goals', 'goalEntries', 'household', 'members', 'categories', 'rates', 'balanceChecks'] as const
    const snapshot = async () => {
      const tables = await readTables()
      return JSON.stringify(watched.map((name) => tables[name]))
    }
    const empty = await snapshot()
    const { id, items } = await seed()
    const before = await snapshot()
    // Сам посів додав платежі й запис; далі порівнюється те, що було після нього.
    expect(before).not.toBe(empty)

    const input = await forecastInput()
    const baseline = forecast({ ...input, months: 12 })
    const result = runScenario(input, (await db.scenarios.get(id))!)
    expect(result.base).toEqual(baseline)
    expect(result.scenario.months).not.toEqual(baseline.months)
    expect(result.plan.created).toHaveLength(2)
    expect(result.plan.updated).toHaveLength(2)

    await saveScenario({ name: 'Нове авто (2)', horizonMonths: 6 }, id)
    await saveScenarioItem(id, added({ amount: 70_000 }), items.loan)
    await removeScenarioItem(id, items.stop)
    runScenario(await forecastInput(), (await db.scenarios.get(id))!)
    await deleteScenario(id)

    expect(await snapshot()).toBe(before)
    expect(forecast({ ...(await forecastInput()), months: 12 })).toEqual(baseline)
  })

  it('після перенесення в план прогноз дорівнює прогнозу сценарію', async () => {
    const { id, gym, rent, items } = await seed()
    const goalId = await saveGoal({
      name: 'Подорож',
      emoji: '✈️',
      targetAmount: 600_000,
      targetDate: dayIn(7),
      categoryId: 'preset.expense.leisure',
      memberId: null,
    })
    await saveGoalEntry({ goalId, date: today, amount: 40_000, note: '' })
    for (const horizonMonths of [3, 6, 12] as const) {
      const expected = runScenario(await forecastInput(), { horizonMonths, items: (await db.scenarios.get(id))!.items })
      expect(expected.scenario.months, `${horizonMonths}`).toHaveLength(horizonMonths)
    }
    const expected = runScenario(await forecastInput(), (await db.scenarios.get(id))!)
    const transactions = (await readTables()).transactions

    expect(await transferScenario(id)).toEqual({ created: 2, updated: 2 })

    const after = await forecastInput()
    expect(forecast({ ...after, months: 12 })).toEqual(expected.scenario)
    for (const months of [3, 6]) {
      expect(forecast({ ...after, months }).months).toEqual(expected.scenario.months.slice(0, months))
    }
    // Справжні записи перенесення не чіпає: змінюється лише план.
    expect((await readTables()).transactions).toEqual(transactions)

    // Нові платежі мають ідентифікатори своїх пунктів і позначку «хто вніс».
    const me = (await getLocal<string>('memberId'))!
    expect(await db.planItems.get(items.loan)).toMatchObject({
      name: 'Кредит за авто',
      kind: 'expense',
      rhythm: 'fixed',
      currency: 'HUF',
      amounts: [{ fromMonth: FIRST_MONTH, amount: 62_000 }],
      active: true,
      deleted: false,
      createdBy: me,
    })
    expect(await db.planItems.get(items.deposit)).toMatchObject({ rhythm: 'oneoff', schedule: { unit: 'once' }, endDate: null })
    expect((await db.planItems.get(gym))!.endDate).not.toBeNull()
    expect((await db.planItems.get(rent))!.amounts).toEqual([
      { fromMonth: FIRST_MONTH, amount: 290_000 },
      { fromMonth: addMonths(month, 3), amount: 250_000 },
    ])

    // Після перенесення сценарій нічого не додає до плану: різниці з прогнозом немає.
    const applied = (await db.scenarios.get(id))!
    expect(applied.appliedDate).toBe(today)
    const again = runScenario(after, applied)
    expect(again.scenario).toEqual(again.base)
    expect(again.total.endBalance.diff).toBe(0)
  })

  it('перенесений сценарій більше не змінюється й не переноситься вдруге; прибрати його можна, платежі лишаються', async () => {
    const { id, items } = await seed()
    await transferScenario(id)
    const plan = (await readTables()).planItems
    await expect(transferScenario(id)).rejects.toBeInstanceOf(ScenarioAppliedError)
    await expect(saveScenarioItem(id, added())).rejects.toBeInstanceOf(ScenarioAppliedError)
    await expect(saveScenarioItem(id, added(), items.loan)).rejects.toBeInstanceOf(ScenarioAppliedError)
    await expect(removeScenarioItem(id, items.loan)).rejects.toBeInstanceOf(ScenarioAppliedError)
    expect((await readTables()).planItems).toEqual(plan)

    // Назву перенесеного сценарію змінити можна: на план це не впливає.
    await saveScenario({ name: 'Авто (перенесено)', horizonMonths: 12 }, id)
    await deleteScenario(id)
    expect((await db.scenarios.get(id))!.deleted).toBe(true)
    expect((await readTables()).planItems).toEqual(plan)
    await expect(transferScenario(id)).rejects.toThrow()
  })

  it('пункти, яким нічого змінювати, пропускаються: прибраний платіж, уже зупинений, та сама сума', async () => {
    const rent = await savePlanItem(planned())
    const gone = await savePlanItem(planned({ name: 'Старий платіж' }))
    await deletePlanItem(gone)
    const id = await saveScenario({ name: 'Нічого', horizonMonths: 3 })
    await saveScenarioItem(id, { type: 'stop', planItemId: gone, fromMonth: month })
    await saveScenarioItem(id, { type: 'amount', planItemId: rent, fromMonth: month, amount: 290_000 })
    const result = runScenario(await forecastInput(), (await db.scenarios.get(id))!)
    expect(result.plan.skipped.map((skip) => skip.reason)).toEqual(['missing', 'idle'])
    expect(result.scenario).toEqual(result.base)
    const before = (await readTables()).planItems
    expect(await transferScenario(id)).toEqual({ created: 0, updated: 0 })
    expect((await readTables()).planItems).toEqual(before)
    expect((await db.scenarios.get(id))!.appliedDate).toBe(today)
  })

  it('два телефони перенесли той самий сценарій: після обміну платіж один, а не два', async () => {
    const { id, items } = await seed()
    await setLocal('deviceId', 'device-a')
    const draft = (await prepareExport('0.8.0')).text
    await transferScenario(id)
    const mine = await readTables()
    const exported = (await prepareExport('0.8.0')).text

    // Другий телефон: та сама база до перенесення, і там сценарій теж перенесли.
    await wipe()
    await setLocal('deviceId', 'device-b')
    const start = await checkImport(draft)
    expect(start.ok).toBe(true)
    if (!start.ok) return
    await restoreFromFile(start.file)
    await chooseMe((await db.members.toArray()).find((m) => m.name === 'Єва')!.id)
    await transferScenario(id)
    const check = await checkImport(exported)
    expect(check.ok).toBe(true)
    if (!check.ok) return
    const preview = await previewImport(check.file)
    expect(preview.mode).toBe('merge')
    // Обидва телефони зробили однакову правку: вирішувати нічого, береться версія з файлу.
    expect(preview.plan!.items).toEqual([])
    await mergeFromFile(check.file, {})

    const merged = await readTables()
    expect(merged.planItems.filter((row) => row.id === items.loan)).toHaveLength(1)
    expect(merged.planItems.filter((row) => row.name === 'Кредит за авто' && !row.deleted)).toHaveLength(1)
    const strip = (rows: readonly PlanItemRow[]) =>
      [...rows].sort((a, b) => a.id.localeCompare(b.id)).map(({ baseRev: _base, ...rest }) => rest)
    expect(strip(merged.planItems)).toEqual(strip(mine.planItems))
  })

  it('тип і персонаж нового платежу зі сценарію не видаляються, а йдуть в архів', async () => {
    const cat = (await db.members.toArray()).find((m) => m.name === 'Мурчик')!
    const id = await saveScenario({ name: 'Ще один кіт', horizonMonths: 12 })
    const itemId = await saveScenarioItem(id, added({ name: 'Корм', categoryId: 'preset.expense.pets.petfood', memberId: cat.id }))
    expect(await removeMember(cat.id)).toBe('archive')
    const plan = await removeCategory('preset.expense.pets')
    expect(plan.archive.sort()).toEqual(['preset.expense.pets', 'preset.expense.pets.petfood'])
    expect(plan.remove).toContain('preset.expense.pets.vet')

    // Без пункту вони нічим не зайняті: їх можна прибрати зовсім.
    await restoreMember(cat.id)
    await restoreCategory('preset.expense.pets.petfood')
    await removeScenarioItem(id, itemId)
    expect(await removeMember(cat.id)).toBe('remove')
    expect((await removeCategory('preset.expense.pets')).archive).toEqual([])
  })

  it('автор сценарію не видаляється, а йде в архів', async () => {
    const eve = (await db.members.toArray()).find((m) => m.name === 'Єва')!
    const me = (await getLocal<string>('memberId'))!
    await chooseMe(eve.id)
    const id = await saveScenario({ name: 'Від Єви', horizonMonths: 3 })
    await chooseMe(me)
    expect(await removeMember(eve.id)).toBe('archive')
    await restoreMember(eve.id)
    await chooseMe(eve.id)
    await deleteScenario(id)
    await chooseMe(me)
    // Видалений сценарій автора не тримає, але позначка «хто видалив» лишається в самому записі.
    expect(await removeMember(eve.id)).toBe('remove')
  })

  it('сценарії йдуть у файл обміну й повертаються з нього', async () => {
    const { id } = await seed()
    const other = await saveScenario({ name: 'Порожній', horizonMonths: 3 })
    await transferScenario(other)
    const before = await readTables()
    const check = await checkImport((await prepareExport('0.8.0')).text)
    expect(check.ok).toBe(true)
    if (!check.ok) return
    expect(check.file.formatVersion).toBe(FORMAT_VERSION)
    expect(check.file.tables.scenarios).toHaveLength(2)
    await wipe()
    await restoreFromFile(check.file)
    const after = await readTables()
    const strip = (rows: readonly Tables['scenarios'][number][]) =>
      [...rows].sort((a, b) => a.id.localeCompare(b.id)).map(({ baseRev: _base, ...rest }) => rest)
    expect(strip(after.scenarios)).toEqual(strip(before.scenarios))
    expect(after.scenarios.find((row) => row.id === id)!.items).toHaveLength(4)
    expect(after.scenarios.find((row) => row.id === other)!.appliedDate).toBe(today)
  })
})
