import { describe, expect, it } from 'vitest'
import {
  ADVICE_KINDS,
  ADVICE_LEVELS,
  buildAdvice,
  hideAdvice,
  normalizeHidden,
  showAdvice,
  splitAdvice,
  type Advice,
  type AdviceInput,
  type AdviceKind,
} from './advice'
import { ADVICE_RULES } from './adviceRules'
import { balanceOn, unrecordedEntries } from './balance'
import { presetId, seedCategories } from './categories'
import { forecast } from './forecast'
import { buildGoalIndex, goalLag, goalStates, goalsSaved } from './goals'
import type { BalanceCheck, Budget, Goal, GoalEntry, Occurrence, PlanItem, Transaction } from './model'
import { FIRST_MONTH } from './month'
import { dataStart } from './periods'
import { buildPlanIndex, HEAVY_MONTH_EXCESS, needsAttention } from './plan'
import { reserveState } from './reserve'
import { setAsideLines, setAsideTotal } from './setAside'
import { budget, check, goal, goalEntry, household, monthly, payment, plainContext as ctx, planItem, tx } from './testkit'

// 5 грудня 2026 — субота. Облік із 1 червня: червень–листопад повні, грудень триває.
const today = '2026-12-05'
const categories = seedCategories()
const food = presetId('expense.food')
const groceries = presetId('expense.food.groceries')
const leisure = presetId('expense.leisure')
const clothes = presetId('expense.clothes')
const subscriptionsType = presetId('expense.subscriptions')

interface Scenario {
  transactions?: Transaction[]
  checks?: BalanceCheck[]
  planItems?: PlanItem[]
  occurrences?: Occurrence[]
  budgets?: Budget[]
  goals?: Goal[]
  goalEntries?: GoalEntry[]
  reserve?: number
  opening?: { balance: number; date: string | null }
  today?: string
  backup?: AdviceInput['backup']
}

function input(scenario: Scenario): AdviceInput {
  const transactions = scenario.transactions ?? []
  const day = scenario.today ?? today
  const opening = scenario.opening ?? { balance: 1_000_000, date: '2026-06-01' }
  const home = household({ openingBalance: opening.balance, openingDate: opening.date })
  const reserveFund = scenario.reserve ? [{ fromMonth: FIRST_MONTH, amount: scenario.reserve }] : []
  const checks = scenario.checks ?? []
  const index = buildPlanIndex(scenario.planItems ?? [], scenario.occurrences ?? [], transactions)
  const goalIndex = buildGoalIndex(scenario.goals ?? [], scenario.goalEntries ?? [], transactions)
  const goals = goalStates(goalIndex, ctx.monthStarts, day)
  const result = forecast({
    household: home,
    monthStarts: ctx.monthStarts,
    reserveFund,
    transactions,
    checks,
    categories,
    budgets: scenario.budgets ?? [],
    index,
    ctx,
    goals,
    today: day,
  })
  const balance = balanceOn(home, transactions, checks, day)
  const setAside = setAsideTotal(setAsideLines(index, ctx, day))
  return {
    today: day,
    monthStarts: ctx.monthStarts,
    categories,
    entries: [...transactions, ...unrecordedEntries(home, transactions, checks)],
    start: dataStart(home, transactions),
    budgets: scenario.budgets ?? [],
    index,
    ctx,
    attention: needsAttention(index, ctx, day),
    goals,
    goalIndex,
    forecast: result,
    reserve: reserveState(balance, scenario.reserve ?? 0, setAside + goalsSaved(goals)),
    backup: scenario.backup ?? null,
  }
}

const advise = (scenario: Scenario) => buildAdvice(input(scenario))
const kinds = (list: readonly Advice[]) => list.map((advice) => advice.kind)
const one = <K extends AdviceKind>(list: readonly Advice[], kind: K) =>
  list.find((advice): advice is Advice & { kind: K } => advice.kind === kind)

/** Грошей стільки, що прогноз і резервний фонд мовчать: перевіряється лише одна порада. */
const rich = (date = '2026-06-01') => ({ balance: 100_000_000, date })

