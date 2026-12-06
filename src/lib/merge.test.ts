import { describe, expect, it } from 'vitest'
import { seedCategories } from './categories'
import { prepareRestore } from './exchange'
import { generateFakeData } from './fakeData'
import { buildGoalIndex, goalState } from './goals'
import {
  GROUP_CHOICES,
  MERGE_GROUPS,
  acceptAll,
  applyMerge,
  choiceOf,
  classify,
  differingFields,
  planMerge,
  resolveChoices,
  undecided,
  type AnyRecord,
  type MergeChoice,
  type MergeChoices,
  type MergeItem,
  type MergePlan,
} from './merge'
import {
  HOUSEHOLD_ID,
  TABLE_NAMES,
  budgetId,
  emptyTables,
  occurrenceId,
  type BalanceCheck,
  type Budget,
  type Category,
  type Goal,
  type GoalEntry,
  type Household,
  type Member,
  type Occurrence,
  type PlanItem,
  type Scenario,
  type ScenarioItem,
  type Tables,
  type Transaction,
} from './model'
import { FIRST_MONTH } from './month'
import { createRecord, deleteRecord, updateRecord, type Stamp } from './record'

let counter = 0
/** Позначка правки з передбачуваними `id` та `rev`. */
const stamp = (by: string | null = 'adam', now = '2026-12-05T10:00:00.000Z'): Stamp => ({
  by,
  now,
  uid: () => `id-${++counter}`,
  rev: () => `rev-${++counter}`,
})

const sync = (id: string, rev: string, baseRev: string | null) => ({
  id,
  rev,
  baseRev,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  createdBy: 'adam',
  updatedBy: 'adam',
  deleted: false,
})

const tx = (id: string, rev: string, baseRev: string | null, over: Partial<Transaction> = {}): Transaction => ({
  ...sync(id, rev, baseRev),
  date: '2026-12-01',
  kind: 'expense',
  amount: 1000,
  currency: 'HUF',
  baseAmount: 1000,
  categoryId: 'preset.expense.food',
  rhythm: 'variable',
  memberId: null,
  note: '',
  planItemId: null,
  dueDate: null,
  goalId: null,
  ...over,
})

const member = (id: string, rev: string, baseRev: string | null, over: Partial<Member> = {}): Member => ({
  ...sync(id, rev, baseRev),
  name: id,
  kind: 'adult',
  emoji: '🧑',
  color: '#0f766e',
  archived: false,
  ...over,
})

const category = (id: string, rev: string, baseRev: string | null, over: Partial<Category> = {}): Category => ({
  ...sync(id, rev, baseRev),
  name: id,
  presetKey: null,
  emoji: '📦',
  parentId: null,
  kind: 'expense',
  defaultRhythm: 'variable',
  defaultMemberId: null,
  order: 10,
  archived: false,
  ...over,
})

const household = (rev: string, baseRev: string | null, over: Partial<Household> = {}): Household => ({
  ...sync(HOUSEHOLD_ID, rev, baseRev),
  baseCurrency: 'HUF',
  currencies: ['HUF'],
  openingBalance: 0,
  openingDate: null,
  monthStarts: [{ fromMonth: FIRST_MONTH, day: 1 }],
  reserveFund: [],
  ...over,
})

const check = (id: string, rev: string, baseRev: string | null, over: Partial<BalanceCheck> = {}): BalanceCheck => ({
  ...sync(id, rev, baseRev),
  date: '2026-12-03',
  amount: 500_000,
  note: '',
  ...over,
})

const planItem = (id: string, rev: string, baseRev: string | null, over: Partial<PlanItem> = {}): PlanItem => ({
  ...sync(id, rev, baseRev),
  name: id,
  kind: 'expense',
  categoryId: 'preset.expense.housing',
  rhythm: 'fixed',
  memberId: null,
  currency: 'HUF',
  amounts: [{ fromMonth: FIRST_MONTH, amount: 290_000 }],
  schedule: { unit: 'month', every: 1, anchorDate: '2026-01-01', weekendShift: 'none' },
  startDate: null,
  endDate: null,
  setAside: false,
  remindDays: 3,
  active: true,
  loan: null,
  ...over,
})

const occurrence = (planItemId: string, dueDate: string, rev: string, baseRev: string | null, over: Partial<Occurrence> = {}): Occurrence => ({
  ...sync(occurrenceId(planItemId, dueDate), rev, baseRev),
  planItemId,
  dueDate,
  date: null,
  skipped: true,
  amount: null,
  ...over,
})

const budget = (categoryId: string, rev: string, baseRev: string | null, amount = 200_000): Budget => ({
  ...sync(budgetId(categoryId), rev, baseRev),
  categoryId,
  amounts: [{ fromMonth: '2026-10', amount }],
})

const goal = (id: string, rev: string, baseRev: string | null, over: Partial<Goal> = {}): Goal => ({
  ...sync(id, rev, baseRev),
  name: id,
  emoji: '✈️',
  targetAmount: 600_000,
  targetDate: '2027-06-10',
  categoryId: 'preset.expense.leisure',
  memberId: null,
  closedDate: null,
  ...over,
})

const goalEntry = (id: string, goalId: string, rev: string, baseRev: string | null, over: Partial<GoalEntry> = {}): GoalEntry => ({
  ...sync(id, rev, baseRev),
  goalId,
  date: '2026-12-02',
  amount: 50_000,
  note: '',
  ...over,
})

const addItem = (id: string, over: Partial<Extract<ScenarioItem, { type: 'add' }>> = {}): ScenarioItem => ({
  type: 'add',
  id,
  name: id,
  kind: 'expense',
  categoryId: 'preset.expense.loans',
  memberId: null,
  amount: 62_000,
  schedule: { unit: 'month', every: 1, anchorDate: '2027-01-15', weekendShift: 'none' },
  endDate: null,
  ...over,
})

const scenario = (id: string, rev: string, baseRev: string | null, over: Partial<Scenario> = {}): Scenario => ({
  ...sync(id, rev, baseRev),
  name: id,
  horizonMonths: 12,
  items: [],
  appliedDate: null,
  ...over,
})

const tables = (over: Partial<Tables> = {}): Tables => ({ ...emptyTables(), ...over })
const withTx = (...list: Transaction[]) => tables({ transactions: list })

const only = (plan: MergePlan): MergeItem => {
  expect(plan.items).toHaveLength(1)
  return plan.items[0]!
}

const pick = (plan: MergePlan, choose: (item: MergeItem) => MergeChoice | undefined): Record<string, MergeChoice> => {
  const out: Record<string, MergeChoice> = {}
  for (const item of plan.items) {
    const choice = choose(item)
    if (choice) out[item.key] = choice
  }
  return out
}

const byId = <T extends { id: string }>(rows: readonly T[]) => [...rows].sort((a, b) => (a.id < b.id ? -1 : 1))

/** Дані без `baseRev`: він у кожного телефона свій, а все інше після обміну має збігатися. */
const content = (data: Tables) => {
  const out: Record<string, unknown[]> = {}
  for (const name of TABLE_NAMES) out[name] = byId<AnyRecord>(data[name]).map(({ baseRev: _base, ...rest }) => rest)
  return out
}

