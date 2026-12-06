import type { AmountRule } from './amounts'
import { balanceAt } from './balance'
import { presetId, seedCategories } from './categories'
import { addDays, daysInMonth, toIso, weekdayOf, type IsoDate } from './date'
import {
  HOUSEHOLD_ID,
  budgetId,
  occurrenceId,
  type BalanceCheck,
  type Budget,
  type Goal,
  type GoalEntry,
  type Household,
  type Kind,
  type Member,
  type MemberKind,
  type Occurrence,
  type PlanItem,
  type Rate,
  type Rhythm,
  type Scenario,
  type Schedule,
  type Tables,
  type Transaction,
} from './model'
import { DEFAULT_BASE_CURRENCY } from './money'
import { FIRST_MONTH, addMonths, parseMonthKey, type MonthKey } from './month'
import { toBaseAmount } from './rates'
import { createRecord, type Stamp } from './record'
import { defaultRemindDays, rhythmOf, shiftWeekend } from './schedule'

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
  const categories = seedCategories()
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

  /* ---------- План ---------- */
  // Окремий генератор випадкових чисел: план не зсуває числа, з яких складаються записи.
  const planRandom = mulberry32(seed ^ 0x51ed270b)
  const planHex = (n: number) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(planRandom() * 16)]).join('')
  const planStamp = (now: string): Stamp => ({
    by: adam.id,
    now,
    uid: () => `${planHex(8)}-${planHex(4)}-4${planHex(3)}-a${planHex(3)}-${planHex(12)}`,
    rev: () => planHex(12),
  })
  const monthAt = (i: number) => parseMonthKey(addMonths(firstMonth, i))
  /** День `d` у місяці з номером `i` від початку історії. */
  const dayIn = (i: number, d: number): IsoDate => {
    const { year, month } = monthAt(i)
    return toIso(year, month, Math.min(d, daysInMonth(year, month)))
  }
  /** Перший місяць історії, що припадає на один із календарних місяців. */
  const firstIndexOf = (...calendarMonths: number[]) => {
    for (let i = 0; i < 12; i++) if (calendarMonths.includes(monthAt(i).month)) return i
    return 0
  }
  const plan = (
    name: string,
    kind: Kind,
    presetKey: string,
    amounts: number | AmountRule[],
    schedule: Partial<Schedule> & Pick<Schedule, 'anchorDate'>,
    extra: Partial<Pick<PlanItem, 'memberId' | 'endDate' | 'setAside' | 'loan'>> = {},
  ): PlanItem => {
    const full: Schedule = { unit: 'month', every: 1, weekendShift: 'none', ...schedule }
    const rhythm = rhythmOf(full)
    return createRecord<PlanItem>(
      {
        name,
        kind,
        categoryId: presetId(`${kind}.${presetKey}`),
        rhythm,
        memberId: null,
        currency: DEFAULT_BASE_CURRENCY,
        amounts: typeof amounts === 'number' ? [{ fromMonth: FIRST_MONTH, amount: amounts }] : amounts,
        schedule: full,
        startDate: null,
        endDate: null,
        setAside: false,
        remindDays: defaultRemindDays(kind, rhythm),
        active: true,
        loan: null,
        ...extra,
      },
      planStamp(setupTime),
    )
  }
  // Кредит за авто: борг на початок історії такий, що рівні платежі гасять його разом з останньою датою плану.
  const carLoan = { payment: 85_000, count: months + 10, rate: '9.9' }
  let carDebt = 0
  for (let i = 0; i < carLoan.count; i++) carDebt = (carDebt + carLoan.payment) / (1 + Number(carLoan.rate) / 1200)
  /** Місяць, з якого зросла зарплата Адама й ліміт на їжу. */
  const raiseIndex = 8
  const raiseMonth = addMonths(firstMonth, raiseIndex)
  const plans = {
    salaryAdam: plan(
      'Зарплата Адама',
      'income',
      'salary',
      [
        { fromMonth: FIRST_MONTH, amount: 620_000 },
        { fromMonth: raiseMonth, amount: 655_000 },
      ],
      { anchorDate: dayIn(0, 10), weekendShift: 'before' },
      { memberId: adam.id },
    ),
    salaryEve: plan('Зарплата Єви', 'income', 'salary', 480_000, { anchorDate: dayIn(0, 5), weekendShift: 'before' }, { memberId: eve.id }),
    rent: plan('Оренда квартири', 'expense', 'housing.rent', 290_000, { anchorDate: dayIn(0, 1) }),
    utilities: plan('Комунальні', 'expense', 'housing.utilities', 55_000, { anchorDate: dayIn(0, 15) }),
    telecom: plan('Інтернет і телефони', 'expense', 'housing.telecom', 14_990, { anchorDate: dayIn(0, 20) }),
    loan: plan(
      'Кредит за авто',
      'expense',
      'loans',
      carLoan.payment,
      { anchorDate: dayIn(0, 8) },
      {
        endDate: dayIn(carLoan.count - 1, 8),
        // Запас на заокруглення відсотків: останній платіж виходить трохи меншим за звичайний, а не більшим.
        loan: { balance: Math.floor(carDebt) - carLoan.count, date: startDate, rate: carLoan.rate },
      },
    ),
    netflix: plan('Netflix', 'expense', 'subscriptions', 4_490, { anchorDate: dayIn(0, 3) }),
    spotify: plan('Spotify', 'expense', 'subscriptions', 2_990, { anchorDate: dayIn(0, 12) }, { memberId: adam.id }),
    insurance: plan('КАСКО на рік', 'expense', 'car.insurance', 118_000, { unit: 'year', anchorDate: dayIn(firstIndexOf(3), 14) }, { setAside: true }),
    vet: plan('Щеплення тварин', 'expense', 'pets.vet', 30_000, { every: 6, anchorDate: dayIn(2, 20) }, { setAside: true }),
    service: plan(
      'ТО авто',
      'expense',
      'car.service',
      70_000,
      { every: 6, anchorDate: dayIn(firstIndexOf(4, 10), 15) },
      { memberId: adam.id, setAside: true },
    ),
    gifts: plan('Подарунки до свят', 'expense', 'other', 60_000, { unit: 'once', anchorDate: addDays(today, 16) }),
  }

  /* ---------- Записи ---------- */
  const transactions: Transaction[] = []
  /** Оплата планового платежу: `due` — дата за розкладом. `unpaid` — запису немає, платіж чекає оплати. */
  interface Link {
    plan: PlanItem
    due: IsoDate
    unpaid?: boolean
  }
  const add = (
    date: IsoDate,
    kind: Kind,
    presetKey: string,
    rhythm: Rhythm,
    amount: number,
    memberId: string | null,
    note = '',
    currency = DEFAULT_BASE_CURRENCY,
    link?: Link,
  ) => {
    if (date > today || date < startDate) return
    const base = toBaseAmount(amount, currency, date, household.baseCurrency, rates)
    if (!base) throw new Error(`no rate for ${currency}`)
    const time = `${String(int(7, 21)).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}`
    const record = createRecord<Transaction>(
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
        planItemId: link?.plan.id ?? null,
        dueDate: link?.due ?? null,
        goalId: null,
      },
      stampAt(pick(adults), `${date}T${time}.000Z`),
    )
    // Випадкові числа витрачено в будь-якому разі: несплачений платіж не зсуває решту записів.
    if (!link?.unpaid) transactions.push(record)
  }
  const paid = (item: PlanItem, due: IsoDate, unpaid = false): [string, string, Link] => ['', DEFAULT_BASE_CURRENCY, { plan: item, due, unpaid }]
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

    add(workday(day(10)), 'income', 'salary', 'fixed', i >= raiseIndex ? 655_000 : 620_000, adam.id, ...paid(plans.salaryAdam, day(10)))
    add(workday(day(5)), 'income', 'salary', 'fixed', 480_000, eve.id, ...paid(plans.salaryEve, day(5)))
    if (chance(0.35)) add(anyDay(), 'income', 'business', 'variable', round(int(60_000, 180_000), 1000), eve.id, 'замовлення')
    if (month === 12) add(day(20), 'income', 'other', 'oneoff', 100_000, null, 'подарунок від батьків')

    add(day(1), 'expense', 'housing.rent', 'fixed', 290_000, null, ...paid(plans.rent, day(1)))
    add(
      day(15),
      'expense',
      'housing.utilities',
      'fixed',
      round(int(38_000, 62_000) + (winter ? 25_000 : 0), 100),
      null,
      ...paid(plans.utilities, day(15)),
    )
    add(day(20), 'expense', 'housing.telecom', 'fixed', 14_990, null, ...paid(plans.telecom, day(20)))
    add(day(8), 'expense', 'loans', 'fixed', carLoan.payment, null, 'авто', DEFAULT_BASE_CURRENCY, { plan: plans.loan, due: day(8) })
    // Останній платіж за Netflix ще не внесено: на Огляді він прострочений.
    add(day(3), 'expense', 'subscriptions', 'fixed', 4_490, null, 'Netflix', DEFAULT_BASE_CURRENCY, {
      plan: plans.netflix,
      due: day(3),
      unpaid: i === months - 1,
    })
    add(day(12), 'expense', 'subscriptions', 'fixed', 2_990, adam.id, 'Spotify', DEFAULT_BASE_CURRENCY, { plan: plans.spotify, due: day(12) })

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
    if (i % 6 === 2) {
      add(anyDay(), 'expense', 'pets.vet', 'periodic', round(int(22_000, 40_000), 100), pick([cat.id, dog.id]), 'щеплення', DEFAULT_BASE_CURRENCY, {
        plan: plans.vet,
        due: day(20),
      })
    }
    if (month === 3) {
      add(day(14), 'expense', 'car.insurance', 'periodic', 118_000, null, 'КАСКО на рік', DEFAULT_BASE_CURRENCY, {
        plan: plans.insurance,
        due: day(14),
      })
    }
    if (month === 4 || month === 10) {
      add(anyDay(), 'expense', 'car.service', 'periodic', round(int(45_000, 90_000), 100), adam.id, 'ТО', DEFAULT_BASE_CURRENCY, {
        plan: plans.service,
        due: day(15),
      })
    }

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

  /* ---------- Збори ---------- */
  // Свій генератор випадкових чисел: збори не зсувають числа, з яких складаються записи й план.
  const goalRandom = mulberry32(seed ^ 0x2f6b9d31)
  const goalHex = (n: number) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(goalRandom() * 16)]).join('')
  const goalStamp = (by: string, now: string): Stamp => ({
    by,
    now,
    uid: () => `${goalHex(8)}-${goalHex(4)}-4${goalHex(3)}-a${goalHex(3)}-${goalHex(12)}`,
    rev: () => goalHex(12),
  })
  const goals: Goal[] = []
  const goalEntries: GoalEntry[] = []
  const nowIndex = months - 1
  const inHistory = (date: IsoDate) => date <= today && date >= startDate
  const goal = (
    name: string,
    emoji: string,
    targetAmount: number,
    targetDate: IsoDate,
    presetKey: string,
    created: IsoDate,
    by: string,
    extra: Partial<Pick<Goal, 'memberId' | 'closedDate'>> = {},
  ): Goal => {
    const record = createRecord<Goal>(
      { name, emoji, targetAmount, targetDate, categoryId: presetId(`expense.${presetKey}`), memberId: null, closedDate: null, ...extra },
      goalStamp(by, `${created}T19:10:00.000Z`),
    )
    goals.push(record)
    return record
  }
  /** Внесок до збору: не раніше, ніж збір створено, і лише в межах історії. */
  const save = (target: Goal, date: IsoDate, amount: number, by: string) => {
    if (!inHistory(date) || `${date}T19:30:00.000Z` < target.createdAt) return
    goalEntries.push(createRecord<GoalEntry>({ goalId: target.id, date, amount, note: '' }, goalStamp(by, `${date}T19:30:00.000Z`)))
  }
  /** Витрата зі збору: звичайний запис, позначений збором. */
  const spend = (target: Goal, date: IsoDate, amount: number, note: string, by: string) => {
    if (!inHistory(date)) return
    transactions.push(
      createRecord<Transaction>(
        {
          date,
          kind: 'expense',
          amount,
          currency: DEFAULT_BASE_CURRENCY,
          baseAmount: amount,
          categoryId: target.categoryId,
          rhythm: 'oneoff',
          memberId: target.memberId,
          note,
          planItemId: null,
          dueDate: null,
          goalId: target.id,
        },
        goalStamp(by, `${date}T18:20:00.000Z`),
      ),
    )
  }
  // Чинний збір: відпустка за пів року. Відкладають три місяці, у поточному місяці ще ні.
  const tripCreated = nowIndex >= 3 ? dayIn(nowIndex - 3, 6) : startDate
  const trip = goal('Відпустка на морі', '🏖️', 880_000, dayIn(nowIndex + 6, 20), 'leisure', tripCreated, adam.id)
  save(trip, dayIn(nowIndex - 3, 12), 130_000, adam.id)
  save(trip, dayIn(nowIndex - 2, 11), 100_000, eve.id)
  save(trip, dayIn(nowIndex - 1, 14), 90_000, adam.id)
  spend(trip, dayIn(nowIndex - 1, 22), 80_000, 'аванс за готель', eve.id)
  // Закритий збір: ноутбук, на який відкладали чотири місяці й купили.
  if (months >= 10) {
    const laptop = goal('Ноутбук Маркові', '💻', 320_000, dayIn(5, 28), 'other', dayIn(1, 9), eve.id, {
      memberId: marko.id,
      closedDate: dayIn(5, 18),
    })
    for (let i = 1; i <= 4; i++) save(laptop, dayIn(i, 12 + i), 80_000, i % 2 ? eve.id : adam.id)
    spend(laptop, dayIn(5, 17), 315_000, 'ноутбук', eve.id)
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

  /* ---------- Винятки плану й ліміти ---------- */
  const occurrences: Occurrence[] = []
  const recently = planStamp(`${addDays(today, -1)}T19:00:00.000Z`)
  /** Виняток лише для разу, що ще попереду: минулі рази вже сплачено записами. */
  const except = (item: PlanItem, dueDate: IsoDate, patch: Partial<Pick<Occurrence, 'date' | 'skipped' | 'amount'>>) => {
    if (shiftWeekend(dueDate, item.schedule.weekendShift) <= today) return
    occurrences.push(
      createRecord<Occurrence>(
        { planItemId: item.id, dueDate, date: null, skipped: false, amount: null, ...patch },
        recently,
        occurrenceId(item.id, dueDate),
      ),
    )
  }
  const last = months - 1
  except(plans.utilities, dayIn(last, 15), { date: dayIn(last, 18) })
  except(plans.telecom, dayIn(last, 20), { amount: 16_990 })
  except(plans.spotify, dayIn(last + 1, 12), { skipped: true })

  const limit = (presetKey: string, amounts: AmountRule[]) => {
    const categoryId = presetId(`expense.${presetKey}`)
    return createRecord<Budget>({ categoryId, amounts }, planStamp(setupTime), budgetId(categoryId))
  }
  const budgets = [
    limit('food', [
      { fromMonth: firstMonth, amount: 200_000 },
      { fromMonth: raiseMonth, amount: 215_000 },
    ]),
    limit('car.fuel', [{ fromMonth: firstMonth, amount: 60_000 }]),
    limit('leisure', [{ fromMonth: firstMonth, amount: 60_000 }]),
    limit('clothes', [{ fromMonth: firstMonth, amount: 50_000 }]),
  ]

  /* ---------- Сценарії «Що якби» ---------- */
  // Теж зі своїм генератором: сценарії не зсувають чисел решти даних.
  const scenarioRandom = mulberry32(seed ^ 0x51c3a7e9)
  const scenarioHex = (n: number) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(scenarioRandom() * 16)]).join('')
  const scenarioUid = () => `${scenarioHex(8)}-${scenarioHex(4)}-4${scenarioHex(3)}-a${scenarioHex(3)}-${scenarioHex(12)}`
  const scenarioStamp = (by: string, now: string): Stamp => ({ by, now, uid: scenarioUid, rev: () => scenarioHex(12) })
  const once = (anchorDate: IsoDate): Schedule => ({ unit: 'once', every: 1, anchorDate, weekendShift: 'none' })
  const soon = nowIndex + 2
  const soonMonth = addMonths(firstMonth, soon)
  const scenarios = [
    // Нове авто: перший внесок, новий кредит на три роки, а старий кредит закривається.
    createRecord<Scenario>(
      {
        name: 'Нове авто в кредит',
        horizonMonths: 12,
        items: [
          {
            type: 'add',
            id: scenarioUid(),
            name: 'Перший внесок за авто',
            kind: 'expense',
            categoryId: presetId('expense.car'),
            memberId: null,
            amount: 450_000,
            schedule: once(dayIn(soon, 5)),
            endDate: null,
          },
          {
            type: 'add',
            id: scenarioUid(),
            name: 'Кредит за нове авто',
            kind: 'expense',
            categoryId: presetId('expense.loans'),
            memberId: null,
            amount: 62_000,
            schedule: { unit: 'month', every: 1, anchorDate: dayIn(soon, 18), weekendShift: 'none' },
            endDate: dayIn(soon + 35, 18),
          },
          { type: 'stop', id: scenarioUid(), planItemId: plans.loan.id, fromMonth: soonMonth },
        ],
        appliedDate: null,
      },
      scenarioStamp(adam.id, `${addDays(today, -4)}T20:15:00.000Z`),
    ),
    // Дрібна економія: без однієї підписки й дешевший тариф.
    createRecord<Scenario>(
      {
        name: 'Менше підписок',
        horizonMonths: 6,
        items: [
          { type: 'stop', id: scenarioUid(), planItemId: plans.netflix.id, fromMonth: addMonths(firstMonth, nowIndex + 1) },
          { type: 'amount', id: scenarioUid(), planItemId: plans.telecom.id, fromMonth: addMonths(firstMonth, nowIndex + 1), amount: 9_990 },
        ],
        appliedDate: null,
      },
      scenarioStamp(eve.id, `${addDays(today, -2)}T21:05:00.000Z`),
    ),
  ]

  return {
    tables: {
      members,
      categories,
      transactions,
      planItems: Object.values(plans),
      occurrences,
      budgets,
      goals,
      goalEntries,
      scenarios,
      rates,
      balanceChecks,
      household: [household],
    },
    meId: adam.id,
  }
}