/** Витрати типу по місяцях від червня: по одному запису 15 числа. */
const monthlySpend = (categoryId: string, amounts: readonly number[]) =>
  amounts.map((amount, i) => tx({ date: `2026-${String(6 + i).padStart(2, '0')}-15`, categoryId, amount }))

describe('без даних порад немає', () => {
  it('порожній облік', () => {
    expect(advise({ opening: { balance: 0, date: null } })).toEqual([])
  })
})

describe('категорія росте', () => {
  it('середнє за три місяці більше за середнє попередніх трьох на 15% і більше', () => {
    const list = advise({
      opening: rich(),
      transactions: [
        ...monthlySpend(groceries, [100_000, 100_000, 100_000, 110_000, 120_000, 130_000]),
        ...monthlySpend(leisure, [50_000, 50_000, 50_000, 50_000, 50_000, 50_000]),
      ],
    })
    expect(kinds(list)).toEqual(['categoryGrowing'])
    const advice = one(list, 'categoryGrowing')!
    // Підтип згорнуто у свій тип: росте «Їжа».
    expect(advice).toMatchObject({ id: `categoryGrowing:${food}`, level: 'attention', categoryId: food, average: 120_000, previous: 100_000 })
    expect(advice.growth).toBeCloseTo(0.2, 10)
  })

  it('рівно 15% — уже порада, 14% — ще ні', () => {
    const at = (last: number) =>
      advise({ opening: rich(), transactions: monthlySpend(groceries, [100_000, 100_000, 100_000, last, last, last]) }).length
    expect(ADVICE_RULES.growthMin).toBe(0.15)
    expect(at(115_000)).toBe(1)
    expect(at(114_000)).toBe(0)
  })

  it('потрібно шість повних місяців: із п’ятьма порівнювати нема з чим', () => {
    const transactions = monthlySpend(groceries, [100_000, 100_000, 100_000, 200_000, 200_000, 200_000])
    expect(advise({ transactions, opening: rich('2026-07-01') })).toEqual([])
    expect(advise({ transactions, opening: rich('2026-06-01') })).toHaveLength(1)
  })

  it('поточний неповний місяць на пораду не впливає', () => {
    const transactions = [
      ...monthlySpend(groceries, [100_000, 100_000, 100_000, 100_000, 100_000, 100_000]),
      tx({ date: '2026-12-03', categoryId: groceries, amount: 900_000 }),
    ]
    expect(kinds(advise({ transactions, opening: rich() }))).toEqual([])
  })

  it('тип, якого раніше не було, і дрібний тип не згадуються', () => {
    const list = advise({
      opening: rich(),
      transactions: [
        ...monthlySpend(groceries, [300_000, 300_000, 300_000, 300_000, 300_000, 300_000]),
        // Було нуль: ділити нема на що.
        ...monthlySpend(leisure, [0, 0, 0, 40_000, 40_000, 40_000]).filter((t) => t.amount > 0),
        // Виріс удвічі, але це менше ніж 2% витрат місяця.
        ...monthlySpend(clothes, [3_000, 3_000, 3_000, 6_000, 6_000, 6_000]),
      ],
    })
    expect(kinds(list)).toEqual([])
  })

  it('кілька типів: спершу той, що додав більше грошей', () => {
    const list = advise({
      opening: rich(),
      transactions: [
        ...monthlySpend(groceries, [100_000, 100_000, 100_000, 120_000, 120_000, 120_000]),
        ...monthlySpend(leisure, [50_000, 50_000, 50_000, 90_000, 90_000, 90_000]),
      ],
    })
    expect(list.map((advice) => advice.id)).toEqual([`categoryGrowing:${leisure}`, `categoryGrowing:${food}`])
  })
})