describe('таблиця правил', () => {
  it('1: локального запису немає', () => {
    expect(classify(undefined, { rev: 'a1', baseRev: null })).toEqual({ rule: 1, action: 'add' })
  })

  it('2: rev у файлі й локально однакові', () => {
    expect(classify({ rev: 'a1', baseRev: null }, { rev: 'a1', baseRev: 'a1' })).toEqual({ rule: 2, action: 'same' })
  })

  it('3: локальний rev дорівнює локальному baseRev — у мене без змін', () => {
    expect(classify({ rev: 'v', baseRev: 'v' }, { rev: 'a1', baseRev: 'v' })).toEqual({ rule: 3, action: 'theirs' })
  })

  it('4: baseRev із файлу дорівнює локальному rev — зміна зроблена поверх моєї версії', () => {
    expect(classify({ rev: 'a1', baseRev: null }, { rev: 'b1', baseRev: 'a1' })).toEqual({ rule: 4, action: 'theirs' })
  })

  it('5: локальний baseRev дорівнює rev із файлу — моя версія новіша', () => {
    expect(classify({ rev: 'a2', baseRev: 'a1' }, { rev: 'a1', baseRev: 'v' })).toEqual({ rule: 5, action: 'mine' })
  })

  it('6: у файлі rev дорівнює baseRev — на іншому телефоні запис не змінювали', () => {
    expect(classify({ rev: 'a2', baseRev: null }, { rev: 'a1', baseRev: 'a1' })).toEqual({ rule: 6, action: 'mine' })
  })

  it('7: усе інше — запис змінили обоє', () => {
    expect(classify({ rev: 'a1', baseRev: 'v' }, { rev: 'b1', baseRev: 'v' })).toEqual({ rule: 7, action: 'conflict' })
    expect(classify({ rev: 'a1', baseRev: null }, { rev: 'b1', baseRev: null })).toEqual({ rule: 7, action: 'conflict' })
  })

  it('спрацьовує перше правило згори', () => {
    // І в мене без змін, і на іншому телефоні без змін: версії різні, тож береться версія з файлу.
    expect(classify({ rev: 'v1', baseRev: 'v1' }, { rev: 'v2', baseRev: 'v2' }).rule).toBe(3)
    // Правило 4 раніше за 5.
    expect(classify({ rev: 'a', baseRev: 'b' }, { rev: 'b', baseRev: 'a' }).rule).toBe(4)
    // Однакова версія важить більше за будь-які baseRev.
    expect(classify({ rev: 'a', baseRev: 'a' }, { rev: 'a', baseRev: null }).rule).toBe(2)
  })
})

describe('групи на екрані імпорту', () => {
  it('правило 1: новий запис — «Нові», за замовчуванням прийняти', () => {
    const plan = planMerge(withTx(), withTx(tx('t1', 'a1', null)))
    const item = only(plan)
    expect(item).toMatchObject({ table: 'transactions', group: 'new', rule: 1, local: null, defaultChoice: 'accept' })
    expect(plan.counts).toEqual({ new: 1, changed: 0, deleted: 0, conflict: 0, duplicate: 0 })
  })

  it('правило 1: видалений запис, якого в мене немає, зберігається без показу', () => {
    const plan = planMerge(withTx(), withTx(tx('t1', 'a2', 'a1', { deleted: true })))
    expect(plan.items).toEqual([])
    expect(plan.silent).toEqual([{ table: 'transactions', record: tx('t1', 'a2', 'a2', { deleted: true }) }])
  })

  it('правило 2: однакова версія не показується, локальний baseRev стає рівним rev', () => {
    const plan = planMerge(withTx(tx('t1', 'a1', null)), withTx(tx('t1', 'a1', 'a1')))
    expect(plan.items).toEqual([])
    expect(plan.silent).toEqual([{ table: 'transactions', record: tx('t1', 'a1', 'a1') }])
    // Коли baseRev уже такий, зберігати нічого.
    expect(planMerge(withTx(tx('t1', 'a1', 'a1')), withTx(tx('t1', 'a1', null))).silent).toEqual([])
  })

  it('правило 3: у мене без змін — «Змінені на іншому телефоні», прийняти', () => {
    const plan = planMerge(withTx(tx('t1', 'v', 'v')), withTx(tx('t1', 'a1', 'v', { amount: 1500, baseAmount: 1500 })))
    const item = only(plan)
    expect(item).toMatchObject({ group: 'changed', rule: 3, defaultChoice: 'accept' })
    expect(item.diff.sort()).toEqual(['amount', 'baseAmount'])
  })

  it('правило 4: зміна поверх моєї версії — «Змінені на іншому телефоні», прийняти', () => {
    const plan = planMerge(withTx(tx('t1', 'a1', null)), withTx(tx('t1', 'b1', 'a1', { note: 'ринок' })))
    expect(only(plan)).toMatchObject({ group: 'changed', rule: 4, defaultChoice: 'accept', diff: ['note'] })
  })

  it('правило 5: моя версія новіша — не показується й нічого не змінює', () => {
    const plan = planMerge(withTx(tx('t1', 'a2', 'a1', { note: 'моє' })), withTx(tx('t1', 'a1', 'v')))
    expect(plan.items).toEqual([])
    expect(plan.silent).toEqual([])
  })

  it('правило 6: на іншому телефоні без змін — не показується, спільна версія запам\'ятовується', () => {
    const mine = tx('t1', 'a2', null, { note: 'виправив після експорту' })
    const plan = planMerge(withTx(mine), withTx(tx('t1', 'a1', 'a1')))
    expect(plan.items).toEqual([])
    expect(plan.silent).toEqual([{ table: 'transactions', record: { ...mine, baseRev: 'a1' } }])
  })

  it('правило 7: запис змінили обоє — «Конфлікти», вибір обов\'язковий, видно обидві версії', () => {
    const mine = tx('t1', 'a1', 'v', { amount: 1200, baseAmount: 1200 })
    const theirs = tx('t1', 'b1', 'v', { note: 'з іншого телефона', updatedBy: 'eve' })
    const plan = planMerge(withTx(mine), withTx(theirs))
    const item = only(plan)
    expect(item).toMatchObject({ group: 'conflict', rule: 7, defaultChoice: null })
    expect(item.local).toEqual(mine)
    expect(item.incoming).toEqual(theirs)
    expect(item.diff.sort()).toEqual(['amount', 'baseAmount', 'note'])
    expect(undecided(plan, {})).toEqual([item])
    expect(undecided(plan, { [item.key]: 'skip' })).toEqual([])
  })

  it('версія з файлу видалена — «Видалені», чекає підтвердження', () => {
    const plan = planMerge(withTx(tx('t1', 'v', 'v')), withTx(tx('t1', 'a1', 'v', { deleted: true })))
    const item = only(plan)
    expect(item).toMatchObject({ group: 'deleted', rule: 3, defaultChoice: null, diff: ['deleted'] })
    expect(undecided(plan, {})).toHaveLength(1)
  })

  it('видалено на іншому телефоні, а в мене змінено — конфлікт', () => {
    const plan = planMerge(withTx(tx('t1', 'a1', 'v', { note: 'моє' })), withTx(tx('t1', 'b1', 'v', { deleted: true })))
    expect(only(plan)).toMatchObject({ group: 'conflict', rule: 7 })
  })

  it('у мене видалено, а на іншому телефоні повернуто поверх мого видалення — «Змінені»', () => {
    const plan = planMerge(withTx(tx('t1', 'a1', 'v', { deleted: true })), withTx(tx('t1', 'b1', 'a1')))
    expect(only(plan)).toMatchObject({ group: 'changed', rule: 4, diff: ['deleted'] })
  })

  it('обидва видалили або зробили однакову правку — не показується, береться версія з файлу', () => {
    const bothDeleted = planMerge(
      withTx(tx('t1', 'a1', 'v', { deleted: true, note: 'моє' })),
      withTx(tx('t1', 'b1', 'v', { deleted: true })),
    )
    expect(bothDeleted.items).toEqual([])
    expect(bothDeleted.silent).toEqual([{ table: 'transactions', record: tx('t1', 'b1', 'b1', { deleted: true }) }])

    const sameEdit = planMerge(withTx(tx('t1', 'a1', 'v', { note: 'кава' })), withTx(tx('t1', 'b1', 'v', { note: 'кава' })))
    expect(sameEdit.items).toEqual([])
    expect(sameEdit.silent).toEqual([{ table: 'transactions', record: tx('t1', 'b1', 'b1', { note: 'кава' }) }])
  })

  it('записів, яких немає у файлі, злиття не чіпає', () => {
    const local = withTx(tx('mine', 'm1', null), tx('t1', 'a1', 'a1'))
    const result = applyMerge(local, withTx(tx('t1', 'a1', 'a1')), {}, stamp())
    expect(result.tables).toEqual(local)
    expect(result.puts).toEqual(emptyTables())
    expect(result.changed).toBe(false)
  })

  it('порядок показу: налаштування й довідники, далі план і записи — найновіші зверху', () => {
    const incoming = tables({
      household: [household('h2', 'h1', { openingBalance: 5 })],
      members: [member('eve', 'm1', null)],
      categories: [category('c1', 'c1', null)],
      balanceChecks: [check('k1', 'k1', null)],
      planItems: [planItem('rent', 'p1', null)],
      budgets: [budget('c1', 'b1', null)],
      occurrences: [occurrence('rent', '2026-11-01', 'o1', null), occurrence('rent', '2027-01-01', 'o2', null, { date: '2027-01-05' })],
      transactions: [tx('old', 'o1', null, { date: '2026-11-20' }), tx('new', 'n1', null, { date: '2026-12-04' })],
    })
    const plan = planMerge(tables({ household: [household('h1', 'h1')] }), incoming)
    expect(plan.items.map((i) => `${i.table}/${i.incoming.id}`)).toEqual([
      'household/household',
      'members/eve',
      'categories/c1',
      'balanceChecks/k1',
      'planItems/rent',
      'budgets/budget:c1',
      'occurrences/occ:rent:2027-01-01',
      'occurrences/occ:rent:2026-11-01',
      'transactions/new',
      'transactions/old',
    ])
  })

  it('кожна група має свій набір варіантів', () => {
    for (const group of MERGE_GROUPS) expect(GROUP_CHOICES[group]).toContain('skip')
    expect(GROUP_CHOICES.new).not.toContain('keep')
  })
})

