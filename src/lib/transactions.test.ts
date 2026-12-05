import { describe, expect, it } from 'vitest'
import type { Category, Transaction } from './model'
import {
  balanceOn,
  filterTransactions,
  groupByDay,
  inRange,
  isFilterActive,
  recentCategoryIds,
  totals,
  totalsByCategory,
  totalsByMember,
  usedIds,
} from './transactions'

let n = 0
const tx = (over: Partial<Transaction>): Transaction => {
  n++
  return {
    id: `t${n}`,
    rev: 'r',
    baseRev: null,
    createdAt: `2026-12-01T00:00:${String(n).padStart(2, '0')}Z`,
    updatedAt: '',
    createdBy: 'adam',
    updatedBy: 'adam',
    deleted: false,
    date: '2026-12-05',
    kind: 'expense',
    amount: 1000,
    currency: 'HUF',
    baseAmount: over.amount ?? 1000,
    categoryId: 'food',
    rhythm: 'variable',
    memberId: null,
    note: '',
    planItemId: null,
    dueDate: null,
    ...over,
  }
}

const category = (id: string, parentId: string | null = null, kind: 'expense' | 'income' = 'expense'): Category => ({
  id,
  rev: 'r',
  baseRev: null,
  createdAt: '',
  updatedAt: '',
  createdBy: null,
  updatedBy: null,
  deleted: false,
  name: id,
  presetKey: null,
  emoji: '',
  parentId,
  kind,
  defaultRhythm: 'variable',
  defaultMemberId: null,
  order: 0,
  archived: false,
})

const categories = [
  category('food'),
  category('groceries', 'food'),
  category('cafe', 'food'),
  category('pets'),
  category('petfood', 'pets'),
  category('salary', null, 'income'),
]

describe('totals', () => {
  it('рахує надходження, витрати й чистий потік у базовій валюті', () => {
    const list = [
      tx({ kind: 'income', amount: 500000, categoryId: 'salary' }),
      tx({ amount: 12000 }),
      tx({ amount: 2500, currency: 'EUR', baseAmount: 9888 }),
      tx({ amount: 99999, deleted: true }),
    ]
    expect(totals(list)).toEqual({ income: 500000, expense: 21888, net: 478112 })
    expect(totals([])).toEqual({ income: 0, expense: 0, net: 0 })
  })
})

describe('inRange', () => {
  it('межі включно, без видалених', () => {
    const list = [
      tx({ id: 'a', date: '2026-12-09' }),
      tx({ id: 'b', date: '2026-12-10' }),
      tx({ id: 'c', date: '2027-01-09' }),
      tx({ id: 'd', date: '2027-01-10' }),
      tx({ id: 'e', date: '2026-12-20', deleted: true }),
    ]
    expect(inRange(list, '2026-12-10', '2027-01-09').map((t) => t.id)).toEqual(['b', 'c'])
  })
})

describe('balanceOn', () => {
  const list = [
    tx({ date: '2026-11-30', kind: 'income', amount: 1000 }),
    tx({ date: '2026-12-01', kind: 'income', amount: 500000 }),
    tx({ date: '2026-12-03', amount: 120000 }),
    tx({ date: '2026-12-05', amount: 30000 }),
    tx({ date: '2026-12-06', amount: 7000 }),
    tx({ date: '2026-12-04', amount: 99999, deleted: true }),
  ]

  it('початковий залишок плюс рух від дати початку до сьогодні', () => {
    const household = { openingBalance: 200000, openingDate: '2026-12-01' }
    expect(balanceOn(household, list, '2026-12-05')).toBe(200000 + 500000 - 120000 - 30000)
  })

  it('без дати початку рахує всі записи', () => {
    expect(balanceOn({ openingBalance: 0, openingDate: null }, list, '2026-12-05')).toBe(1000 + 500000 - 150000)
  })

  it('майбутні записи в залишок не входять', () => {
    const household = { openingBalance: 0, openingDate: null }
    expect(balanceOn(household, list, '2026-12-06') - balanceOn(household, list, '2026-12-05')).toBe(-7000)
  })

  it('може бути від\'ємним', () => {
    expect(balanceOn({ openingBalance: 0, openingDate: '2026-12-02' }, list, '2026-12-05')).toBe(-150000)
  })
})

