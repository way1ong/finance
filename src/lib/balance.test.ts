import { describe, expect, it } from 'vitest'
import {
  UNRECORDED_CATEGORY_ID,
  activeChecks,
  balanceAt,
  balanceEffect,
  balanceOn,
  checkIdOf,
  coveringCheck,
  isBeforeCheck,
  isUnrecorded,
  lastCheck,
  unrecorded,
  unrecordedEntries,
} from './balance'
import { generateFakeData } from './fakeData'
import type { BalanceCheck, Transaction } from './model'
import { totals } from './transactions'

let n = 0
const tx = (over: Partial<Transaction>): Transaction => {
  n++
  return {
    id: `t${n}`,
    rev: 'r',
    baseRev: null,
    createdAt: `${over.date ?? '2026-12-05'}T08:00:00.000Z`,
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
    goalId: null,
    ...over,
  }
}

const check = (date: string, time: string, amount: number, over: Partial<BalanceCheck> = {}): BalanceCheck => ({
  id: `c-${date}-${time}`,
  rev: 'r',
  baseRev: null,
  createdAt: `${date}T${time}:00.000Z`,
  updatedAt: `${date}T${time}:00.000Z`,
  createdBy: 'adam',
  updatedBy: 'adam',
  deleted: false,
  date,
  amount,
  note: '',
  ...over,
})

describe('balanceOn без звірок', () => {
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
    expect(balanceOn(household, list, [], '2026-12-05')).toBe(200000 + 500000 - 120000 - 30000)
  })

  it('без дати початку рахує всі записи', () => {
    expect(balanceOn({ openingBalance: 0, openingDate: null }, list, [], '2026-12-05')).toBe(1000 + 500000 - 150000)
  })

  it('майбутні записи в залишок не входять', () => {
    const household = { openingBalance: 0, openingDate: null }
    expect(balanceOn(household, list, [], '2026-12-06') - balanceOn(household, list, [], '2026-12-05')).toBe(-7000)
  })

  it('може бути від\'ємним', () => {
    expect(balanceOn({ openingBalance: 0, openingDate: '2026-12-02' }, list, [], '2026-12-05')).toBe(-150000)
  })
})