describe('відмінні поля', () => {
  it('службові поля не рахуються, вкладені значення порівнюються за вмістом', () => {
    const a = household('h1', null, { reserveFund: [{ fromMonth: '2026-01', amount: 100 }] })
    const b = { ...household('h2', 'h1', { reserveFund: [{ fromMonth: '2026-01', amount: 100 }] }), updatedAt: 'T2', updatedBy: 'eve' }
    expect(differingFields(a, b)).toEqual([])
    expect(differingFields(a, { ...b, reserveFund: [{ fromMonth: '2026-01', amount: 200 }], openingDate: '2026-12-01' }).sort()).toEqual([
      'openingDate',
      'reserveFund',
    ])
  })
})

describe('наслідки вибору', () => {
  const mine = tx('t1', 'a1', 'v', { amount: 1200, baseAmount: 1200 })
  const theirs = tx('t1', 'b1', 'v', { note: 'з іншого телефона', updatedBy: 'eve' })
  const key = only(planMerge(withTx(mine), withTx(theirs))).key

  it('«Прийняти»: локальний запис стає копією запису з файлу, baseRev дорівнює rev із файлу', () => {
    const result = applyMerge(withTx(mine), withTx(theirs), { [key]: 'accept' }, stamp())
    expect(result.tables.transactions).toEqual([{ ...theirs, baseRev: 'b1' }])
    expect(result.puts.transactions).toEqual([{ ...theirs, baseRev: 'b1' }])
    expect(result).toMatchObject({ accepted: 1, kept: 0, skipped: 0, changed: true, outgoing: 0 })
  })

  it('«Лишити мою»: новий rev, baseRev дорівнює rev із файлу, вміст мій; на другому телефоні це звичайна зміна', () => {
    const result = applyMerge(withTx(mine), withTx(theirs), { [key]: 'keep' }, stamp('adam', '2026-12-06T09:00:00.000Z'))
    const kept = result.tables.transactions[0]!
    expect(kept).toEqual({ ...mine, rev: kept.rev, baseRev: 'b1' })
    expect(kept.rev).not.toBe('a1')
    expect(result).toMatchObject({ accepted: 0, kept: 1, changed: true, outgoing: 1 })
    // Другий телефон: правило 4 — зміна поверх його версії, без конфлікту.
    expect(only(planMerge(withTx(theirs), result.tables))).toMatchObject({ group: 'changed', rule: 4, defaultChoice: 'accept' })
  })

  it('«Пропустити»: запис не змінюється й з\'являється знову при наступному імпорті', () => {
    const result = applyMerge(withTx(mine), withTx(theirs), { [key]: 'skip' }, stamp())
    expect(result.tables.transactions).toEqual([mine])
    expect(result).toMatchObject({ skipped: 1, changed: false })
    expect(only(planMerge(result.tables, withTx(theirs))).group).toBe('conflict')
  })

  it('без вибору береться вибір за замовчуванням, а де його немає — запис пропускається', () => {
    const local = withTx(mine, tx('t2', 'v2', 'v2'))
    const incoming = withTx(theirs, tx('t2', 'b2', 'v2', { note: 'змінено' }), tx('t3', 'b3', null))
    const result = applyMerge(local, incoming, {}, stamp())
    expect(byId(result.tables.transactions).map((t) => t.rev)).toEqual(['a1', 'b2', 'b3'])
    expect(result).toMatchObject({ accepted: 2, skipped: 1 })
  })

  it('вибір діє лише на ті версії, які бачив користувач', () => {
    // Доки екран був відкритий, запис у мене змінився: старий вибір «Прийняти» вже не про нього.
    const changedSince = withTx({ ...mine, rev: 'a2', note: 'щойно виправив' })
    const result = applyMerge(changedSince, withTx(theirs), { [key]: 'accept' }, stamp())
    expect(result.tables).toEqual(changedSince)
    expect(result.skipped).toBe(1)
  })

  it('невідомий для групи вибір не застосовується', () => {
    const plan = planMerge(withTx(), withTx(tx('t1', 'a1', null)))
    expect(choiceOf(only(plan), { [only(plan).key]: 'keep' })).toBe('accept')
  })

  it('«Прийняти все» діє на нові, змінені й видалені, але не на конфлікти й дублі', () => {
    const local = withTx(mine, tx('t2', 'v2', 'v2'), tx('t4', 'v4', 'v4'), tx('twin', 'w1', null, { amount: 777, baseAmount: 777 }))
    const incoming = withTx(
      theirs,
      tx('t2', 'b2', 'v2', { note: 'змінено' }),
      tx('t3', 'b3', null),
      tx('t4', 'b4', 'v4', { deleted: true }),
      tx('dup', 'd1', null, { amount: 777, baseAmount: 777 }),
    )
    const plan = planMerge(local, incoming)
    expect(plan.counts).toEqual({ new: 1, changed: 1, deleted: 1, conflict: 1, duplicate: 1 })
    const choices = acceptAll(plan, { 'чужий ключ': 'skip' })
    expect(undecided(plan, choices).map((i) => i.group).sort()).toEqual(['conflict', 'duplicate'])
    expect(Object.values(choices).filter((c) => c === 'accept')).toHaveLength(3)
    expect(choices['чужий ключ']).toBe('skip')
  })

  it('нова база береться з правилом за замовчуванням: файл іншого телефона приймається цілком', () => {
    const fake = generateFakeData({ today: '2026-12-05', months: 2 })
    const empty = tables({ household: [] })
    const plan = planMerge(empty, fake.tables)
    expect(undecided(plan, {})).toEqual([])
    const result = applyMerge(empty, fake.tables, {}, stamp())
    expect(content(result.tables)).toEqual(content(fake.tables))
    expect(result.outgoing).toBe(0)
  })
})

