import { describe, expect, it } from 'vitest'
import { UNRECORDED_CATEGORY_ID } from './balance'
import { presetId, seedCategories } from './categories'
import { AVERAGE_MONTHS, FORECAST_MONTHS, forecast, variableAverages, type ForecastInput } from './forecast'
import { buildGoalIndex, goalStates } from './goals'
import type { Budget, BalanceCheck, Goal, GoalEntry, Occurrence, PlanItem, Transaction } from './model'
import { FIRST_MONTH } from './month'
import { buildPlanIndex } from './plan'
import { budget, check, exception, goal, goalEntry, household, monthly, payment, plainContext as ctx, planItem, tx } from './testkit'

// 5 грудня 2026 — субота.
const today = '2026-12-05'
const categories = seedCategories()
const food = presetId('expense.food')
const groceries = presetId('expense.food.groceries')
const leisure = presetId('expense.leisure')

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
  months?: number
}

function input(scenario: Scenario): ForecastInput {
  const transactions = scenario.transactions ?? []
  const day = scenario.today ?? today
  const opening = scenario.opening ?? { balance: 500_000, date: '2026-09-01' }
  return {
    household: household({ openingBalance: opening.balance, openingDate: opening.date }),
    monthStarts: ctx.monthStarts,
    reserveFund: scenario.reserve ? [{ fromMonth: FIRST_MONTH, amount: scenario.reserve }] : [],
    transactions,
    checks: scenario.checks ?? [],
    categories,
    budgets: scenario.budgets ?? [],
    index: buildPlanIndex(scenario.planItems ?? [], scenario.occurrences ?? [], transactions),
    ctx,
    goals: scenario.goals
      ? goalStates(buildGoalIndex(scenario.goals, scenario.goalEntries ?? [], transactions), ctx.monthStarts, day)
      : undefined,
    today: day,
    months: scenario.months,
  }
}

/** Три повні місяці, у кожному 120 тисяч на їжу; у грудні вже витрачено 30 тисяч. */
const history = () => [
  tx({ date: '2026-09-15', categoryId: groceries, amount: 120_000 }),
  tx({ date: '2026-10-15', categoryId: groceries, amount: 120_000 }),
  tx({ date: '2026-11-15', categoryId: groceries, amount: 120_000 }),
  tx({ date: '2026-12-03', categoryId: groceries, amount: 30_000 }),
]

const salary = planItem('salary', { name: 'Зарплата', kind: 'income', amount: 400_000, schedule: monthly('2026-01-10'), startDate: '2026-12-01', remindDays: 0 })
const rent = planItem('rent', { name: 'Оренда', amount: 250_000, schedule: monthly('2026-01-01'), startDate: '2026-12-02' })
const insurance = planItem('insurance', {
  name: 'Страховка',
  amount: 300_000,
  rhythm: 'periodic',
  schedule: { unit: 'year', every: 1, anchorDate: '2026-03-14', weekendShift: 'none' },
  startDate: '2026-03-15',
})

describe('середні змінні витрати', () => {
  it('середнє за місяці по типах верхнього рівня; місяць без витрат рахується як нуль', () => {
    const entries = [
      tx({ date: '2026-09-10', categoryId: groceries, amount: 90_000 }),
      tx({ date: '2026-10-10', categoryId: food, amount: 120_000 }),
      tx({ date: '2026-11-10', categoryId: groceries, amount: 150_000 }),
      tx({ date: '2026-09-20', categoryId: leisure, amount: 30_000 }),
      tx({ date: '2026-11-20', categoryId: leisure, amount: 30_000 }),
      tx({ date: '2026-11-21', categoryId: leisure, amount: 99_000, rhythm: 'oneoff' }),
      tx({ date: '2026-12-02', categoryId: groceries, amount: 77_000 }),
      tx({ date: '2026-08-31', categoryId: groceries, amount: 55_000 }),
    ]
    const averages = variableAverages(entries, categories, ['2026-09', '2026-10', '2026-11'], ctx.monthStarts)
    expect(averages).toEqual(new Map([[food, 120_000], [leisure, 20_000]]))
    expect(variableAverages(entries, categories, [], ctx.monthStarts).size).toBe(0)
  })
})