describe('звірка залишку', () => {
  const household = { openingBalance: 1_000_000, openingDate: '2026-12-01', baseCurrency: 'HUF' }
  const base = [
    tx({ date: '2026-12-02', kind: 'income', amount: 500_000 }),
    tx({ date: '2026-12-03', amount: 250_000 }),
  ]
  // За записами 1 250 000, насправді 1 234 567.
  const noon = check('2026-12-05', '12:00', 1_234_567)

  it('залишок стає фактичною сумою, різниця — незареєстровані витрати', () => {
    expect(balanceOn(household, base, [], '2026-12-05')).toBe(1_250_000)
    expect(balanceOn(household, base, [noon], '2026-12-05')).toBe(1_234_567)
    expect(unrecorded(household, base, [noon])).toEqual([{ check: noon, expected: 1_250_000, delta: -15_433 }])
  })

  it('забута покупка, внесена пізніше зі своєю датою, зменшує незареєстровані, а залишку не змінює', () => {
    const forgotten = tx({ date: '2026-12-04', amount: 10_000, createdAt: '2026-12-06T09:00:00.000Z' })
    const list = [...base, forgotten]
    expect(unrecorded(household, list, [noon])[0]!.delta).toBe(-5_433)
    expect(balanceOn(household, list, [noon], '2026-12-06')).toBe(1_234_567)
  })

  it('запис після звірки змінює залишок як звичайно', () => {
    const forgotten = tx({ date: '2026-12-04', amount: 10_000, createdAt: '2026-12-06T09:00:00.000Z' })
    const fresh = tx({ date: '2026-12-06', amount: 2_000, createdAt: '2026-12-06T09:05:00.000Z' })
    const list = [...base, forgotten, fresh]
    expect(balanceOn(household, list, [noon], '2026-12-06')).toBe(1_232_567)
    expect(unrecorded(household, list, [noon])[0]!.delta).toBe(-5_433)
  })

  it('у день звірки рахується час: внесене до звірки вже в ній, внесене після — ні', () => {
    const morning = tx({ date: '2026-12-05', amount: 4_000, createdAt: '2026-12-05T08:30:00.000Z' })
    const evening = tx({ date: '2026-12-05', amount: 6_000, createdAt: '2026-12-05T18:30:00.000Z' })
    expect(isBeforeCheck(morning, noon)).toBe(true)
    expect(isBeforeCheck(evening, noon)).toBe(false)
    const list = [...base, morning, evening]
    expect(unrecorded(household, list, [noon])[0]).toMatchObject({ expected: 1_246_000, delta: -11_433 })
    expect(balanceOn(household, list, [noon], '2026-12-05')).toBe(1_234_567 - 6_000)
  })

  it('запис із другого телефона, створений до звірки, після обміну зменшує незареєстровані сам', () => {
    // На телефоні, де робили звірку, цього запису ще не було: різниця була −15 433.
    const partner = tx({ date: '2026-12-05', amount: 10_000, createdAt: '2026-12-05T10:00:00.000Z', createdBy: 'eve' })
    const merged = [...base, partner]
    expect(unrecorded(household, merged, [noon])[0]!.delta).toBe(-5_433)
    expect(balanceOn(household, merged, [noon], '2026-12-05')).toBe(1_234_567)
  })

  it('порівнює мить, а не рядки часу', () => {
    // 12:30 за Будапештом — це 11:30 UTC, тобто до звірки о 12:00 UTC.
    const local = tx({ date: '2026-12-05', amount: 1_000, createdAt: '2026-12-05T12:30:00+01:00' })
    expect(isBeforeCheck(local, noon)).toBe(true)
    expect(isBeforeCheck({ date: '2026-12-05', createdAt: '2026-12-05T12:00:00.000Z' }, noon)).toBe(true)
    expect(isBeforeCheck({ date: '2026-12-05', createdAt: '2026-12-05T12:00:00.001Z' }, noon)).toBe(false)
    expect(isBeforeCheck({ date: '2026-12-06', createdAt: '2026-12-01T00:00:00.000Z' }, noon)).toBe(false)
  })

  it('правка й видалення врахованого запису змінюють незареєстровані, а не залишок', () => {
    const edited = base.map((t, i) => (i === 1 ? { ...t, amount: 260_000, baseAmount: 260_000 } : t))
    expect(unrecorded(household, edited, [noon])[0]!.delta).toBe(-5_433)
    expect(balanceOn(household, edited, [noon], '2026-12-05')).toBe(1_234_567)
    const removed = base.map((t, i) => (i === 1 ? { ...t, deleted: true } : t))
    expect(unrecorded(household, removed, [noon])[0]!.delta).toBe(1_234_567 - 1_500_000)
    expect(balanceOn(household, removed, [noon], '2026-12-05')).toBe(1_234_567)
  })

  it('фактична сума, більша за записи, — незареєстровані надходження', () => {
    const more = check('2026-12-05', '12:00', 1_260_000)
    expect(unrecorded(household, base, [more])[0]!.delta).toBe(10_000)
  })

  it('звірка без різниці теж діє, але незареєстрованих не дає', () => {
    const exact = check('2026-12-05', '12:00', 1_250_000)
    expect(unrecorded(household, base, [exact])[0]!.delta).toBe(0)
    expect(unrecordedEntries(household, base, [exact])).toEqual([])
    expect(lastCheck(household, [exact], '2026-12-05')).toBe(exact)
  })

  it('зміна початкового залишку після звірки впливає на незареєстровані, а не на залишок', () => {
    const richer = { ...household, openingBalance: 1_010_000 }
    expect(unrecorded(richer, base, [noon])[0]!.delta).toBe(-25_433)
    expect(balanceOn(richer, base, [noon], '2026-12-05')).toBe(1_234_567)
  })

  it('видалена звірка й звірка до початку обліку не враховуються', () => {
    const deleted = { ...noon, deleted: true }
    const early = check('2026-11-20', '12:00', 5)
    expect(balanceOn(household, base, [deleted, early], '2026-12-05')).toBe(1_250_000)
    expect(unrecorded(household, base, [deleted, early])).toEqual([])
    expect(activeChecks(household, [deleted, early, noon])).toEqual([noon])
  })

  it('звірка з майбутньою датою чекає свого дня', () => {
    const tomorrow = check('2026-12-06', '09:00', 900_000)
    expect(balanceOn(household, base, [tomorrow], '2026-12-05')).toBe(1_250_000)
    expect(lastCheck(household, [tomorrow], '2026-12-05')).toBeNull()
    expect(balanceOn(household, base, [tomorrow], '2026-12-06')).toBe(900_000)
  })

  it('кілька звірок: кожна рахується від попередньої', () => {
    const second = check('2026-12-10', '20:00', 1_100_000)
    const list = [
      ...base,
      tx({ date: '2026-12-07', amount: 100_000 }),
      tx({ date: '2026-12-09', kind: 'income', amount: 20_000 }),
      tx({ date: '2026-12-11', amount: 5_000 }),
    ]
    const result = unrecorded(household, list, [second, noon])
    expect(result.map((item) => item.check.id)).toEqual([noon.id, second.id])
    // Від 1 234 567: −100 000 + 20 000 = 1 154 567 за записами, насправді 1 100 000.
    expect(result[1]).toMatchObject({ expected: 1_154_567, delta: -54_567 })
    expect(balanceOn(household, list, [second, noon], '2026-12-09')).toBe(1_154_567)
    expect(balanceOn(household, list, [second, noon], '2026-12-11')).toBe(1_095_000)
  })

  it('дві звірки з двох телефонів не конфліктують: діє пізніша', () => {
    const mine = check('2026-12-05', '12:00', 1_234_567)
    const partner = check('2026-12-05', '18:00', 1_230_000, { id: 'partner', createdBy: 'eve' })
    const result = unrecorded(household, base, [partner, mine])
    expect(result.map((item) => item.delta)).toEqual([-15_433, -4_567])
    expect(balanceOn(household, base, [partner, mine], '2026-12-05')).toBe(1_230_000)
  })

  it('звірки з однаковим часом стоять у сталому порядку', () => {
    const a = check('2026-12-05', '12:00', 1_240_000, { id: 'a' })
    const b = check('2026-12-05', '12:00', 1_230_000, { id: 'b' })
    expect(activeChecks(household, [b, a]).map((c) => c.id)).toEqual(['a', 'b'])
    expect(balanceOn(household, base, [b, a], '2026-12-05')).toBe(1_230_000)
  })

  it('balanceAt дає залишок за записами на будь-яку мить', () => {
    const point = { date: '2026-12-03', createdAt: '2026-12-03T07:00:00.000Z' }
    // Витрата 3 грудня внесена о 08:00, тобто після цієї миті.
    expect(balanceAt(household, base, [noon], point)).toBe(1_500_000)
    expect(balanceAt(household, base, [noon], { date: '2026-12-05', createdAt: '2026-12-05T11:59:00.000Z' })).toBe(1_250_000)
    expect(balanceAt(household, base, [noon], { date: '2026-12-05', createdAt: '2026-12-05T12:00:00.000Z' })).toBe(1_234_567)
  })
})