describe('можливі дублі', () => {
  const coffee = { date: '2026-12-04', amount: 1800, baseAmount: 1800, categoryId: 'preset.expense.food.cafe' } as const

  it('новий запис, що збігається з моїм за датою, сумою, валютою, видом і типом', () => {
    const mine = tx('mine', 'm1', null, { ...coffee, note: 'кава' })
    const theirs = tx('theirs', 't1', null, { ...coffee, memberId: 'eve', createdBy: 'eve' })
    const item = only(planMerge(withTx(mine), withTx(theirs)))
    expect(item).toMatchObject({ group: 'duplicate', defaultChoice: null, local: null, twin: mine })
  })

  it('інша дата, сума, валюта, вид чи тип — не дубль', () => {
    const mine = tx('mine', 'm1', null, coffee)
    for (const over of [
      { date: '2026-12-03' },
      { amount: 1900 },
      { currency: 'EUR' },
      { kind: 'income' },
      { categoryId: 'preset.expense.food' },
    ] as Partial<Transaction>[]) {
      expect(only(planMerge(withTx(mine), withTx(tx('theirs', 't1', null, { ...coffee, ...over })))).group).toBe('new')
    }
  })

  it('мій запис, про який другий телефон уже знає, парою не стає: дві однакові покупки — не дубль', () => {
    const first = tx('first', 'f1', 'f1', coffee)
    const plan = planMerge(withTx(first), withTx(first, tx('second', 's1', null, coffee)))
    expect(only(plan).group).toBe('new')
  })

  it('видалений мій запис парою не стає', () => {
    const plan = planMerge(withTx(tx('mine', 'm1', null, { ...coffee, deleted: true })), withTx(tx('theirs', 't1', null, coffee)))
    expect(only(plan).group).toBe('new')
  })

  it('пари складаються один до одного: дві покупки у файлі проти однієї моєї — один можливий дубль', () => {
    const plan = planMerge(
      withTx(tx('mine', 'm1', null, coffee)),
      withTx(
        tx('a', 'a1', null, { ...coffee, createdAt: '2026-12-04T09:00:00.000Z' }),
        tx('b', 'b1', null, { ...coffee, createdAt: '2026-12-04T15:00:00.000Z' }),
      ),
    )
    expect(plan.counts).toMatchObject({ duplicate: 1, new: 1 })
    expect(plan.items.find((i) => i.group === 'duplicate')!.incoming.id).toBe('a')
  })

  it('«Лишити обидві»: запис із файлу приймається як новий', () => {
    const local = withTx(tx('mine', 'm1', null, coffee))
    const incoming = withTx(tx('theirs', 't1', null, coffee))
    const result = applyMerge(local, incoming, pick(planMerge(local, incoming), () => 'accept'), stamp())
    expect(byId(result.tables.transactions).map((t) => [t.id, t.deleted, t.baseRev])).toEqual([
      ['mine', false, null],
      ['theirs', false, 't1'],
    ])
    expect(result.accepted).toBe(1)
  })

  it('«Це дубль»: запис із файлу зберігається видаленим і йде на другий телефон як видалення, а мій — як новий', () => {
    const mine = tx('mine', 'm1', null, coffee)
    const theirs = tx('theirs', 't1', null, { ...coffee, createdBy: 'eve', updatedBy: 'eve' })
    const local = withTx(mine)
    const incoming = withTx(theirs)
    const now = '2026-12-06T08:00:00.000Z'
    const result = applyMerge(local, incoming, pick(planMerge(local, incoming), () => 'keep'), stamp('adam', now))
    const saved = result.tables.transactions.find((t) => t.id === 'theirs')!
    expect(saved).toMatchObject({ deleted: true, baseRev: 't1', updatedBy: 'adam', updatedAt: now, createdBy: 'eve' })
    expect(saved.rev).not.toBe('t1')
    expect(result).toMatchObject({ duplicates: 1, accepted: 0, changed: true, outgoing: 2 })

    // Другий телефон: його запис видалено (чекає підтвердження), мій приходить новим, а не дублем.
    const back = planMerge(incoming, result.tables)
    expect(back.items.map((i) => [i.incoming.id, i.group]).sort()).toEqual([
      ['mine', 'new'],
      ['theirs', 'deleted'],
    ])
    const settled = applyMerge(incoming, result.tables, acceptAll(back), stamp('eve'))
    expect(content(settled.tables)).toEqual(content(result.tables))
    expect(settled.outgoing).toBe(0)
  })

  it('«Пропустити»: нічого не зберігається, пара з\'явиться знову', () => {
    const local = withTx(tx('mine', 'm1', null, coffee))
    const incoming = withTx(tx('theirs', 't1', null, coffee))
    const result = applyMerge(local, incoming, pick(planMerge(local, incoming), () => 'skip'), stamp())
    expect(result.tables).toEqual(local)
    expect(only(planMerge(result.tables, incoming)).group).toBe('duplicate')
  })
})