describe('важкий місяць попереду', () => {
  const rent = planItem('rent', { name: 'Оренда', amount: 100_000, schedule: monthly('2026-01-10'), startDate: '2026-12-01' })
  const insurance = (amount: number) =>
    planItem('insurance', {
      name: 'Страховка',
      amount,
      rhythm: 'periodic',
      schedule: { unit: 'year', every: 1, anchorDate: '2026-03-14', weekendShift: 'none' },
      startDate: '2026-12-01',
    })

  it('планові платежі майбутнього місяця перевищують середні на 30% і більше', () => {
    expect(HEAVY_MONTH_EXCESS).toBe(ADVICE_RULES.heavyMonthExcess)
    const list = advise({ planItems: [rent, insurance(120_000)] })
    const advice = one(list, 'heavyMonth')!
    // Одинадцять місяців по 100 000 і березень 220 000: середнє 110 000, березень більший удвічі.
    expect(advice).toMatchObject({ id: 'heavyMonth:2027-03', level: 'attention', month: '2027-03', total: 220_000, average: 110_000 })
    expect(advice.excess).toBeCloseTo(1, 10)
  })

  it('місяць, що перевищує середнє менше ніж на 30%, не згадується', () => {
    expect(one(advise({ planItems: [rent, insurance(20_000)] }), 'heavyMonth')).toBeUndefined()
  })

  it('поточний місяць — не «попереду»', () => {
    const now = planItem('repair', { name: 'Ремонт', amount: 500_000, rhythm: 'oneoff', schedule: { unit: 'once', every: 1, anchorDate: '2026-12-20', weekendShift: 'none' } })
    expect(one(advise({ planItems: [rent, now] }), 'heavyMonth')).toBeUndefined()
  })
})

describe('ліміт під загрозою', () => {
  // 5 грудня минуло 5 днів із 31: 16% місяця.
  const limit = budget(food, [{ fromMonth: FIRST_MONTH, amount: 200_000 }])

  it('витрачена частка випереджає прожиту частку місяця більш ніж на 10 відсоткових пунктів', () => {
    const list = advise({ budgets: [limit], transactions: [tx({ date: '2026-12-03', categoryId: groceries, amount: 60_000 })] })
    const advice = one(list, 'limitAtRisk')!
    expect(advice).toMatchObject({ id: `limitAtRisk:${food}`, level: 'attention', categoryId: food, limit: 200_000, spent: 60_000, over: 0, used: 0.3 })
    expect(advice.elapsed).toBeCloseTo(5 / 31, 10)
  })

  it('випередження на 10 пунктів і менше — ще не порада', () => {
    // 5/31 = 16,1%; 26% витраченого — це випередження на 9,9 пункта.
    const list = advise({ budgets: [limit], transactions: [tx({ date: '2026-12-03', categoryId: groceries, amount: 52_000 })] })
    expect(one(list, 'limitAtRisk')).toBeUndefined()
  })

  it('планові й разові витрати в ліміт не входять', () => {
    const list = advise({
      budgets: [limit],
      transactions: [tx({ date: '2026-12-03', categoryId: groceries, amount: 190_000, rhythm: 'oneoff' })],
    })
    expect(one(list, 'limitAtRisk')).toBeUndefined()
  })

  it('перевищений ліміт — та сама порада із сумою перевищення', () => {
    const list = advise({ budgets: [limit], transactions: [tx({ date: '2026-12-03', categoryId: groceries, amount: 230_000 })] })
    expect(one(list, 'limitAtRisk')).toMatchObject({ spent: 230_000, over: 30_000, used: 1.15 })
  })

  it('перевищений ліміт лишається порадою до кінця місяця', () => {
    // 31 грудня місяць прожито повністю, але 115% однаково більше за 100% + 10 пунктів.
    const list = advise({ today: '2026-12-31', budgets: [limit], transactions: [tx({ date: '2026-12-03', categoryId: groceries, amount: 230_000 })] })
    expect(one(list, 'limitAtRisk')).toMatchObject({ over: 30_000, elapsed: 1 })
  })
})