describe('незареєстровані як записи', () => {
  const household = { openingBalance: 100_000, openingDate: null, baseCurrency: 'HUF' }
  const list = [tx({ date: '2026-12-02', amount: 20_000 })]
  const less = check('2026-12-05', '12:00', 70_000, { note: 'готівка' })
  const more = check('2026-12-20', '12:00', 75_000)

  it('по одному запису на звірку з різницею: дата звірки, «Спільне», змінні', () => {
    const entries = unrecordedEntries(household, list, [less, more])
    expect(entries).toHaveLength(2)
    expect(entries[0]).toMatchObject({
      date: '2026-12-05',
      kind: 'expense',
      amount: 10_000,
      baseAmount: 10_000,
      currency: 'HUF',
      categoryId: UNRECORDED_CATEGORY_ID,
      rhythm: 'variable',
      memberId: null,
      note: 'готівка',
      deleted: false,
    })
    expect(entries[1]).toMatchObject({ date: '2026-12-20', kind: 'income', amount: 5_000, baseAmount: 5_000 })
  })

  it('запис знає свою звірку', () => {
    const [entry] = unrecordedEntries(household, list, [less])
    expect(isUnrecorded(entry!)).toBe(true)
    expect(checkIdOf(entry!)).toBe(less.id)
    expect(isUnrecorded(list[0]!)).toBe(false)
    expect(checkIdOf(list[0]!)).toBeNull()
  })

  it('разом із незареєстрованими рух дорівнює зміні залишку', () => {
    const entries = unrecordedEntries(household, list, [less, more])
    const sum = totals([...list, ...entries])
    expect(household.openingBalance + sum.net).toBe(balanceOn(household, list, [less, more], '2026-12-31'))
  })

  it('та сама тотожність на вигаданих даних за 14 місяців', () => {
    const today = '2026-12-05'
    const data = generateFakeData({ today })
    const home = data.tables.household[0]!
    const { transactions, balanceChecks } = data.tables
    expect(balanceChecks.length).toBeGreaterThan(2)
    const sum = totals([...transactions, ...unrecordedEntries(home, transactions, balanceChecks)])
    expect(home.openingBalance + sum.net).toBe(balanceOn(home, transactions, balanceChecks, today))
  })
})