describe('прогноз', () => {
  it('поточний місяць: залишок на сьогодні, ще не отримане, ще не сплачене й решта змінних витрат', () => {
    const result = forecast(input({ transactions: history(), planItems: [salary, rent] }))
    expect(result.balance).toBe(110_000)
    expect(result.months).toHaveLength(FORECAST_MONTHS)
    expect(result.months[0]).toMatchObject({
      month: '2026-12',
      from: '2026-12-01',
      to: '2026-12-31',
      isCurrent: true,
      startBalance: 110_000,
      income: 400_000,
      planned: 0,
      variable: 90_000,
      endBalance: 420_000,
    })
  })

  it('майбутні місяці: планові надходження, усі планові платежі й середні змінні витрати', () => {
    const result = forecast(input({ transactions: history(), planItems: [salary, rent] }))
    expect(result.basis).toBe('average')
    expect(result.basisMonths).toEqual(['2026-09', '2026-10', '2026-11'])
    expect(result.basisMonths).toHaveLength(AVERAGE_MONTHS)
    expect(result.variableBase).toEqual([{ categoryId: food, amount: 120_000 }])
    expect(result.months[1]).toMatchObject({ month: '2027-01', isCurrent: false, startBalance: 420_000, income: 400_000, planned: 250_000, variable: 120_000, endBalance: 450_000 })
    expect(result.months[11]).toMatchObject({ month: '2027-11', endBalance: 750_000 })
  })

  it('називає місяць, де залишок стає меншим за резервний фонд', () => {
    const result = forecast(input({ transactions: history(), planItems: [salary, rent, insurance], reserve: 250_000 }))
    // Грудень 420, січень 450, лютий 480, а в березні страховка: 480 + 400 − 250 − 300 − 120 = 210 тисяч.
    expect(result.months.map((row) => row.endBalance).slice(0, 5)).toEqual([420_000, 450_000, 480_000, 210_000, 240_000])
    expect(result.firstShortfall).toMatchObject({ month: '2027-03', endBalance: 210_000, reserve: 250_000, shortfall: 40_000 })
    expect(result.months[4]).toMatchObject({ month: '2027-04', shortfall: 10_000 })
    expect(result.months[5]).toMatchObject({ month: '2027-05', shortfall: 0 })
    expect(result.firstNegative).toBeNull()
  })

  it('без резервного фонду нестачі немає, а від\'ємний залишок усе одно видно', () => {
    const big = { ...insurance, amounts: [{ fromMonth: FIRST_MONTH, amount: 900_000 }] }
    const result = forecast(input({ transactions: history(), planItems: [salary, rent, big] }))
    expect(result.firstShortfall).toBeNull()
    expect(result.firstNegative).toMatchObject({ month: '2027-03', endBalance: -390_000 })
  })

  it('зміна суми фонду з певного місяця враховується', () => {
    const base = input({ transactions: history(), planItems: [salary, rent] })
    const result = forecast({ ...base, reserveFund: [{ fromMonth: FIRST_MONTH, amount: 100_000 }, { fromMonth: '2027-02', amount: 600_000 }] })
    expect(result.months[1]).toMatchObject({ reserve: 100_000, shortfall: 0 })
    expect(result.firstShortfall).toMatchObject({ month: '2027-02', reserve: 600_000, shortfall: 120_000 })
  })

  it('прострочений платіж із минулого місяця лягає на поточний', () => {
    const late = { ...rent, startDate: '2026-11-01' }
    const result = forecast(input({ transactions: history(), planItems: [late] }))
    // Листопад прострочено, грудневий (1 грудня) теж уже минув: обидва ще треба сплатити.
    expect(result.months[0]).toMatchObject({ planned: 500_000 })
    expect(result.months[1]).toMatchObject({ planned: 250_000 })
  })

  it('сплачене й пропущене вдруге не рахується', () => {
    const transactions = [...history(), payment(salary, '2026-12-10', { date: '2026-12-04' })]
    const result = forecast(input({ transactions, planItems: [salary, rent], occurrences: [exception('rent', '2027-01-01', { skipped: true })] }))
    expect(result.balance).toBe(510_000)
    expect(result.months[0]).toMatchObject({ income: 0, endBalance: 420_000 })
    expect(result.months[1]).toMatchObject({ planned: 0, endBalance: 700_000 })
  })

  it('перенесений раз рахується в місяці нової дати, а сума одного разу — з винятку', () => {
    const result = forecast(
      input({
        transactions: history(),
        planItems: [salary, rent],
        occurrences: [exception('rent', '2027-01-01', { date: '2027-02-03' }), exception('salary', '2027-01-10', { amount: 450_000 })],
      }),
    )
    expect(result.months[1]).toMatchObject({ income: 450_000, planned: 0 })
    expect(result.months[2]).toMatchObject({ planned: 500_000 })
  })

  it('записи з майбутньою датою ще не в залишку, але вже в прогнозі', () => {
    const transactions = [
      ...history(),
      tx({ date: '2026-12-20', categoryId: presetId('expense.other'), rhythm: 'oneoff', amount: 50_000 }),
      tx({ date: '2026-12-24', kind: 'income', categoryId: presetId('income.other'), rhythm: 'oneoff', amount: 70_000 }),
      tx({ date: '2026-12-21', categoryId: groceries, amount: 20_000 }),
      tx({ date: '2027-01-15', categoryId: groceries, amount: 200_000 }),
    ]
    const result = forecast(input({ transactions }))
    expect(result.balance).toBe(110_000)
    // Змінні грудня: звичні 120 − (30 уже витрачено + 20 наперед) = 70, і ще ті самі 20 наперед.
    expect(result.months[0]).toMatchObject({ income: 70_000, planned: 50_000, variable: 90_000, endBalance: 40_000 })
    // У січні наперед внесено більше за звичне: рахується внесене.
    expect(result.months[1]).toMatchObject({ variable: 200_000, endBalance: -160_000 })
  })

  it('оплата планового платежу з майбутньою датою рахується один раз', () => {
    const transactions = [...history(), payment(rent, '2027-01-01', { date: '2026-12-30' })]
    const result = forecast(input({ transactions, planItems: [rent] }))
    expect(result.balance).toBe(110_000)
    expect(result.months[0]).toMatchObject({ planned: 250_000 })
    expect(result.months[1]).toMatchObject({ planned: 0 })
  })

  it('у поточному місяці витрачене понад звичне не дає від\'ємної решти', () => {
    const transactions = [...history(), tx({ date: '2026-12-04', categoryId: groceries, amount: 200_000 })]
    expect(forecast(input({ transactions })).months[0]).toMatchObject({ variable: 0 })
  })

  it('решта змінних витрат рахується по кожному типу окремо', () => {
    const transactions = [
      ...history(),
      tx({ date: '2026-09-20', categoryId: leisure, amount: 60_000 }),
      tx({ date: '2026-10-20', categoryId: leisure, amount: 60_000 }),
      tx({ date: '2026-11-20', categoryId: leisure, amount: 60_000 }),
      tx({ date: '2026-12-04', categoryId: groceries, amount: 150_000 }),
    ]
    const result = forecast(input({ transactions }))
    // Їжу вже перевищено (180 зі звичних 120), а на розваги ще лишаються всі 60.
    expect(result.months[0]).toMatchObject({ variable: 60_000 })
    expect(result.variableBase).toEqual([
      { categoryId: food, amount: 120_000 },
      { categoryId: leisure, amount: 60_000 },
    ])
    expect(result.variableTotal).toBe(180_000)
  })

  it('доки немає повних місяців, беруться ліміти', () => {
    const result = forecast(
      input({
        opening: { balance: 500_000, date: '2026-11-20' },
        transactions: [tx({ date: '2026-12-03', categoryId: groceries, amount: 30_000 })],
        budgets: [budget(food, [{ fromMonth: '2026-12', amount: 100_000 }]), budget(leisure, [{ fromMonth: '2027-02', amount: 40_000 }])],
      }),
    )
    expect(result.basis).toBe('limits')
    expect(result.basisMonths).toEqual([])
    expect(result.months[0]).toMatchObject({ variable: 70_000, endBalance: 400_000 })
    expect(result.months[1]).toMatchObject({ variable: 100_000 })
    expect(result.months[2]).toMatchObject({ variable: 140_000 })
    expect(result.variableBase).toEqual([{ categoryId: food, amount: 100_000 }])
  })

  it('без повних місяців і без лімітів змінні витрати дорівнюють нулю', () => {
    const result = forecast(input({ opening: { balance: 500_000, date: '2026-12-01' }, planItems: [salary] }))
    expect(result.basis).toBe('none')
    expect(result.variableBase).toEqual([])
    expect(result.variableTotal).toBe(0)
    expect(result.months[1]).toMatchObject({ variable: 0, income: 400_000 })
  })

  it('середнє береться не більше ніж за три останні повні місяці', () => {
    const transactions = [
      tx({ date: '2026-07-15', categoryId: groceries, amount: 900_000 }),
      tx({ date: '2026-08-15', categoryId: groceries, amount: 900_000 }),
      ...history(),
    ]
    const result = forecast(input({ transactions, opening: { balance: 5_000_000, date: '2026-07-01' } }))
    expect(result.basisMonths).toEqual(['2026-09', '2026-10', '2026-11'])
    expect(result.variableBase).toEqual([{ categoryId: food, amount: 120_000 }])
  })

  it('один повний місяць — середнє з одного', () => {
    const transactions = [tx({ date: '2026-11-15', categoryId: groceries, amount: 90_000 })]
    const result = forecast(input({ transactions, opening: { balance: 500_000, date: '2026-11-01' } }))
    expect(result.basisMonths).toEqual(['2026-11'])
    expect(result.variableBase).toEqual([{ categoryId: food, amount: 90_000 }])
  })

  it('незареєстровані витрати входять у звичні змінні як окремий тип', () => {
    const result = forecast(
      input({
        transactions: history(),
        // На кінець листопада за записами 140 тисяч, а насправді 110: 30 тисяч незареєстрованих витрат.
        checks: [check('2026-11-30', 110_000)],
      }),
    )
    expect(result.balance).toBe(80_000)
    expect(result.variableBase).toEqual([
      { categoryId: food, amount: 120_000 },
      { categoryId: UNRECORDED_CATEGORY_ID, amount: 10_000 },
    ])
    expect(result.months[0]).toMatchObject({ variable: 100_000 })
  })

  it('записи до початку обліку не враховуються', () => {
    const transactions = [...history(), tx({ date: '2026-08-15', categoryId: groceries, amount: 999_000 })]
    const result = forecast(input({ transactions }))
    expect(result.balance).toBe(110_000)
    expect(result.variableBase).toEqual([{ categoryId: food, amount: 120_000 }])
  })

  it('кількість місяців можна задати', () => {
    expect(forecast(input({ months: 3 })).months.map((row) => row.month)).toEqual(['2026-12', '2027-01', '2027-02'])
  })

  it('бюджетний місяць не з першого числа', () => {
    const tenth = [{ fromMonth: FIRST_MONTH, day: 10 }]
    const base = input({ transactions: history(), planItems: [salary], months: 2 })
    const result = forecast({ ...base, monthStarts: tenth, ctx: { ...ctx, monthStarts: tenth } })
    // 5 грудня — ще бюджетний листопад (10 листопада – 9 грудня); зарплата 10 грудня — уже бюджетний грудень.
    expect(result.months[0]).toMatchObject({ month: '2026-11', from: '2026-11-10', to: '2026-12-09', isCurrent: true, income: 0 })
    expect(result.months[1]).toMatchObject({ month: '2026-12', from: '2026-12-10', to: '2027-01-09', income: 400_000 })
    expect(result.basisMonths).toEqual(['2026-09', '2026-10'])
  })
})