describe('цілісність після злиття', () => {
  it('новий тип і персонаж, на які посилається прийнятий запис, приймаються разом із ним', () => {
    const incoming = tables({
      members: [member('eve', 'm1', null), member('unused', 'm2', null)],
      categories: [category('parent', 'c1', null), category('child', 'c2', null, { parentId: 'parent', defaultMemberId: 'eve' })],
      transactions: [tx('t1', 'a1', null, { categoryId: 'child', createdBy: 'eve', updatedBy: 'eve' })],
    })
    const plan = planMerge(tables(), incoming)
    const choices = pick(plan, (item) => (item.table === 'transactions' ? 'accept' : 'skip'))
    const result = applyMerge(tables(), incoming, choices, stamp())
    expect(result.tables.categories.map((c) => c.id).sort()).toEqual(['child', 'parent'])
    expect(result.tables.members.map((m) => m.id)).toEqual(['eve'])
    expect(result).toMatchObject({ accepted: 4, skipped: 1 })
  })

  it('екран бачить те саме, що буде застосовано: потрібний тип прийнято, хоч його й пропустили', () => {
    const incoming = tables({
      members: [member('eve', 'm1', null), member('unused', 'm2', null)],
      categories: [category('parent', 'c1', null), category('child', 'c2', null, { parentId: 'parent' })],
      transactions: [tx('t1', 'a1', null, { categoryId: 'child', memberId: 'eve' }), tx('t2', 'a2', null)],
    })
    const local = tables({ transactions: [tx('mine', 'x2', 'x1')] })
    const plan = planMerge(local, { ...incoming, transactions: [...incoming.transactions, tx('mine', 'y2', 'x1', { amount: 2000 })] })
    const key = (id: string) => plan.items.find((item) => item.incoming.id === id)!.key
    const choices = { [key('parent')]: 'skip', [key('child')]: 'skip', [key('eve')]: 'skip', [key('unused')]: 'skip', [key('t2')]: 'skip' } as const

    const decided = resolveChoices(plan, choices)
    expect(decided.size).toBe(plan.items.length)
    // t1 лишився з вибором за замовчуванням і тягне за собою тип, його батька й персонажа.
    expect(decided.get(key('t1'))).toBe('accept')
    expect(decided.get(key('child'))).toBe('accept')
    expect(decided.get(key('parent'))).toBe('accept')
    expect(decided.get(key('eve'))).toBe('accept')
    expect(decided.get(key('unused'))).toBe('skip')
    expect(decided.get(key('t2'))).toBe('skip')
    // Конфлікт без вибору пропускається.
    expect(decided.get(key('mine'))).toBe('skip')

    // Якщо пропустити й сам запис, тип уже нікому не потрібен.
    const none = resolveChoices(plan, { ...choices, [key('t1')]: 'skip' })
    expect([...none.values()].every((choice) => choice === 'skip')).toBe(true)
  })

  it('прийняте видалення типу, яким у мене вже є запис, стає архівом; другий телефон отримує це як зміну', () => {
    const type = category('loans', 'c0', 'c0')
    const local = tables({ categories: [type], transactions: [tx('mine', 'm1', null, { categoryId: 'loans' })] })
    const theirs = tables({ categories: [{ ...type, rev: 'a1', deleted: true }] })
    const plan = planMerge(local, theirs)
    expect(only(plan).group).toBe('deleted')
    const result = applyMerge(local, theirs, acceptAll(plan), stamp('adam', '2026-12-06T08:00:00.000Z'))
    const saved = result.tables.categories[0]!
    expect(saved).toMatchObject({ deleted: false, archived: true, baseRev: 'a1', updatedBy: 'adam' })
    expect(result.revived).toBe(1)

    const back = planMerge(theirs, result.tables)
    expect(back.items.map((i) => [i.table, i.group])).toEqual([
      ['categories', 'changed'],
      ['transactions', 'new'],
    ])
    expect(content(applyMerge(theirs, result.tables, {}, stamp('eve')).tables)).toEqual(content(result.tables))
  })

  it('тип, який я видалив, повертається в архів, коли з файлу приходить запис із ним', () => {
    const local = tables({ categories: [category('loans', 'a1', 'c0', { deleted: true })] })
    const theirs = tables({
      categories: [category('loans', 'c0', 'c0')],
      transactions: [tx('t1', 'b1', null, { categoryId: 'loans' })],
    })
    const result = applyMerge(local, theirs, {}, stamp())
    expect(result.tables.categories[0]).toMatchObject({ deleted: false, archived: true })
    expect(result.revived).toBe(1)
  })

  it('батьківський тип і персонаж із записами теж повертаються; без записів лишаються видаленими', () => {
    const local = tables({
      members: [member('eve', 'm0', 'm0'), member('guest', 'g0', 'g0')],
      categories: [category('parent', 'p0', 'p0'), category('child', 'k0', 'k0', { parentId: 'parent' })],
      transactions: [tx('mine', 'm1', null, { categoryId: 'child', memberId: 'eve' })],
    })
    const theirs = tables({
      members: [member('eve', 'm1', 'm0', { deleted: true }), member('guest', 'g1', 'g0', { deleted: true })],
      categories: [
        category('parent', 'p1', 'p0', { deleted: true }),
        category('child', 'k1', 'k0', { parentId: 'parent', deleted: true }),
      ],
    })
    const result = applyMerge(local, theirs, acceptAll(planMerge(local, theirs)), stamp())
    const state = (rows: readonly { id: string; deleted: boolean; archived: boolean }[]) =>
      Object.fromEntries(rows.map((r) => [r.id, r.deleted ? 'deleted' : r.archived ? 'archived' : 'alive']))
    expect(state(result.tables.categories)).toEqual({ parent: 'archived', child: 'archived' })
    expect(state(result.tables.members)).toEqual({ eve: 'archived', guest: 'deleted' })
    expect(result.revived).toBe(3)
  })

  it('оплата й виняток тягнуть за собою плановий платіж, а він — свій тип і персонажа', () => {
    const incoming = tables({
      members: [member('eve', 'm1', null), member('unused', 'm2', null)],
      categories: [category('home', 'c1', null), category('other', 'c2', null)],
      planItems: [planItem('rent', 'p1', null, { categoryId: 'home', memberId: 'eve' }), planItem('gym', 'p2', null, { categoryId: 'other' })],
      occurrences: [occurrence('rent', '2027-01-01', 'o1', null)],
      transactions: [tx('paid', 't1', null, { categoryId: 'home', planItemId: 'rent', dueDate: '2026-12-01' })],
    })
    const plan = planMerge(tables(), incoming)
    const key = (id: string) => plan.items.find((item) => item.incoming.id === id)!.key

    // Прийнято лише оплату: разом із нею приходять платіж, тип і персонаж.
    const paidOnly = resolveChoices(plan, pick(plan, (item) => (item.incoming.id === 'paid' ? 'accept' : 'skip')))
    expect(paidOnly.get(key('rent'))).toBe('accept')
    expect(paidOnly.get(key('home'))).toBe('accept')
    expect(paidOnly.get(key('eve'))).toBe('accept')
    expect(paidOnly.get(key('gym'))).toBe('skip')
    expect(paidOnly.get(key('other'))).toBe('skip')
    expect(paidOnly.get(key(occurrenceId('rent', '2027-01-01')))).toBe('skip')

    // Прийнято лише виняток: без платежу він нічого не означав би.
    const exceptionOnly = resolveChoices(plan, pick(plan, (item) => (item.table === 'occurrences' ? 'accept' : 'skip')))
    expect(exceptionOnly.get(key('rent'))).toBe('accept')
    expect(exceptionOnly.get(key('home'))).toBe('accept')
    expect(exceptionOnly.get(key('paid'))).toBe('skip')
  })

  it('ліміт тягне за собою свій тип', () => {
    const incoming = tables({ categories: [category('food', 'c1', null)], budgets: [budget('food', 'b1', null)] })
    const plan = planMerge(tables(), incoming)
    const decided = resolveChoices(plan, pick(plan, (item) => (item.table === 'budgets' ? 'accept' : 'skip')))
    expect([...decided.values()]).toEqual(['accept', 'accept'])
  })

  it('тип і персонаж чинного планового платежу повертаються в архів; призупинений платіж теж їх тримає', () => {
    const local = tables({
      members: [member('eve', 'm0', 'm0'), member('guest', 'g0', 'g0')],
      categories: [category('home', 'c0', 'c0'), category('gone', 'x0', 'x0')],
      planItems: [
        planItem('rent', 'p1', null, { categoryId: 'home', memberId: 'eve', active: false }),
        planItem('old', 'p2', null, { categoryId: 'gone', memberId: 'guest', deleted: true }),
      ],
    })
    const theirs = tables({
      members: [member('eve', 'm1', 'm0', { deleted: true }), member('guest', 'g1', 'g0', { deleted: true })],
      categories: [category('home', 'c1', 'c0', { deleted: true }), category('gone', 'x1', 'x0', { deleted: true })],
    })
    const result = applyMerge(local, theirs, acceptAll(planMerge(local, theirs)), stamp())
    const state = (rows: readonly { id: string; deleted: boolean; archived: boolean }[]) =>
      Object.fromEntries(rows.map((r) => [r.id, r.deleted ? 'deleted' : r.archived ? 'archived' : 'alive']))
    expect(state(result.tables.categories)).toEqual({ home: 'archived', gone: 'deleted' })
    expect(state(result.tables.members)).toEqual({ eve: 'archived', guest: 'deleted' })
    expect(result.revived).toBe(2)
  })

  it('внесок і витрата зі збору тягнуть за собою збір, а він — свій тип і персонажа', () => {
    const incoming = tables({
      members: [member('eve', 'm1', null), member('unused', 'm2', null)],
      categories: [category('travel', 'c1', null), category('other', 'c2', null)],
      goals: [goal('trip', 'g1', null, { categoryId: 'travel', memberId: 'eve' }), goal('bike', 'g2', null, { categoryId: 'other' })],
      goalEntries: [goalEntry('saved', 'trip', 'e1', null)],
      transactions: [tx('tickets', 't1', null, { categoryId: 'travel', goalId: 'trip' })],
    })
    const plan = planMerge(tables(), incoming)
    const key = (id: string) => plan.items.find((item) => item.incoming.id === id)!.key

    // Прийнято лише внесок: без збору він нічого не означав би.
    const entryOnly = resolveChoices(plan, pick(plan, (item) => (item.table === 'goalEntries' ? 'accept' : 'skip')))
    expect(entryOnly.get(key('trip'))).toBe('accept')
    expect(entryOnly.get(key('travel'))).toBe('accept')
    expect(entryOnly.get(key('eve'))).toBe('accept')
    expect(entryOnly.get(key('bike'))).toBe('skip')
    expect(entryOnly.get(key('other'))).toBe('skip')
    expect(entryOnly.get(key('tickets'))).toBe('skip')

    // Прийнято лише витрату зі збору: збір приходить разом із нею, а внесок — ні.
    const expenseOnly = resolveChoices(plan, pick(plan, (item) => (item.incoming.id === 'tickets' ? 'accept' : 'skip')))
    expect(expenseOnly.get(key('trip'))).toBe('accept')
    expect(expenseOnly.get(key('travel'))).toBe('accept')
    expect(expenseOnly.get(key('saved'))).toBe('skip')

    const result = applyMerge(tables(), incoming, pick(plan, (item) => (item.table === 'goalEntries' ? 'accept' : 'skip')), stamp())
    expect(result.tables.goals.map((g) => g.id)).toEqual(['trip'])
    expect(result.tables.goalEntries.map((e) => e.id)).toEqual(['saved'])
    expect(result.tables.transactions).toEqual([])
  })

  it('тип і персонаж чинного збору повертаються в архів; закритий збір теж їх тримає, видалений — ні', () => {
    const local = tables({
      members: [member('eve', 'm0', 'm0'), member('guest', 'g0', 'g0')],
      categories: [category('travel', 'c0', 'c0'), category('gone', 'x0', 'x0')],
      goals: [
        goal('trip', 'p1', null, { categoryId: 'travel', memberId: 'eve', closedDate: '2026-11-30' }),
        goal('old', 'p2', null, { categoryId: 'gone', memberId: 'guest', deleted: true }),
      ],
    })
    const theirs = tables({
      members: [member('eve', 'm1', 'm0', { deleted: true }), member('guest', 'g1', 'g0', { deleted: true })],
      categories: [category('travel', 'c1', 'c0', { deleted: true }), category('gone', 'x1', 'x0', { deleted: true })],
    })
    const result = applyMerge(local, theirs, acceptAll(planMerge(local, theirs)), stamp())
    const state = (rows: readonly { id: string; deleted: boolean; archived: boolean }[]) =>
      Object.fromEntries(rows.map((r) => [r.id, r.deleted ? 'deleted' : r.archived ? 'archived' : 'alive']))
    expect(state(result.tables.categories)).toEqual({ travel: 'archived', gone: 'deleted' })
    expect(state(result.tables.members)).toEqual({ eve: 'archived', guest: 'deleted' })
    expect(result.revived).toBe(2)
  })

  it('сценарій тягне за собою типи й персонажів нових платежів і платежі, які він змінює', () => {
    const incoming = tables({
      members: [member('eve', 'm1', null), member('unused', 'm2', null)],
      categories: [category('car', 'c1', null), category('home', 'c2', null), category('other', 'c3', null)],
      planItems: [planItem('rent', 'p1', null, { categoryId: 'home' }), planItem('gym', 'p2', null, { categoryId: 'other' })],
      scenarios: [
        scenario('newCar', 's1', null, {
          items: [
            addItem('loan', { categoryId: 'car', memberId: 'eve' }),
            { type: 'amount', id: 'cheaper', planItemId: 'rent', fromMonth: '2027-03', amount: 250_000 },
          ],
        }),
        scenario('noGym', 's2', null, { items: [{ type: 'stop', id: 'stop', planItemId: 'gym', fromMonth: '2027-01' }] }),
      ],
    })
    const plan = planMerge(tables(), incoming)
    const key = (id: string) => plan.items.find((item) => item.incoming.id === id)!.key

    // Прийнято лише перший сценарій: разом із ним приходять тип, персонаж і платіж, який він змінює.
    const firstOnly = resolveChoices(plan, pick(plan, (item) => (item.incoming.id === 'newCar' ? 'accept' : 'skip')))
    expect(firstOnly.get(key('car'))).toBe('accept')
    expect(firstOnly.get(key('eve'))).toBe('accept')
    expect(firstOnly.get(key('rent'))).toBe('accept')
    expect(firstOnly.get(key('home'))).toBe('accept')
    expect(firstOnly.get(key('gym'))).toBe('skip')
    expect(firstOnly.get(key('other'))).toBe('skip')
    expect(firstOnly.get(key('unused'))).toBe('skip')
    expect(firstOnly.get(key('noGym'))).toBe('skip')

    const result = applyMerge(tables(), incoming, pick(plan, (item) => (item.incoming.id === 'noGym' ? 'accept' : 'skip')), stamp())
    expect(result.tables.scenarios.map((row) => row.id)).toEqual(['noGym'])
    expect(result.tables.planItems.map((row) => row.id)).toEqual(['gym'])
    expect(result.tables.categories.map((row) => row.id)).toEqual(['other'])
    expect(result.tables.members).toEqual([])
  })

  it('тип і персонаж нового платежу в чинному сценарії повертаються в архів; видалений сценарій їх не тримає', () => {
    const local = tables({
      members: [member('eve', 'm0', 'm0'), member('guest', 'g0', 'g0')],
      categories: [category('car', 'c0', 'c0'), category('gone', 'x0', 'x0')],
      scenarios: [
        scenario('newCar', 's1', null, { items: [addItem('loan', { categoryId: 'car', memberId: 'eve' })], appliedDate: '2026-12-01' }),
        scenario('old', 's2', null, { items: [addItem('boat', { categoryId: 'gone', memberId: 'guest' })], deleted: true }),
      ],
    })
    const theirs = tables({
      members: [member('eve', 'm1', 'm0', { deleted: true }), member('guest', 'g1', 'g0', { deleted: true })],
      categories: [category('car', 'c1', 'c0', { deleted: true }), category('gone', 'x1', 'x0', { deleted: true })],
    })
    const result = applyMerge(local, theirs, acceptAll(planMerge(local, theirs)), stamp())
    const state = (rows: readonly { id: string; deleted: boolean; archived: boolean }[]) =>
      Object.fromEntries(rows.map((r) => [r.id, r.deleted ? 'deleted' : r.archived ? 'archived' : 'alive']))
    expect(state(result.tables.categories)).toEqual({ car: 'archived', gone: 'deleted' })
    expect(state(result.tables.members)).toEqual({ eve: 'archived', guest: 'deleted' })
    expect(result.revived).toBe(2)
  })

  it('сценарій змінено на обох телефонах — конфлікт цілого сценарію; різні сценарії просто складаються', () => {
    const local = tables({
      scenarios: [scenario('shared', 'a1', 's0', { items: [addItem('mine')] }), scenario('onlyMine', 'x1', null)],
    })
    const theirs = tables({
      scenarios: [scenario('shared', 'b1', 's0', { horizonMonths: 6 }), scenario('onlyTheirs', 'y1', null, { items: [addItem('theirs')] })],
    })
    const plan = planMerge(local, theirs)
    const shared = plan.items.find((item) => item.incoming.id === 'shared')!
    expect(shared.group).toBe('conflict')
    expect(differingFields(shared.local!, shared.incoming).sort()).toEqual(['horizonMonths', 'items'])
    expect(plan.items.find((item) => item.incoming.id === 'onlyTheirs')!.group).toBe('new')

    const mine = applyMerge(local, theirs, { ...acceptAll(plan), [shared.key]: 'keep' }, stamp())
    const kept = mine.tables.scenarios.find((row) => row.id === 'shared')!
    expect(kept.items.map((item) => item.id)).toEqual(['mine'])
    expect(kept.horizonMonths).toBe(12)
    expect(kept.baseRev).toBe('b1')
    expect(mine.tables.scenarios.map((row) => row.id).sort()).toEqual(['onlyMine', 'onlyTheirs', 'shared'])

    const their = applyMerge(local, theirs, { ...acceptAll(plan), [shared.key]: 'accept' }, stamp())
    expect(their.tables.scenarios.find((row) => row.id === 'shared')).toMatchObject({ horizonMonths: 6, items: [], rev: 'b1' })
  })

  it('перенесений на іншому телефоні сценарій — звичайна зміна, а нові платежі з нього приходять тим самим файлом', () => {
    const draft = scenario('newCar', 's0', 's0', { items: [addItem('loan', { categoryId: 'preset.expense.housing' })] })
    const local = tables({ scenarios: [draft] })
    const theirs = tables({
      scenarios: [{ ...draft, rev: 's1', appliedDate: '2026-12-05' }],
      // Новий платіж має ідентифікатор пункту сценарію.
      planItems: [planItem('loan', 'p1', null, { name: 'loan', amounts: [{ fromMonth: FIRST_MONTH, amount: 62_000 }] })],
    })
    const plan = planMerge(local, theirs)
    expect(plan.items.map((item) => [item.table, item.group])).toEqual([
      ['planItems', 'new'],
      ['scenarios', 'changed'],
    ])
    const result = applyMerge(local, theirs, acceptAll(plan), stamp())
    expect(result.tables.scenarios[0]!.appliedDate).toBe('2026-12-05')
    expect(result.tables.planItems.map((row) => row.id)).toEqual(['loan'])
  })

  it('збір змінено на обох телефонах — конфлікт; внески з обох телефонів просто складаються', () => {
    const local = tables({
      goals: [goal('trip', 'a1', 'g0', { targetAmount: 700_000 })],
      goalEntries: [goalEntry('mine', 'trip', 'e1', null)],
    })
    const theirs = tables({
      goals: [goal('trip', 'b1', 'g0', { targetDate: '2027-07-01' })],
      goalEntries: [goalEntry('theirs', 'trip', 'e2', null, { amount: 30_000 })],
    })
    const plan = planMerge(local, theirs)
    expect(plan.items.map((item) => [item.table, item.group])).toEqual([
      ['goals', 'conflict'],
      ['goalEntries', 'new'],
    ])
    const conflict = plan.items[0]!
    expect(conflict.diff).toEqual(['targetAmount', 'targetDate'])
    expect(conflict.defaultChoice).toBeNull()

    const kept = applyMerge(local, theirs, { ...acceptAll(plan), [conflict.key]: 'keep' }, stamp())
    expect(kept.tables.goals).toHaveLength(1)
    expect(kept.tables.goals[0]).toMatchObject({ targetAmount: 700_000, targetDate: '2027-06-10', baseRev: 'b1' })
    expect(byId(kept.tables.goalEntries).map((e) => [e.id, e.amount])).toEqual([
      ['mine', 50_000],
      ['theirs', 30_000],
    ])
    const accepted = applyMerge(local, theirs, { ...acceptAll(plan), [conflict.key]: 'accept' }, stamp())
    expect(accepted.tables.goals[0]).toMatchObject({ targetAmount: 600_000, targetDate: '2027-07-01', rev: 'b1', baseRev: 'b1' })
  })

  it('видалений на іншому телефоні внесок чекає підтвердження, а закриття збору — звичайна зміна', () => {
    const local = tables({ goals: [goal('trip', 'g0', 'g0')], goalEntries: [goalEntry('saved', 'trip', 'e0', 'e0')] })
    const theirs = tables({
      goals: [goal('trip', 'g1', 'g0', { closedDate: '2026-12-04' })],
      goalEntries: [goalEntry('saved', 'trip', 'e1', 'e0', { deleted: true })],
    })
    const plan = planMerge(local, theirs)
    expect(plan.items.map((item) => [item.table, item.group, item.diff])).toEqual([
      ['goals', 'changed', ['closedDate']],
      ['goalEntries', 'deleted', ['deleted']],
    ])
    const result = applyMerge(local, theirs, acceptAll(plan), stamp())
    expect(result.tables.goals[0]).toMatchObject({ closedDate: '2026-12-04' })
    expect(result.tables.goalEntries[0]).toMatchObject({ deleted: true })
  })

  it('той самий раз змінено на обох телефонах: один запис зі сталим id, а не два винятки', () => {
    const local = tables({ planItems: [planItem('rent', 'p0', 'p0')], occurrences: [occurrence('rent', '2027-01-01', 'a1', null)] })
    const same = tables({ planItems: [planItem('rent', 'p0', 'p0')], occurrences: [occurrence('rent', '2027-01-01', 'b1', null)] })
    // Однаковий пропуск на обох телефонах питань не викликає.
    expect(planMerge(local, same).items).toEqual([])
    expect(applyMerge(local, same, {}, stamp()).tables.occurrences).toHaveLength(1)

    const other = tables({
      planItems: [planItem('rent', 'p0', 'p0')],
      occurrences: [occurrence('rent', '2027-01-01', 'b1', null, { skipped: false, date: '2027-01-05' })],
    })
    const plan = planMerge(local, other)
    expect(only(plan)).toMatchObject({ table: 'occurrences', group: 'conflict', diff: ['date', 'skipped'] })
    const result = applyMerge(local, other, { [only(plan).key]: 'accept' }, stamp())
    expect(result.tables.occurrences).toEqual([{ ...other.occurrences[0]!, baseRev: 'b1' }])
  })

  it('ліміт одного типу, заданий на обох телефонах, — один запис і один конфлікт', () => {
    const local = tables({ categories: [category('food', 'c0', 'c0')], budgets: [budget('food', 'a1', null, 200_000)] })
    const theirs = tables({ categories: [category('food', 'c0', 'c0')], budgets: [budget('food', 'b1', null, 250_000)] })
    const plan = planMerge(local, theirs)
    expect(only(plan)).toMatchObject({ table: 'budgets', group: 'conflict', diff: ['amounts'] })
    const kept = applyMerge(local, theirs, { [only(plan).key]: 'keep' }, stamp())
    expect(kept.tables.budgets).toHaveLength(1)
    expect(kept.tables.budgets[0]!.amounts[0]!.amount).toBe(200_000)
    expect(kept.tables.budgets[0]!.baseRev).toBe('b1')
  })

  it('інша базова валюта: злити не можна', () => {
    const local = tables({ household: [household('h1', null)] })
    const theirs = tables({ household: [household('h2', null, { baseCurrency: 'EUR', currencies: ['EUR'] })] })
    expect(planMerge(local, theirs)).toMatchObject({ blocked: 'base-currency', items: [] })
    expect(() => applyMerge(local, theirs, {}, stamp())).toThrow(/base-currency/)
  })
})