describe('запис у формі', () => {
  const household = { openingBalance: 500_000, openingDate: '2026-12-01' }
  const first = check('2026-12-05', '12:00', 480_000)
  const second = check('2026-12-10', '12:00', 450_000)
  const now = '2026-12-12T10:00:00.000Z'

  it('coveringCheck: перша звірка, у якій запис уже враховано', () => {
    expect(coveringCheck(household, [second, first], { date: '2026-12-03', createdAt: now })?.id).toBe(first.id)
    expect(coveringCheck(household, [second, first], { date: '2026-12-07', createdAt: now })?.id).toBe(second.id)
    // Новий запис із датою дня звірки внесено після неї.
    expect(coveringCheck(household, [second, first], { date: '2026-12-10', createdAt: now })).toBeNull()
    expect(coveringCheck(household, [second, first], { date: '2026-12-12', createdAt: now })).toBeNull()
    expect(coveringCheck(household, [], { date: '2026-12-03', createdAt: now })).toBeNull()
    // Запис до початку обліку не рахується взагалі, тож і звірка його не покриває.
    expect(coveringCheck(household, [second, first], { date: '2026-11-30', createdAt: now })).toBeNull()
  })

  it('balanceEffect: скільки запис додає до залишку на сьогодні', () => {
    const today = '2026-12-12'
    const effect = (date: string, kind: 'expense' | 'income' = 'expense') =>
      balanceEffect(household, [first, second], { date, createdAt: now, kind, baseAmount: 7_000 }, today)
    expect(effect('2026-12-12')).toBe(-7_000)
    expect(effect('2026-12-11', 'income')).toBe(7_000)
    // День останньої звірки, але внесено після неї.
    expect(effect('2026-12-10')).toBe(-7_000)
    // Уже враховано в звірці: залишок не зміниться.
    expect(effect('2026-12-08')).toBe(0)
    // Майбутня дата й дата до початку обліку.
    expect(effect('2026-12-13')).toBe(0)
    expect(effect('2026-11-30')).toBe(0)
    // Без звірок рахується все від початку обліку.
    expect(balanceEffect(household, [], { date: '2026-12-08', createdAt: now, kind: 'expense', baseAmount: 7_000 }, today)).toBe(-7_000)
  })

  it('старий запис, створений у день звірки до неї, залишку не змінює', () => {
    const existing = { date: '2026-12-10', createdAt: '2026-12-10T09:00:00.000Z', kind: 'expense' as const, baseAmount: 7_000 }
    expect(balanceEffect(household, [first, second], existing, '2026-12-12')).toBe(0)
    expect(coveringCheck(household, [first, second], existing)?.id).toBe(second.id)
  })
})