describe('резервний фонд, відкладене і прогноз', () => {
  const rent = planItem('rent', { name: 'Оренда', amount: 300_000, schedule: monthly('2026-01-10'), startDate: '2026-12-01' })

  it('фонд зачеплено: залишок менший за нього', () => {
    const list = advise({ opening: { balance: 420_000, date: '2026-06-01' }, reserve: 500_000 })
    expect(kinds(list)).toEqual(['reserveBreached'])
    expect(list[0]).toMatchObject({ id: 'reserveBreached', level: 'critical', shortfall: 80_000 })
  })

  it('фонд під загрозою: прогноз показує залишок, менший за фонд, у межах шести місяців', () => {
    const list = advise({ opening: { balance: 1_000_000, date: '2026-06-01' }, reserve: 500_000, planItems: [rent] })
    // Грудень 700 000, січень 400 000: фонд зачеплено в січні на 100 000.
    expect(one(list, 'reserveThreat')).toMatchObject({ level: 'attention', month: '2027-01', shortfall: 100_000 })
    // Лютий 100 000, березень −200 000: від'ємний залишок — окрема, критична порада.
    expect(one(list, 'balanceNegative')).toMatchObject({ level: 'critical', month: '2027-03', amount: -200_000 })
    expect(kinds(list).slice(0, 2)).toEqual(['balanceNegative', 'reserveThreat'])
  })

  it('далі ніж на шість місяців уперед поради не дивляться', () => {
    // 100 000 на місяць: фонд 500 000 зачеплено аж у липні (сьомий місяць після грудня).
    const slow = planItem('rent', { name: 'Оренда', amount: 100_000, schedule: monthly('2026-01-10'), startDate: '2026-12-01' })
    const list = advise({ opening: { balance: 1_250_000, date: '2026-06-01' }, reserve: 500_000, planItems: [slow] })
    expect(ADVICE_RULES.forecastMonths).toBe(6)
    expect(one(list, 'reserveThreat')).toBeUndefined()
    // На місяць ближче — уже порада.
    const sooner = advise({ opening: { balance: 1_150_000, date: '2026-06-01' }, reserve: 500_000, planItems: [slow] })
    expect(one(sooner, 'reserveThreat')).toMatchObject({ month: '2027-06', shortfall: 50_000 })
  })

  it('коли фонд уже зачеплено, «під загрозою» не повторюється', () => {
    const list = advise({ opening: { balance: 400_000, date: '2026-06-01' }, reserve: 500_000, planItems: [rent] })
    expect(kinds(list)).toEqual(['reserveBreached', 'balanceNegative'])
  })

  it('бракує відкладеного: залишок покриває фонд, але не збори', () => {
    const trip = goal('trip', { targetAmount: 600_000, targetDate: '2027-06-10' })
    const list = advise({
      opening: { balance: 600_000, date: '2026-06-01' },
      reserve: 500_000,
      goals: [trip],
      goalEntries: [goalEntry('trip', '2026-12-02', 150_000)],
    })
    expect(one(list, 'setAsideShort')).toMatchObject({ level: 'attention', shortfall: 50_000 })
    expect(one(list, 'reserveBreached')).toBeUndefined()
  })
})

describe('збори', () => {
  // Збір 600 000 до 10 червня 2027, створений у жовтні: у листопаді мінімум 600 000 ÷ 8 = 75 000.
  const trip = (over: Partial<Goal> = {}) =>
    goal('trip', { name: 'Море', targetAmount: 600_000, targetDate: '2027-06-10', createdAt: '2026-10-20T10:00:00.000Z', ...over })

  it('збір відстає: за минулий місяць відкладено менше за мінімум; показується новий мінімум', () => {
    const state = input({ goals: [trip()], goalEntries: [goalEntry('trip', '2026-11-12', 40_000)] })
    expect(goalLag(state.goals[0]!.goal, state.goalIndex, ctx.monthStarts, today)).toEqual({ collected: 40_000, minimum: 75_000 })
    const advice = one(buildAdvice(state), 'goalBehind')!
    // Лишилось 560 000 на сім місяців: новий мінімум 80 000.
    expect(advice).toMatchObject({ id: 'goalBehind:trip', level: 'attention', name: 'Море', collected: 40_000, minimumWas: 75_000, minimum: 80_000 })
  })

  it('мінімум минулого місяця відкладено — поради немає', () => {
    const list = advise({ goals: [trip()], goalEntries: [goalEntry('trip', '2026-11-12', 75_000)] })
    expect(one(list, 'goalBehind')).toBeUndefined()
  })

  it('цього місяця новий мінімум уже відкладено — про минулий не нагадуємо', () => {
    const list = advise({ goals: [trip()], goalEntries: [goalEntry('trip', '2026-12-02', 86_000)] })
    expect(one(list, 'goalBehind')).toBeUndefined()
  })

  it('збір, створений у минулому місяці, ще не відстає', () => {
    const list = advise({ goals: [trip({ createdAt: '2026-11-03T10:00:00.000Z' })] })
    expect(one(list, 'goalBehind')).toBeUndefined()
    expect(one(advise({ goals: [trip({ createdAt: '2026-10-31T10:00:00.000Z' })] }), 'goalBehind')).toBeDefined()
  })

  it('забране зі збору за місяць рахується як нуль зібраного', () => {
    const list = advise({
      goals: [trip()],
      goalEntries: [goalEntry('trip', '2026-10-25', 100_000), goalEntry('trip', '2026-11-12', -30_000)],
    })
    // На початок листопада лишалось 500 000 на вісім місяців: мінімум 62 500.
    expect(one(list, 'goalBehind')).toMatchObject({ collected: 0, minimumWas: 62_500 })
  })

  it('збір не встиг: дата минула, а зібрано не все', () => {
    const list = advise({
      goals: [trip({ targetDate: '2026-11-30' })],
      goalEntries: [goalEntry('trip', '2026-11-12', 450_000)],
    })
    expect(kinds(list)).toEqual(['goalLate'])
    expect(list[0]).toMatchObject({ id: 'goalLate:trip', level: 'critical', name: 'Море', toCollect: 150_000, progress: 0.75 })
  })

  it('закритий і зібраний збори порад не дають', () => {
    expect(advise({ goals: [trip({ closedDate: '2026-11-20' })] })).toEqual([])
    expect(advise({ goals: [trip()], goalEntries: [goalEntry('trip', '2026-10-25', 600_000)] })).toEqual([])
  })
})