describe('groupByDay', () => {
  it('нові дні зверху, у межах дня останні внесені зверху, з підсумком дня', () => {
    const list = [
      tx({ id: 'a', date: '2026-12-04', amount: 100 }),
      tx({ id: 'b', date: '2026-12-05', amount: 200 }),
      tx({ id: 'c', date: '2026-12-05', kind: 'income', amount: 1000 }),
      tx({ id: 'd', date: '2026-12-05', amount: 1, deleted: true }),
    ]
    const days = groupByDay(list)
    expect(days.map((d) => d.date)).toEqual(['2026-12-05', '2026-12-04'])
    expect(days[0]!.items.map((t) => t.id)).toEqual(['c', 'b'])
    expect(days[0]!.net).toBe(800)
    expect(days[1]!.net).toBe(-100)
  })
})

describe('filterTransactions', () => {
  const list = [
    tx({ id: 'a', categoryId: 'groceries', note: 'Lidl, тиждень', memberId: null }),
    tx({ id: 'b', categoryId: 'cafe', note: 'Кава', memberId: 'adam' }),
    tx({ id: 'c', categoryId: 'petfood', rhythm: 'variable', memberId: 'cat' }),
    tx({ id: 'd', categoryId: 'salary', kind: 'income', rhythm: 'fixed', memberId: 'adam' }),
    tx({ id: 'e', categoryId: 'food', note: 'ринок', deleted: true }),
    tx({ id: 'f', categoryId: 'food', note: 'РИНОК' }),
  ]
  const ids = (f: Parameters<typeof filterTransactions>[1], label?: (id: string) => string) =>
    filterTransactions(list, f, categories, label).map((t) => t.id)

  it('без фільтра повертає всі живі', () => {
    expect(ids({})).toEqual(['a', 'b', 'c', 'd', 'f'])
    expect(isFilterActive({})).toBe(false)
    expect(isFilterActive({ text: '  ' })).toBe(false)
    expect(isFilterActive({ member: { id: null } })).toBe(true)
  })

  it('за видом і ритмом', () => {
    expect(ids({ kind: 'income' })).toEqual(['d'])
    expect(ids({ rhythm: 'fixed' })).toEqual(['d'])
  })

  it('тип охоплює свої підтипи', () => {
    expect(ids({ categoryId: 'food' })).toEqual(['a', 'b', 'f'])
    expect(ids({ categoryId: 'cafe' })).toEqual(['b'])
  })

  it('за персонажем, зокрема «Спільне»', () => {
    expect(ids({ member: { id: 'adam' } })).toEqual(['b', 'd'])
    expect(ids({ member: { id: 'cat' } })).toEqual(['c'])
    expect(ids({ member: { id: null } })).toEqual(['a', 'f'])
  })

  it('пошук за приміткою без урахування регістру', () => {
    expect(ids({ text: 'ринок' })).toEqual(['f'])
    expect(ids({ text: ' lidl ' })).toEqual(['a'])
    expect(ids({ text: 'нема такого' })).toEqual([])
  })

  it('пошук знаходить і за назвою типу', () => {
    expect(ids({ text: 'корм' }, (id) => (id === 'petfood' ? 'Корм' : ''))).toEqual(['c'])
  })

  it('фільтри поєднуються', () => {
    expect(ids({ categoryId: 'food', member: { id: 'adam' } })).toEqual(['b'])
  })
})