describe('збори в прогнозі', () => {
  // 300 000 до 20 березня: чотири місяці по 75 000; у грудні 60 000 уже відкладено.
  const trip = goal('trip', { targetAmount: 300_000, targetDate: '2027-03-20' })
  const saved = [goalEntry('trip', '2026-12-02', 60_000)]

  it('внесок залишку не змінює, а майбутня витрата збору стоїть у місяці його дати', () => {
    const plain = forecast(input({ transactions: history(), planItems: [salary, rent] }))
    const result = forecast(input({ transactions: history(), planItems: [salary, rent], goals: [trip], goalEntries: saved }))
    expect(result.balance).toBe(plain.balance)
    expect(result.months.slice(0, 3).map((row) => row.endBalance)).toEqual([420_000, 450_000, 480_000])
    expect(result.months.slice(0, 3).every((row) => row.goalPurchases === 0)).toBe(true)
    // Березень: 480 + 400 − оренда 250 − покупка 300 − змінні 120 = 210 тисяч.
    expect(result.months[3]).toMatchObject({ month: '2027-03', planned: 550_000, goalPurchases: 300_000, endBalance: 210_000 })
    expect(result.months[4]).toMatchObject({ month: '2027-04', planned: 250_000, goalPurchases: 0, endBalance: 240_000 })
    expect(plain.months[3]).toMatchObject({ planned: 250_000, goalPurchases: 0, goalsSaved: 0, endBalance: 510_000 })
  })

  it('відкладене у зборах росте мінімумами й зникає після покупки; вільний залишок його не має', () => {
    const result = forecast(input({ transactions: history(), planItems: [salary, rent], goals: [trip], goalEntries: saved }))
    expect(result.months.slice(0, 5).map((row) => row.goalsSaved)).toEqual([75_000, 150_000, 225_000, 0, 0])
    expect(result.months.slice(0, 5).map((row) => row.free)).toEqual([345_000, 300_000, 255_000, 210_000, 240_000])
    // Без зборів вільний залишок дорівнює залишку на кінець місяця.
    const plain = forecast(input({ transactions: history(), planItems: [salary, rent] }))
    for (const row of plain.months) expect(row.free).toBe(row.endBalance)
  })

  it('вільний залишок: без резервного фонду, відкладеного на платежі й відкладеного у зборах', () => {
    const insured = { ...insurance, setAside: true }
    const result = forecast(
      input({
        transactions: history(),
        planItems: [salary, rent, insured],
        goals: [trip],
        goalEntries: saved,
        reserve: 100_000,
        opening: { balance: 900_000, date: '2026-09-01' },
      }),
    )
    const rows = result.months.slice(0, 5)
    expect(rows.map((row) => row.endBalance)).toEqual([820_000, 850_000, 880_000, 310_000, 340_000])
    // Страховка 300 000 у березні: дев'ять, десять, одинадцять дванадцятих, а після сплати відлік з початку.
    expect(rows.map((row) => row.setAside)).toEqual([225_000, 250_000, 275_000, 0, 25_000])
    expect(rows.map((row) => row.goalsSaved)).toEqual([75_000, 150_000, 225_000, 0, 0])
    expect(rows.map((row) => row.free)).toEqual([420_000, 350_000, 280_000, 210_000, 215_000])
    // Страховка й покупка в березні забрали з залишку 600 тисяч, а з вільного — лише останні частки.
    expect(result.firstShortfall).toBeNull()
  })

  it('вільний залишок від\'ємний, хоча резервний фонд іще цілий: на відкладене у зборі грошей не вистачає', () => {
    const result = forecast(input({ transactions: history(), planItems: [salary, rent], goals: [trip], goalEntries: saved, reserve: 400_000 }))
    // Грудень: залишок 420 тисяч, фонд 400, у зборі 75.
    expect(result.months[0]).toMatchObject({ endBalance: 420_000, shortfall: 0, goalsSaved: 75_000, free: -55_000 })
    // Попередження про фонд дивиться лише на залишок: він опуститься нижче фонду в місяці покупки.
    expect(result.firstShortfall).toMatchObject({ month: '2027-03', endBalance: 210_000, shortfall: 190_000 })
  })

  it('дата збору минула: витрата чекає в поточному місяці', () => {
    const late = goal('late', { targetAmount: 100_000, targetDate: '2026-11-20' })
    const result = forecast(input({ transactions: history(), planItems: [salary, rent], goals: [late] }))
    expect(result.months[0]).toMatchObject({ planned: 100_000, goalPurchases: 100_000, endBalance: 320_000, goalsSaved: 0, free: 320_000 })
    expect(result.months[1]).toMatchObject({ planned: 250_000, goalPurchases: 0 })
  })

  it('уже витрачене зі збору вдруге не рахується, навіть із майбутньою датою', () => {
    const tickets = tx({ date: '2026-12-20', amount: 120_000, categoryId: leisure, rhythm: 'oneoff', goalId: 'trip' })
    const result = forecast(input({ transactions: [...history(), tickets], planItems: [salary, rent], goals: [trip], goalEntries: saved }))
    // Квитки ще не в залишку, але вже в прогнозі грудня; у березні лишилось витратити 180 тисяч.
    expect(result.balance).toBe(110_000)
    expect(result.months[0]).toMatchObject({ planned: 120_000, goalPurchases: 0, endBalance: 300_000 })
    expect(result.months[3]).toMatchObject({ planned: 430_000, goalPurchases: 180_000, endBalance: 210_000 })
  })

  it('закритий збір у прогнозі не стоїть', () => {
    const closed = goal('trip', { targetAmount: 300_000, targetDate: '2027-03-20', closedDate: '2026-12-04' })
    const result = forecast(input({ transactions: history(), planItems: [salary, rent], goals: [closed], goalEntries: saved }))
    expect(result.months[3]).toMatchObject({ planned: 250_000, goalPurchases: 0, goalsSaved: 0, endBalance: 510_000 })
    expect(result.months[0]).toMatchObject({ goalsSaved: 0, free: 420_000 })
  })
})