describe('багато незареєстрованих', () => {
  it('незареєстровані витрати місяця перевищують 5% усіх його витрат', () => {
    // За записами в грудні витрачено 100 000 і лишилось 900 000, а насправді 890 000.
    const list = advise({
      transactions: [tx({ date: '2026-12-02', categoryId: groceries, amount: 100_000 })],
      checks: [check('2026-12-04', 890_000)],
    })
    const advice = one(list, 'unrecorded')!
    expect(advice).toMatchObject({ id: 'unrecorded', level: 'attention', amount: 10_000 })
    expect(advice.share).toBeCloseTo(10_000 / 110_000, 10)
  })

  it('5% і менше — не порада', () => {
    const list = advise({
      transactions: [tx({ date: '2026-12-02', categoryId: groceries, amount: 190_000 })],
      checks: [check('2026-12-04', 800_000)],
    })
    // 10 000 із 200 000 — рівно 5%.
    expect(one(list, 'unrecorded')).toBeUndefined()
  })

  it('незареєстровані надходження й минулі місяці не рахуються', () => {
    const list = advise({
      transactions: [tx({ date: '2026-12-02', categoryId: groceries, amount: 100_000 })],
      checks: [check('2026-11-20', 900_000), check('2026-12-04', 850_000)],
    })
    expect(one(list, 'unrecorded')).toBeUndefined()
  })
})