describe('totalsByCategory', () => {
  const list = [
    tx({ categoryId: 'groceries', amount: 6000 }),
    tx({ categoryId: 'cafe', amount: 1000 }),
    tx({ categoryId: 'food', amount: 1000 }),
    tx({ categoryId: 'petfood', amount: 2000 }),
    tx({ categoryId: 'salary', kind: 'income', amount: 50000 }),
    tx({ categoryId: 'groceries', amount: 99999, deleted: true }),
  ]

  it('згортає підтипи в тип верхнього рівня й рахує частки', () => {
    const result = totalsByCategory(list, categories, 'expense')
    expect(result.map((r) => [r.categoryId, r.amount, r.share])).toEqual([
      ['food', 8000, 0.8],
      ['pets', 2000, 0.2],
    ])
    expect(result[0]!.parts).toEqual([
      { categoryId: 'groceries', amount: 6000 },
      { categoryId: 'cafe', amount: 1000 },
      { categoryId: 'food', amount: 1000 },
    ])
  })

  it('надходження рахуються окремо', () => {
    expect(totalsByCategory(list, categories, 'income')).toEqual([
      { categoryId: 'salary', amount: 50000, share: 1, parts: [{ categoryId: 'salary', amount: 50000 }] },
    ])
  })

  it('порожній період', () => {
    expect(totalsByCategory([], categories, 'expense')).toEqual([])
  })
})

describe('totalsByMember', () => {
  it('особисті суми й частки, «Спільне» окремо', () => {
    const list = [
      tx({ memberId: null, amount: 5000 }),
      tx({ memberId: 'cat', amount: 3000 }),
      tx({ memberId: 'adam', amount: 2000 }),
      tx({ memberId: 'adam', kind: 'income', amount: 40000 }),
      tx({ memberId: 'eve', kind: 'income', amount: 60000 }),
      tx({ memberId: 'cat', amount: 99999, deleted: true }),
    ]
    expect(totalsByMember(list)).toEqual([
      { memberId: null, income: 0, expense: 5000, expenseShare: 0.5, incomeShare: 0 },
      { memberId: 'cat', income: 0, expense: 3000, expenseShare: 0.3, incomeShare: 0 },
      { memberId: 'adam', income: 40000, expense: 2000, expenseShare: 0.2, incomeShare: 0.4 },
      { memberId: 'eve', income: 60000, expense: 0, expenseShare: 0, incomeShare: 0.6 },
    ])
  })

  it('без витрат частка — немає даних', () => {
    const result = totalsByMember([tx({ memberId: 'adam', kind: 'income', amount: 100 })])
    expect(result[0]!.expenseShare).toBeNull()
    expect(result[0]!.incomeShare).toBe(1)
  })
})

describe('recentCategoryIds', () => {
  it('останні вживані типи без повторів, свої для кожного виду', () => {
    const list = [
      tx({ categoryId: 'groceries', createdAt: '2026-12-01T10:00:00Z' }),
      tx({ categoryId: 'cafe', createdAt: '2026-12-02T10:00:00Z' }),
      tx({ categoryId: 'groceries', createdAt: '2026-12-03T10:00:00Z' }),
      tx({ categoryId: 'petfood', createdAt: '2026-12-04T10:00:00Z', deleted: true }),
      tx({ categoryId: 'salary', kind: 'income', createdAt: '2026-12-05T10:00:00Z' }),
    ]
    expect(recentCategoryIds(list, 'expense', 5)).toEqual(['groceries', 'cafe'])
    expect(recentCategoryIds(list, 'expense', 1)).toEqual(['groceries'])
    expect(recentCategoryIds(list, 'income', 5)).toEqual(['salary'])
  })
})

describe('usedIds', () => {
  it('збирає типи й персонажів із живих записів', () => {
    const used = usedIds([
      tx({ categoryId: 'cafe', memberId: 'adam' }),
      tx({ categoryId: 'food', memberId: null }),
      tx({ categoryId: 'petfood', memberId: 'cat', deleted: true }),
    ])
    expect([...used.categories].sort()).toEqual(['cafe', 'food'])
    expect([...used.members]).toEqual(['adam'])
  })
})
