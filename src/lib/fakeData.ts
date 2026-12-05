import { balanceAt } from './balance'
import { presetId, seedCategories } from './categories'
import { addDays, daysInMonth, toIso, weekdayOf, type IsoDate } from './date'
import {
  HOUSEHOLD_ID,
  type BalanceCheck,
  type Household,
  type Kind,
  type Member,
  type MemberKind,
  type Rate,
  type Rhythm,
  type Tables,
  type Transaction,
} from './model'
import { DEFAULT_BASE_CURRENCY } from './money'
import { FIRST_MONTH, addMonths, parseMonthKey, type MonthKey } from './month'
import { toBaseAmount } from './rates'
import { createRecord, type Stamp } from './record'

/**
 * Генератор вигаданих даних для тестів і знімків екрана. Справжніх фінансових
 * даних у репозиторії немає. Той самий `seed` завжди дає той самий результат.
 */
export interface FakeOptions {
  /** Сьогоднішня дата: записи не йдуть далі за неї. */
  today: IsoDate
  /** Скільки місяців історії, разом із поточним. */
  months?: number
  seed?: number
  /** День початку бюджетного місяця. */
  monthStartDay?: number
}

export interface FakeData {
  tables: Tables
  /** Персонаж «хто я» для телефона, на якому відкриваються ці дані. */
  meId: string
}

/** Резервний фонд у вигаданих даних, у базовій валюті. */
const RESERVE_FUND = 500_000