describe('обмін між двома телефонами', () => {
  /** Телефон: база й «хто я». Файл обміну — знімок бази. */
  interface Phone {
    data: Tables
    me: string
  }
  const send = (phone: Phone): Tables => structuredClone(phone.data)
  const receive = (phone: Phone, file: Tables, choose: (plan: MergePlan) => MergeChoices = (plan) => acceptAll(plan)) => {
    const plan = planMerge(phone.data, file)
    const result = applyMerge(phone.data, file, choose(plan), stamp(phone.me, '2026-12-06T12:00:00.000Z'))
    phone.data = result.tables
    return { plan, result }
  }
  const edit = (phone: Phone, id: string, patch: Partial<Transaction>) => {
    phone.data = {
      ...phone.data,
      transactions: phone.data.transactions.map((t) => (t.id === id ? updateRecord(t, patch, stamp(phone.me)) : t)),
    }
  }
  const remove = (phone: Phone, id: string) => {
    phone.data = {
      ...phone.data,
      transactions: phone.data.transactions.map((t) => (t.id === id ? deleteRecord(t, stamp(phone.me)) : t)),
    }
  }
  const addTx = (phone: Phone, over: Partial<Transaction>): string => {
    const record = createRecord<Transaction>(
      {
        date: '2026-12-05',
        kind: 'expense',
        amount: 4200,
        currency: 'HUF',
        baseAmount: 4200,
        categoryId: 'preset.expense.food.groceries',
        rhythm: 'variable',
        memberId: null,
        note: '',
        planItemId: null,
        dueDate: null,
        goalId: null,
        ...over,
      },
      stamp(phone.me),
    )
    phone.data = { ...phone.data, transactions: [...phone.data.transactions, record] }
    return record.id
  }

  const addEntry = (phone: Phone, goalId: string, amount: number, date = '2026-12-05'): string => {
    const record = createRecord<GoalEntry>({ goalId, date, amount, note: '' }, stamp(phone.me))
    phone.data = { ...phone.data, goalEntries: [...phone.data.goalEntries, record] }
    return record.id
  }
  /** Стан збору без самого запису збору: `baseRev` у кожного телефона свій. */
  const goalOn = (phone: Phone, goalId: string) => {
    const index = buildGoalIndex(phone.data.goals, phone.data.goalEntries, phone.data.transactions)
    const { goal: _goal, ...numbers } = goalState(index.goalById.get(goalId)!, index, phone.data.household[0]!.monthStarts, '2026-12-05')
    return numbers
  }

  /** А веде облік; Б приєднався, відновивши файл А. */
  function pair(): { a: Phone; b: Phone; ids: string[] } {
    const fake = generateFakeData({ today: '2026-12-05', months: 2 })
    const eve = fake.tables.members.find((m) => m.name === 'Єва')!.id
    const a: Phone = { data: fake.tables, me: fake.meId }
    const b: Phone = { data: prepareRestore(structuredClone(fake.tables)), me: eve }
    return { a, b, ids: fake.tables.transactions.map((t) => t.id) }
  }

  it('А→Б→А дає однакові дані: нові, змінені, видалені, конфлікт і дубль', () => {
    const { a, b, ids } = pair()
    const [both, gone, onlyB] = ids as [string, string, string]

    edit(a, both, { note: 'А: ринок' })
    remove(a, gone)
    const fromA = addTx(a, { note: 'нове з А' })
    const sameOnA = addTx(a, { amount: 990, baseAmount: 990, note: 'хліб' })

    edit(b, both, { amount: 55_500, baseAmount: 55_500 })
    edit(b, onlyB, { note: 'Б: уточнено' })
    const fromB = addTx(b, { amount: 7300, baseAmount: 7300, note: 'нове з Б' })
    const sameOnB = addTx(b, { amount: 990, baseAmount: 990, note: 'хліб, каса 2' })

    // Крок 1: А експортує, Б імпортує.
    const first = receive(b, send(a), (plan) => {
      expect(plan.counts).toEqual({ new: 1, changed: 0, deleted: 1, conflict: 1, duplicate: 1 })
      return { ...acceptAll(plan), ...pick(plan, (i) => (i.group === 'conflict' || i.group === 'duplicate' ? 'keep' : undefined)) }
    })
    expect(first.result).toMatchObject({ accepted: 2, kept: 1, duplicates: 1, skipped: 0 })
    expect(first.result.outgoing).toBeGreaterThan(0)

    // Крок 2: Б експортує, А імпортує.
    const second = receive(a, send(b))
    expect(second.plan.counts).toEqual({ new: 2, changed: 2, deleted: 1, conflict: 0, duplicate: 0 })
    expect(second.result).toMatchObject({ skipped: 0, outgoing: 0 })

    expect(content(a.data)).toEqual(content(b.data))
    const final = Object.fromEntries(a.data.transactions.map((t) => [t.id, t]))
    expect(final[both]).toMatchObject({ amount: 55_500, deleted: false })
    expect(final[gone]!.deleted).toBe(true)
    expect(final[onlyB]!.note).toBe('Б: уточнено')
    expect(final[fromA]!.deleted).toBe(false)
    expect(final[fromB]!.deleted).toBe(false)
    expect(final[sameOnA]!.deleted).toBe(true)
    expect(final[sameOnB]!.deleted).toBe(false)

    // Далі обмінюватися нема чим — у жоден бік.
    expect(planMerge(b.data, send(a)).items).toEqual([])
    expect(planMerge(a.data, send(b)).items).toEqual([])
  })

  it('збір на двох телефонах: внески й витрата зі збору сходяться, і стан збору однаковий', () => {
    const { a, b } = pair()
    const goalId = a.data.goals.find((g) => g.closedDate === null)!.id
    const before = goalOn(a, goalId)
    expect(goalOn(b, goalId)).toEqual(before)

    addEntry(a, goalId, 40_000)
    addEntry(b, goalId, 25_000, '2026-12-03')
    addTx(b, { goalId, amount: 30_000, baseAmount: 30_000, categoryId: 'preset.expense.leisure', rhythm: 'oneoff', note: 'квитки' })

    const onB = receive(b, send(a))
    expect(onB.plan.items.map((item) => [item.table, item.group])).toEqual([['goalEntries', 'new']])
    const onA = receive(a, send(b))
    expect(onA.plan.items.map((item) => item.table).sort()).toEqual(['goalEntries', 'transactions'])

    expect(content(a.data)).toEqual(content(b.data))
    expect(goalOn(a, goalId)).toEqual(goalOn(b, goalId))
    expect(goalOn(a, goalId)).toMatchObject({ saved: before.saved + 40_000 + 25_000 - 30_000, spent: before.spent + 30_000 })
    // Третій обмін уже нічого не приносить.
    expect(receive(b, send(a)).plan.items).toEqual([])
  })

  it('після повного обміну всі записи А мають baseRev, рівний rev', () => {
    const { a, b } = pair()
    receive(b, send(a))
    receive(a, send(b))
    for (const name of TABLE_NAMES) for (const record of a.data[name]) expect(record.baseRev, `${name}/${record.id}`).toBe(record.rev)
  })

  it('без хибного конфлікту: А виправив запис після експорту, а Б його не чіпав', () => {
    const { a, b, ids } = pair()
    const id = ids[0]!
    receive(b, send(a))
    edit(a, id, { note: 'виправлено після експорту' })
    // Файл Б несе стару версію запису, але Б її не змінював: у А нічого не показується.
    const back = receive(a, send(b))
    expect(back.plan.items).toEqual([])
    expect(a.data.transactions.find((t) => t.id === id)!.note).toBe('виправлено після експорту')
    // Наступний файл А доносить правку до Б як звичайну зміну.
    const next = receive(b, send(a))
    expect(next.plan.counts).toMatchObject({ changed: 1, conflict: 0 })
    expect(content(a.data)).toEqual(content(b.data))
  })

  it('справжній конфлікт лишається конфліктом, доки його не вирішать; пропуск показує його знову на обох телефонах', () => {
    const { a, b, ids } = pair()
    const id = ids[0]!
    edit(a, id, { note: 'А' })
    edit(b, id, { note: 'Б' })
    const skipped = receive(b, send(a), (plan) => pick(plan, () => 'skip'))
    expect(skipped.plan.counts.conflict).toBe(1)
    expect(planMerge(b.data, send(a)).counts.conflict).toBe(1)
    // На А той самий запис — теж конфлікт; «Прийняти» бере версію Б.
    const resolved = receive(a, send(b), (plan) => pick(plan, (i) => (i.group === 'conflict' ? 'accept' : undefined)))
    expect(resolved.plan.counts.conflict).toBe(1)
    receive(b, send(a))
    expect(content(a.data)).toEqual(content(b.data))
    expect(a.data.transactions.find((t) => t.id === id)!.note).toBe('Б')
  })

  it('відхилене видалення повертає запис на телефон, де його видалили', () => {
    const { a, b, ids } = pair()
    const id = ids[0]!
    receive(b, send(a))
    receive(a, send(b))
    remove(a, id)
    const kept = receive(b, send(a), (plan) => pick(plan, (i) => (i.group === 'deleted' ? 'keep' : undefined)))
    expect(kept.plan.counts.deleted).toBe(1)
    const back = receive(a, send(b))
    expect(back.plan.counts).toMatchObject({ changed: 1, conflict: 0 })
    expect(a.data.transactions.find((t) => t.id === id)!.deleted).toBe(false)
    expect(content(a.data)).toEqual(content(b.data))
  })

  it('два телефони почали окремо: початкові типи не подвоюються, налаштування — один конфлікт', () => {
    const start = (name: string, opening: number): Phone => {
      const me = `${name}-id`
      const s = stamp(me, `2026-12-0${opening}T08:00:00.000Z`)
      return {
        me,
        data: tables({
          members: [createRecord<Member>({ name, kind: 'adult', emoji: '🧑', color: '#0f766e', archived: false }, s, me)],
          categories: seedCategories(),
          household: [
            createRecord<Household>(
              {
                baseCurrency: 'HUF',
                currencies: ['HUF'],
                openingBalance: opening * 100_000,
                openingDate: null,
                monthStarts: [{ fromMonth: FIRST_MONTH, day: 1 }],
                reserveFund: [],
              },
              s,
              HOUSEHOLD_ID,
            ),
          ],
        }),
      }
    }
    const a = start('Адам', 1)
    const b = start('Єва', 2)
    addTx(a, { note: 'з А' })
    addTx(b, { note: 'з Б', amount: 100, baseAmount: 100 })

    const first = receive(b, send(a), (plan) => {
      expect(plan.separateStart).toBe(true)
      expect(plan.counts).toEqual({ new: 2, changed: 0, deleted: 0, conflict: 1, duplicate: 0 })
      expect(plan.items.find((i) => i.group === 'conflict')!.table).toBe('household')
      return pick(plan, (i) => (i.group === 'conflict' ? 'accept' : undefined))
    })
    expect(first.result.skipped).toBe(0)
    const second = receive(a, send(b))
    expect(second.plan.separateStart).toBe(false)
    expect(second.plan.counts).toEqual({ new: 2, changed: 0, deleted: 0, conflict: 0, duplicate: 0 })
    expect(content(a.data)).toEqual(content(b.data))
    expect(a.data.categories).toHaveLength(seedCategories().length)
    expect(a.data.household[0]!.openingBalance).toBe(100_000)
  })
})