describe('платежі', () => {
  it('прострочені платежі: одна порада на всі, із кількістю й сумою', () => {
    const rent = planItem('rent', { name: 'Оренда', amount: 250_000, schedule: monthly('2026-01-02'), startDate: '2026-11-01' })
    const phone = planItem('phone', { name: 'Зв’язок', amount: 10_000, schedule: monthly('2026-01-03'), startDate: '2026-12-01' })
    const salary = planItem('salary', { name: 'Зарплата', kind: 'income', amount: 400_000, schedule: monthly('2026-01-04'), startDate: '2026-12-01' })
    const list = advise({ planItems: [rent, phone, salary], transactions: [payment(rent, '2026-11-02')] })
    // Оренда за 2 грудня й зв'язок за 3 грудня; надходження, що запізнилось, сюди не входить.
    expect(one(list, 'overdue')).toMatchObject({ id: 'overdue', level: 'critical', count: 2, amount: 260_000 })
  })

  it('кредит закінчується: до останнього платежу два місяці або менше', () => {
    const loan = (endDate: string) =>
      planItem('loan', { name: 'Кредит', amount: 85_000, schedule: monthly('2026-01-08'), startDate: '2026-12-01', endDate })
    const advice = one(advise({ planItems: [loan('2027-02-08')] }), 'creditEnding')!
    expect(advice).toMatchObject({
      id: 'creditEnding:loan',
      level: 'info',
      name: 'Кредит',
      endDate: '2027-02-08',
      payments: 3,
      remaining: 255_000,
      freed: 85_000,
    })
    expect(ADVICE_RULES.creditEndMonths).toBe(2)
    expect(one(advise({ planItems: [loan('2027-03-08')] }), 'creditEnding')).toBeUndefined()
  })

  it('платіж без останньої дати, періодичний і призупинений — не кредит', () => {
    const base = { amount: 85_000, startDate: '2026-12-01', endDate: '2027-01-08' }
    const yearly = planItem('a', { ...base, rhythm: 'periodic', schedule: { unit: 'year', every: 1, anchorDate: '2026-01-08', weekendShift: 'none' } })
    const paused = planItem('b', { ...base, schedule: monthly('2026-01-08'), active: false })
    const endless = planItem('c', { ...base, schedule: monthly('2026-01-08'), endDate: null })
    const income = planItem('d', { ...base, schedule: monthly('2026-01-08'), kind: 'income' })
    expect(one(advise({ planItems: [yearly, paused, endless, income] }), 'creditEnding')).toBeUndefined()
  })

  it('кредит, що вже сплачено наперед, не згадується', () => {
    const loan = planItem('loan', { name: 'Кредит', amount: 85_000, schedule: monthly('2026-01-08'), startDate: '2026-12-01', endDate: '2026-12-08' })
    expect(one(advise({ planItems: [loan] }), 'creditEnding')).toMatchObject({ payments: 1 })
    expect(one(advise({ planItems: [loan], transactions: [payment(loan, '2026-12-08', { date: '2026-12-04' })] }), 'creditEnding')).toBeUndefined()
  })

  it('підписки за рік: усі платежі типу «Підписки» на 12 місяців уперед', () => {
    const music = planItem('music', { name: 'Музика', amount: 2_000, categoryId: subscriptionsType, schedule: monthly('2026-01-12') })
    const cloud = planItem('cloud', {
      name: 'Хмара',
      amount: 12_000,
      categoryId: subscriptionsType,
      rhythm: 'periodic',
      schedule: { unit: 'year', every: 1, anchorDate: '2026-03-01', weekendShift: 'none' },
    })
    const rent = planItem('rent', { name: 'Оренда', amount: 250_000, schedule: monthly('2026-01-10'), startDate: '2026-12-06' })
    const paused = planItem('old', { name: 'Стара', amount: 9_000, categoryId: subscriptionsType, schedule: monthly('2026-01-12'), active: false })
    const list = advise({ planItems: [music, cloud, rent, paused] })
    // 12 × 2 000 + 12 000 = 36 000 на рік, 3 000 на місяць.
    expect(one(list, 'subscriptions')).toMatchObject({ id: 'subscriptions', level: 'info', count: 2, perYear: 36_000, perMonth: 3_000, share: null })
  })

  it('частка підписок рахується від середніх витрат останніх трьох повних місяців', () => {
    const music = planItem('music', { name: 'Музика', amount: 3_000, categoryId: subscriptionsType, schedule: monthly('2026-01-12'), startDate: '2026-12-06' })
    const list = advise({
      planItems: [music],
      transactions: monthlySpend(groceries, [900_000, 900_000, 900_000, 100_000, 100_000, 100_000]),
    })
    expect(one(list, 'subscriptions')!.share).toBeCloseTo(0.03, 10)
  })

  it('без підписок поради немає', () => {
    const rent = planItem('rent', { name: 'Оренда', amount: 250_000, schedule: monthly('2026-01-10'), startDate: '2026-12-06' })
    expect(one(advise({ planItems: [rent] }), 'subscriptions')).toBeUndefined()
  })
})

describe('давно без копії', () => {
  it('понад 14 днів від останнього експорту', () => {
    expect(ADVICE_RULES.backupDays).toBe(14)
    expect(advise({ backup: { days: 14, never: false } })).toEqual([])
    expect(advise({ backup: { days: 15, never: false } })).toEqual([{ id: 'backup', level: 'attention', kind: 'backup', days: 15, never: false }])
    expect(advise({ backup: { days: 40, never: true } })[0]).toMatchObject({ kind: 'backup', never: true })
    expect(advise({ backup: null })).toEqual([])
  })
})