/** Простий відтворюваний генератор випадкових чисел. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function generateFakeData(options: FakeOptions): FakeData {
  const { today, months = 14, seed = 20261205, monthStartDay = 1 } = options
  const random = mulberry32(seed)
  const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1))
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!
  const chance = (p: number) => random() < p
  const hex = (n: number) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(random() * 16)]).join('')
  const uid = () => `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`
  const rev = () => hex(12)

  const currentMonth: MonthKey = today.slice(0, 7)
  const firstMonth = addMonths(currentMonth, -(months - 1))
  const start = parseMonthKey(firstMonth)
  const startDate = toIso(start.year, start.month, 1)
  const setupTime = `${addDays(startDate, -1)}T18:00:00.000Z`

  const stampAt = (by: string | null, now: string): Stamp => ({ by, now, uid, rev })

  /* ---------- Персонажі ---------- */
  const adamId = uid()
  const person = (name: string, kind: MemberKind, emoji: string, color: string, id?: string) =>
    createRecord<Member>({ name, kind, emoji, color, archived: false }, stampAt(adamId, setupTime), id)
  const adam = person('Адам', 'adult', '🧔', '#0f766e', adamId)
  const eve = person('Єва', 'adult', '👩', '#db2777')
  const marko = person('Марко', 'child', '👦', '#2563eb')
  const cat = person('Мурчик', 'pet', '🐱', '#ea580c')
  const dog = person('Бублик', 'pet', '🐶', '#ca8a04')
  const members = [adam, eve, marko, cat, dog]
  const adults = [adam.id, eve.id]

  /* ---------- Типи, налаштування, курси ---------- */
  const categories = seedCategories(stampAt(adam.id, setupTime))
  const household = createRecord<Household>(
    {
      baseCurrency: DEFAULT_BASE_CURRENCY,
      currencies: [DEFAULT_BASE_CURRENCY, 'EUR', 'UAH'],
      openingBalance: 850_000,
      openingDate: startDate,
      monthStarts: [{ fromMonth: FIRST_MONTH, day: monthStartDay }],
      reserveFund: [{ fromMonth: FIRST_MONTH, amount: RESERVE_FUND }],
    },
    stampAt(adam.id, setupTime),
    HOUSEHOLD_ID,
  )
  const rate = (currency: string, fromDate: IsoDate, value: string) =>
    createRecord<Rate>({ currency, fromDate, rate: value }, stampAt(adam.id, `${fromDate}T08:00:00.000Z`))
  const rateChange = parseMonthKey(addMonths(firstMonth, Math.min(7, months - 1)))
  const rates = [
    rate('EUR', startDate, '385'),
    rate('EUR', toIso(rateChange.year, rateChange.month, 1), '396.5'),
    rate('UAH', startDate, '8.9'),
  ]

  /* ---------- Записи ---------- */
  const transactions: Transaction[] = []
  const add = (
    date: IsoDate,
    kind: Kind,
    presetKey: string,
    rhythm: Rhythm,
    amount: number,
    memberId: string | null,
    note = '',
    currency = DEFAULT_BASE_CURRENCY,
  ) => {
    if (date > today || date < startDate) return
    const base = toBaseAmount(amount, currency, date, household.baseCurrency, rates)
    if (!base) throw new Error(`no rate for ${currency}`)
    const time = `${String(int(7, 21)).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}`
    transactions.push(
      createRecord<Transaction>(
        {
          date,
          kind,
          amount,
          currency,
          baseAmount: base.baseAmount,
          categoryId: presetId(`${kind}.${presetKey}`),
          rhythm,
          memberId,
          note,
          planItemId: null,
          dueDate: null,
        },
        stampAt(pick(adults), `${date}T${time}.000Z`),
      ),
    )
  }
  const round = (value: number, step: number) => Math.round(value / step) * step
  /** Зарплата у вихідний приходить у п'ятницю перед ним. */
  const workday = (date: IsoDate): IsoDate => {
    const wd = weekdayOf(date)
    return wd === 6 ? addDays(date, -1) : wd === 0 ? addDays(date, -2) : date
  }

  for (let i = 0; i < months; i++) {
    const { year, month } = parseMonthKey(addMonths(firstMonth, i))
    const day = (d: number) => toIso(year, month, Math.min(d, daysInMonth(year, month)))
    const anyDay = () => day(int(1, daysInMonth(year, month)))
    const winter = [11, 12, 1, 2].includes(month)

    add(workday(day(10)), 'income', 'salary', 'fixed', i >= 8 ? 655_000 : 620_000, adam.id)
    add(workday(day(5)), 'income', 'salary', 'fixed', 480_000, eve.id)
    if (chance(0.35)) add(anyDay(), 'income', 'business', 'variable', round(int(60_000, 180_000), 1000), eve.id, 'замовлення')
    if (month === 12) add(day(20), 'income', 'other', 'oneoff', 100_000, null, 'подарунок від батьків')

    add(day(1), 'expense', 'housing.rent', 'fixed', 290_000, null)
    add(day(15), 'expense', 'housing.utilities', 'fixed', round(int(38_000, 62_000) + (winter ? 25_000 : 0), 100), null)
    add(day(20), 'expense', 'housing.telecom', 'fixed', 14_990, null)
    add(day(8), 'expense', 'loans', 'fixed', 85_000, null, 'авто')
    add(day(3), 'expense', 'subscriptions', 'fixed', 4_490, null, 'Netflix')
    add(day(12), 'expense', 'subscriptions', 'fixed', 2_990, adam.id, 'Spotify')

    for (let n = int(8, 11); n > 0; n--) {
      add(anyDay(), 'expense', 'food.groceries', 'variable', round(int(6_000, 28_000), 10), null, pick(['Lidl', 'Aldi', 'Spar', 'ринок', '', '']))
    }
    for (let n = int(3, 6); n > 0; n--) {
      add(anyDay(), 'expense', 'food.cafe', 'variable', round(int(2_500, 14_000), 10), pick([adam.id, eve.id, null]), pick(['кава', 'обід', '', 'піца']))
    }
    for (let n = int(2, 3); n > 0; n--) add(anyDay(), 'expense', 'car.fuel', 'variable', round(int(16_000, 29_000), 10), adam.id)
    for (let n = int(1, 2); n > 0; n--) {
      add(anyDay(), 'expense', 'pets.petfood', 'variable', round(int(7_000, 15_000), 10), pick([cat.id, dog.id]))
    }
    if (i % 6 === 2) add(anyDay(), 'expense', 'pets.vet', 'periodic', round(int(22_000, 40_000), 100), pick([cat.id, dog.id]), 'щеплення')
    if (month === 3) add(day(14), 'expense', 'car.insurance', 'periodic', 118_000, null, 'КАСКО на рік')
    if (month === 4 || month === 10) add(anyDay(), 'expense', 'car.service', 'periodic', round(int(45_000, 90_000), 100), adam.id, 'ТО')

    for (let n = int(0, 2); n > 0; n--) {
      add(anyDay(), 'expense', 'health', 'variable', round(int(3_000, 18_000), 10), pick([adam.id, eve.id, marko.id]), pick(['аптека', 'лікар', '']))
    }
    for (let n = int(0, 2); n > 0; n--) {
      add(anyDay(), 'expense', 'clothes', 'variable', round(int(8_000, 45_000), 10), pick([adam.id, eve.id, marko.id]))
    }
    for (let n = int(1, 3); n > 0; n--) add(anyDay(), 'expense', 'home', 'variable', round(int(2_000, 20_000), 10), null)
    for (let n = int(1, 4); n > 0; n--) {
      add(anyDay(), 'expense', 'leisure', 'variable', round(int(4_000, 35_000), 10), pick([null, null, marko.id, eve.id]), pick(['кіно', 'басейн', '', 'книжки']))
    }
    if (chance(0.2)) {
      add(anyDay(), 'expense', 'other', 'oneoff', round(int(15_000, 150_000), 100), null, pick(['ремонт пральної машини', 'подарунок', 'штраф', 'меблі']))
    }
    if (month === 7) {
      for (let n = int(3, 5); n > 0; n--) {
        add(day(int(12, 22)), 'expense', pick(['leisure', 'food.cafe']), 'oneoff', int(15, 120) * 100, null, 'відпустка', 'EUR')
      }
    }
    if (month === 1 || month === 8) add(anyDay(), 'expense', 'other', 'oneoff', 150_000, eve.id, 'переказ бабусі', 'UAH')
  }

  transactions.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.createdAt < b.createdAt ? -1 : 1))

  /* ---------- Звірки залишку ---------- */
  const balanceChecks: BalanceCheck[] = []
  /** Звірка ввечері, після всіх записів дня: фактична сума відрізняється від записів на `delta`. */
  const check = (date: IsoDate, delta: number, by: string, note = '') => {
    if (date > today || date < startDate) return
    const now = `${date}T22:30:00.000Z`
    const expected = balanceAt(household, transactions, balanceChecks, { date, createdAt: now })
    balanceChecks.push(createRecord<BalanceCheck>({ date, amount: expected + delta, note }, stampAt(by, now)))
  }
  // Раз на квартал: здебільшого бракує дрібних готівкових витрат, раз знайшлося зайве, раз усе збіглося.
  for (let i = 2; i < months - 1; i += 3) {
    const { year, month } = parseMonthKey(addMonths(firstMonth, i))
    const delta = i === 5 ? int(20, 90) * 100 : i === 8 ? 0 : -(int(15, 140) * 100 + int(0, 99))
    check(toIso(year, month, 25), delta, pick(adults), i === 5 ? 'повернули борг' : '')
  }
  check(addDays(today, -2), -(int(30, 90) * 100 + 33), adam.id, 'готівка')

  return {
    tables: { members, categories, transactions, rates, balanceChecks, household: [household] },
    meId: adam.id,
  }
}