describe('порядок і приховування', () => {
  const rent = planItem('rent', { name: 'Оренда', amount: 300_000, schedule: monthly('2026-01-02'), startDate: '2026-12-01' })
  const music = planItem('music', { name: 'Музика', amount: 2_000, categoryId: subscriptionsType, schedule: monthly('2026-01-12') })
  const scenario: Scenario = {
    opening: { balance: 450_000, date: '2026-06-01' },
    reserve: 500_000,
    planItems: [rent, music],
    backup: { days: 30, never: false },
    budgets: [budget(food, [{ fromMonth: FIRST_MONTH, amount: 100_000 }])],
    transactions: [tx({ date: '2026-12-03', categoryId: groceries, amount: 60_000 })],
  }

  it('спершу критичні, далі увага, далі довідкові; у межах рівня — сталий порядок', () => {
    const list = advise(scenario)
    expect(kinds(list)).toEqual(['reserveBreached', 'balanceNegative', 'overdue', 'limitAtRisk', 'backup', 'subscriptions'])
    expect(list.map((advice) => advice.level)).toEqual(['critical', 'critical', 'critical', 'attention', 'attention', 'info'])
    const order = list.map((advice) => ADVICE_LEVELS.indexOf(advice.level) * 100 + ADVICE_KINDS.indexOf(advice.kind))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(new Set(list.map((advice) => advice.id)).size).toBe(list.length)
  })

  it('Огляд показує до трьох порад і не повторює прострочені платежі', () => {
    const lists = splitAdvice(advise({ ...scenario, backup: null }), {}, '2026-12')
    expect(kinds(lists.visible)).toEqual(['reserveBreached', 'balanceNegative', 'overdue', 'limitAtRisk', 'subscriptions'])
    expect(lists.hidden).toEqual([])
    expect(kinds(lists.overview)).toEqual(['reserveBreached', 'balanceNegative', 'limitAtRisk'])
    expect(ADVICE_RULES.overviewLimit).toBe(3)
  })

  it('нагадування про копію з Огляду не витісняється: воно займає останнє з трьох місць', () => {
    const lists = splitAdvice(advise(scenario), {}, '2026-12')
    expect(lists.visible).toHaveLength(6)
    expect(kinds(lists.overview)).toEqual(['reserveBreached', 'balanceNegative', 'backup'])
    // Сховане нагадування не повертається й на Огляд.
    const quiet = splitAdvice(advise(scenario), hideAdvice({}, 'backup', '2026-12'), '2026-12')
    expect(kinds(quiet.overview)).toEqual(['reserveBreached', 'balanceNegative', 'limitAtRisk'])
  })

  it('сховану пораду не видно до кінця місяця, а її місце на Огляді займає наступна', () => {
    const hidden = hideAdvice({}, 'reserveBreached', '2026-12')
    const lists = splitAdvice(advise(scenario), hidden, '2026-12')
    expect(kinds(lists.hidden)).toEqual(['reserveBreached'])
    expect(kinds(lists.overview)).toEqual(['balanceNegative', 'limitAtRisk', 'backup'])
    // Наступного місяця порада повертається.
    const later = splitAdvice(advise(scenario), hidden, '2027-01')
    expect(later.hidden).toEqual([])
    expect(later.visible).toHaveLength(6)
  })

  it('сховане читається обережно: старі місяці й сміття відкидаються', () => {
    expect(normalizeHidden({ a: '2026-12', b: '2026-11', c: 5, d: 'x' }, '2026-12')).toEqual({ a: '2026-12' })
    expect(normalizeHidden(null, '2026-12')).toEqual({})
    expect(normalizeHidden(['2026-12'], '2026-12')).toEqual({})
    expect(hideAdvice({ old: '2026-11' }, 'backup', '2026-12')).toEqual({ backup: '2026-12' })
    expect(showAdvice({ backup: '2026-12', overdue: '2026-12' }, 'backup', '2026-12')).toEqual({ overdue: '2026-12' })
  })
})
