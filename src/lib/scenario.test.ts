import { describe, expect, it } from 'vitest'
import { presetId, seedCategories } from './categories'
import { forecast, type ForecastInput } from './forecast'
import type { PlanItem, ScenarioItem, Transaction } from './model'
import { FIRST_MONTH } from './month'
import { buildPlanIndex } from './plan'
import {
  addedFields,
  changesPlan,
  compareScenarios,
  compared,
  effectiveMonth,
  netFlow,
  overlayIndex,
  runScenario,
  scenarioPlan,
  scenarioWarnings,
  type ScenarioEnv,
  type ScenarioPlan,
} from './scenario'
import { household, monthly, payment, plainContext as ctx, planItem, tx } from './testkit'

// 5 грудня 2026 — субота.
const today = '2026-12-05'
const env: ScenarioEnv = { today, monthStarts: ctx.monthStarts, baseCurrency: 'HUF' }
const categories = seedCategories()
const groceries = presetId('expense.food.groceries')
const loans = presetId('expense.loans')

const salary = planItem('salary', { name: 'Зарплата', kind: 'income', amount: 400_000, schedule: monthly('2026-01-10'), startDate: '2026-12-01', remindDays: 0 })
const rent = planItem('rent', { name: 'Оренда', amount: 250_000, schedule: monthly('2026-01-01'), startDate: '2026-12-02' })
const tv = planItem('tv', { name: 'Підписка', amount: 5_000, schedule: monthly('2026-01-20') })

const add = (id: string, over: Partial<Extract<ScenarioItem, { type: 'add' }>> = {}): ScenarioItem => ({
  type: 'add',
  id,
  name: id,
  kind: 'expense',
  categoryId: loans,
  memberId: null,
  amount: 50_000,
  schedule: monthly('2027-01-10'),
  endDate: null,
  ...over,
})
const stop = (id: string, planItemId: string, fromMonth: string): ScenarioItem => ({ type: 'stop', id, planItemId, fromMonth })
const change = (id: string, planItemId: string, fromMonth: string, amount: number): ScenarioItem => ({ type: 'amount', id, planItemId, fromMonth, amount })

const byId = (...items: PlanItem[]) => new Map(items.map((item) => [item.id, item]))

/** Три повні місяці по 120 тисяч на їжу; у грудні вже витрачено 30 тисяч. */
const history = (): Transaction[] => [
  tx({ date: '2026-09-15', categoryId: groceries, amount: 120_000 }),
  tx({ date: '2026-10-15', categoryId: groceries, amount: 120_000 }),
  tx({ date: '2026-11-15', categoryId: groceries, amount: 120_000 }),
  tx({ date: '2026-12-03', categoryId: groceries, amount: 30_000 }),
]

function input(planItems: PlanItem[], over: { transactions?: Transaction[]; reserve?: number } = {}): ForecastInput {
  const transactions = over.transactions ?? history()
  return {
    household: household({ openingBalance: 500_000, openingDate: '2026-09-01' }),
    monthStarts: ctx.monthStarts,
    reserveFund: over.reserve ? [{ fromMonth: FIRST_MONTH, amount: over.reserve }] : [],
    transactions,
    checks: [],
    categories,
    budgets: [],
    index: buildPlanIndex(planItems, [], transactions),
    ctx,
    today,
  }
}

/** Те, що робить «Перенести в план»: нові платежі створено, наявні змінено. */
function transfer(planItems: readonly PlanItem[], plan: ScenarioPlan): PlanItem[] {
  const patched = planItems.map((item) => ({ ...item, ...plan.updated.find((entry) => entry.id === item.id)?.patch }))
  return [...patched, ...plan.created.map(({ id, fields }) => planItem(id, fields))]
}

describe('місяць, з якого діє зміна', () => {
  it('не раніше за поточний бюджетний місяць', () => {
    expect(effectiveMonth('2027-03', env)).toBe('2027-03')
    expect(effectiveMonth('2026-12', env)).toBe('2026-12')
    expect(effectiveMonth('2026-08', env)).toBe('2026-12')
    // Бюджетний місяць із 10-го: 5 грудня ще триває «листопад».
    expect(effectiveMonth('2026-08', { today, monthStarts: [{ fromMonth: FIRST_MONTH, day: 10 }] })).toBe('2026-11')
  })
})

describe('пункт «додати»', () => {
  it('разова витрата на майбутню дату — запланований разовий платіж', () => {
    const fields = addedFields(add('trip', { name: 'Відпустка', amount: 300_000, schedule: { unit: 'once', every: 5, anchorDate: '2027-02-20', weekendShift: 'none' } }) as never, env)
    expect(fields).toEqual({
      name: 'Відпустка',
      kind: 'expense',
      categoryId: loans,
      rhythm: 'oneoff',
      memberId: null,
      currency: 'HUF',
      amounts: [{ fromMonth: FIRST_MONTH, amount: 300_000 }],
      schedule: { unit: 'once', every: 1, anchorDate: '2027-02-20', weekendShift: 'none' },
      startDate: null,
      endDate: null,
      setAside: false,
      remindDays: 3,
      active: true,
      loan: null,
    })
  })

  it('разовий пункт на сьогодні ще діє, з минулою датою — уже ні', () => {
    const once = (anchorDate: string) => add('x', { schedule: { unit: 'once', every: 1, anchorDate, weekendShift: 'none' } }) as never
    expect(addedFields(once(today), env)).not.toBeNull()
    expect(addedFields(once('2026-12-04'), env)).toBeNull()
  })

  it('повторюваний платіж: кредит із останньою датою', () => {
    const fields = addedFields(add('loan', { endDate: '2028-12-10' }) as never, env)!
    expect(fields.rhythm).toBe('fixed')
    expect(fields.startDate).toBeNull()
    expect(fields.endDate).toBe('2028-12-10')
    expect(fields.setAside).toBe(false)
  })

  it('розклад, що почався раніше, діє від сьогодні; без жодної дати попереду пункт не рахується', () => {
    const started = add('loan', { schedule: monthly('2026-10-10'), endDate: '2027-03-10' }) as never
    expect(addedFields(started, env)!.startDate).toBe(today)
    const ended = add('loan', { schedule: monthly('2026-01-10'), endDate: '2026-11-10' }) as never
    expect(addedFields(ended, env)).toBeNull()
    // Остання дата раніша за найближчу дату розкладу: платежів не лишилося.
    expect(addedFields(add('loan', { schedule: monthly('2026-01-10'), endDate: '2026-12-09' }) as never, env)).toBeNull()
  })

  it('періодична витрата відкладається частками й нагадує за тиждень; надходження не нагадує', () => {
    const yearly = addedFields(add('insurance', { schedule: { unit: 'year', every: 1, anchorDate: '2027-03-14', weekendShift: 'none' } }) as never, env)!
    expect(yearly).toMatchObject({ rhythm: 'periodic', setAside: true, remindDays: 7 })
    const bonus = addedFields(add('bonus', { kind: 'income', schedule: { unit: 'year', every: 1, anchorDate: '2027-03-14', weekendShift: 'none' } }) as never, env)!
    expect(bonus).toMatchObject({ rhythm: 'periodic', setAside: false, remindDays: 0 })
  })
})

describe('що сценарій означає для плану', () => {
  it('новий платіж має `id` пункту сценарію', () => {
    const plan = scenarioPlan([add('loan')], byId(rent), env)
    expect(plan.created.map((entry) => entry.id)).toEqual(['loan'])
    expect(plan.updated).toEqual([])
    expect(plan.skipped).toEqual([])
    expect(changesPlan(plan)).toBe(true)
  })

  it('вимкнення з місяця ставить останню дату перед його початком', () => {
    const plan = scenarioPlan([stop('s', 'tv', '2027-03')], byId(tv), env)
    expect(plan.updated).toEqual([{ id: 'tv', patch: { endDate: '2027-02-28' } }])
  })

  it('місяць у минулому означає «з поточного місяця»', () => {
    const plan = scenarioPlan([stop('s', 'tv', '2026-06'), change('a', 'rent', '2026-06', 270_000)], byId(tv, rent), env)
    expect(plan.updated).toEqual([
      { id: 'tv', patch: { endDate: '2026-11-30' } },
      { id: 'rent', patch: { amounts: [{ fromMonth: FIRST_MONTH, amount: 250_000 }, { fromMonth: '2026-12', amount: 270_000 }] } },
    ])
  })

  it('раз, перенесений із вихідного в місяць вимкнення, теж зникає', () => {
    // 31 січня 2027 — неділя: з перенесенням на понеділок платіж очікується 1 лютого.
    const item = planItem('p', { schedule: monthly('2026-01-31', { weekendShift: 'after' }) })
    expect(scenarioPlan([stop('s', 'p', '2027-02')], byId(item), env).updated).toEqual([{ id: 'p', patch: { endDate: '2027-01-30' } }])
    // Без перенесення той самий раз лишається в січні.
    const plain = planItem('p', { schedule: monthly('2026-01-31') })
    expect(scenarioPlan([stop('s', 'p', '2027-02')], byId(plain), env).updated).toEqual([{ id: 'p', patch: { endDate: '2027-01-31' } }])
  })

  it('раз, перенесений із вихідного в попередній місяць, лишається', () => {
    // 1 травня 2027 — субота: з перенесенням на п'ятницю платіж очікується 30 квітня.
    const item = planItem('p', { schedule: monthly('2026-01-01', { weekendShift: 'before' }) })
    expect(scenarioPlan([stop('s', 'p', '2027-05')], byId(item), env).updated).toEqual([{ id: 'p', patch: { endDate: '2027-05-01' } }])
  })

  it('разовий платіж вимикається призупиненням, якщо його дата в цьому місяці чи пізніше', () => {
    const once = planItem('p', { rhythm: 'oneoff', schedule: { unit: 'once', every: 1, anchorDate: '2027-02-20', weekendShift: 'none' } })
    expect(scenarioPlan([stop('s', 'p', '2027-02')], byId(once), env).updated).toEqual([{ id: 'p', patch: { active: false } }])
    expect(scenarioPlan([stop('s', 'p', '2027-03')], byId(once), env)).toMatchObject({ updated: [], skipped: [{ itemId: 's', reason: 'idle' }] })
  })

  it('пункт, що нічого не змінює, пропускається з причиною', () => {
    const paused = planItem('paused', { active: false })
    const ending = planItem('ending', { endDate: '2027-01-10' })
    const plan = scenarioPlan(
      [stop('s1', 'paused', '2027-03'), stop('s2', 'ending', '2027-03'), stop('s3', 'gone', '2027-03'), change('a1', 'rent', '2027-03', 250_000)],
      byId(paused, ending, rent),
      env,
    )
    expect(plan.updated).toEqual([])
    expect(plan.created).toEqual([])
    expect(plan.skipped).toEqual([
      { itemId: 's1', reason: 'idle' },
      { itemId: 's2', reason: 'idle' },
      { itemId: 's3', reason: 'missing' },
      { itemId: 'a1', reason: 'idle' },
    ])
    expect(changesPlan(plan)).toBe(false)
  })

  it('видалений платіж — те саме, що відсутній', () => {
    const plan = scenarioPlan([stop('s', 'rent', '2027-03')], byId({ ...rent, deleted: true }), env)
    expect(plan.skipped).toEqual([{ itemId: 's', reason: 'missing' }])
  })

  it('нова сума діє з вибраного місяця, раніші суми лишаються', () => {
    const item = planItem('p', { amounts: [{ fromMonth: FIRST_MONTH, amount: 100 }, { fromMonth: '2026-06', amount: 200 }, { fromMonth: '2027-06', amount: 300 }] })
    const plan = scenarioPlan([change('a', 'p', '2027-02', 250)], byId(item), env)
    expect(plan.updated).toEqual([
      { id: 'p', patch: { amounts: [{ fromMonth: FIRST_MONTH, amount: 100 }, { fromMonth: '2026-06', amount: 200 }, { fromMonth: '2027-02', amount: 250 }] } },
    ])
  })

  it('зміна суми й вимкнення того самого платежу складаються в одну правку', () => {
    const plan = scenarioPlan([change('a', 'rent', '2027-02', 270_000), stop('s', 'rent', '2027-06')], byId(rent), env)
    expect(plan.updated).toEqual([
      {
        id: 'rent',
        patch: { amounts: [{ fromMonth: FIRST_MONTH, amount: 250_000 }, { fromMonth: '2027-02', amount: 270_000 }], endDate: '2027-05-31' },
      },
    ])
  })

  it('разовий пункт із минулою датою пропускається', () => {
    const past = add('old', { schedule: { unit: 'once', every: 1, anchorDate: '2026-11-20', weekendShift: 'none' } })
    expect(scenarioPlan([past], byId(), env)).toEqual({ created: [], updated: [], skipped: [{ itemId: 'old', reason: 'past' }] })
  })
})

describe('план зі сценарієм поверх', () => {
  it('справжній довідник не змінюється', () => {
    const index = buildPlanIndex([rent, tv], [], [])
    const before = JSON.stringify([...index.itemById])
    const overlay = overlayIndex(index, scenarioPlan([add('loan'), stop('s', 'tv', '2027-03')], index.itemById, env))
    expect(JSON.stringify([...index.itemById])).toBe(before)
    expect(index.items).toHaveLength(2)
    expect(overlay.items.map((item) => item.id)).toEqual(['rent', 'tv', 'loan'])
    expect(overlay.itemById.get('tv')!.endDate).toBe('2027-02-28')
    expect(overlay.itemById.get('loan')).toMatchObject({ id: 'loan', deleted: false, name: 'loan', currency: 'HUF' })
    expect(overlay.exceptions).toBe(index.exceptions)
    expect(overlay.paid).toBe(index.paid)
  })
})

describe('результат сценарію', () => {
  it('без пунктів прогноз той самий', () => {
    const result = runScenario(input([salary, rent]), { horizonMonths: 6, items: [] })
    expect(result.months).toHaveLength(6)
    expect(result.scenario).toEqual(result.base)
    expect(result.months.every((row) => row.net.diff === 0 && row.endBalance.diff === 0)).toBe(true)
    expect(result.total.endBalance.share).toBe(0)
  })

  it('новий кредит: по місяцях видно чистий потік і залишок без сценарію, з ним і різницю', () => {
    const result = runScenario(input([salary, rent]), { horizonMonths: 3, items: [add('loan', { endDate: '2028-12-10' })] })
    expect(result.months.map((row) => row.month)).toEqual(['2026-12', '2027-01', '2027-02'])
    // Грудень: зарплата 10-го ще очікується, оренда в плані лише з січня, на їжу лишилось 90 тисяч.
    const balance = 500_000 - 390_000
    const december = 400_000 - 90_000
    const usual = 400_000 - 250_000 - 120_000
    expect(result.base.balance).toBe(balance)
    expect(result.months[0]).toMatchObject({
      isCurrent: true,
      net: { base: december, scenario: december, diff: 0, share: 0 },
      endBalance: { base: balance + december, scenario: balance + december, diff: 0 },
    })
    expect(result.months[1]!.net).toEqual({ base: usual, scenario: usual - 50_000, diff: -50_000, share: -50_000 / usual })
    expect(result.months[1]!.endBalance.diff).toBe(-50_000)
    expect(result.months[2]!.endBalance).toEqual({
      base: balance + december + 2 * usual,
      scenario: balance + december + 2 * usual - 100_000,
      diff: -100_000,
      share: -100_000 / (balance + december + 2 * usual),
    })
    expect(result.total.net).toMatchObject({ base: december + 2 * usual, diff: -100_000 })
    expect(result.total.endBalance).toEqual(result.months[2]!.endBalance)
  })

  it('чистий потік місяця — це зміна залишку за місяць', () => {
    const result = runScenario(input([salary, rent, tv]), { horizonMonths: 12, items: [add('loan'), stop('s', 'tv', '2027-04')] })
    for (const forecastResult of [result.base, result.scenario]) {
      for (const row of forecastResult.months) expect(netFlow(row)).toBe(row.endBalance - row.startBalance)
    }
  })

  it('горизонт — 3, 6 або 12 місяців', () => {
    for (const horizonMonths of [3, 6, 12] as const) {
      const result = runScenario(input([salary, rent]), { horizonMonths, items: [add('loan')] })
      expect(result.months).toHaveLength(horizonMonths)
      expect(result.base.months).toHaveLength(horizonMonths)
      expect(result.scenario.months).toHaveLength(horizonMonths)
    }
  })

  it('перший місяць, де залишок зі сценарієм менший за резервний фонд або від\'ємний', () => {
    // Без сценарію залишок на кінець місяців: 420, 450, 480… тисяч.
    const big = add('car', { name: 'Авто', amount: 400_000, schedule: { unit: 'once', every: 1, anchorDate: '2027-02-15', weekendShift: 'none' } })
    const result = runScenario(input([salary, rent], { reserve: 100_000 }), { horizonMonths: 6, items: [big] })
    expect(result.base.firstShortfall).toBeNull()
    expect(result.scenario.firstShortfall).toMatchObject({ month: '2027-02', endBalance: 80_000, shortfall: 20_000 })
    expect(result.scenario.firstNegative).toBeNull()
    expect(result.months[2]!.reserve).toBe(100_000)

    const bigger = { ...big, amount: 600_000 }
    const negative = runScenario(input([salary, rent], { reserve: 100_000 }), { horizonMonths: 6, items: [bigger] })
    expect(negative.scenario.firstShortfall).toMatchObject({ month: '2027-02', shortfall: 220_000 })
    expect(negative.scenario.firstNegative).toMatchObject({ month: '2027-02', endBalance: -120_000 })
    expect(negative.base.firstNegative).toBeNull()
  })

  it('від\'ємна база: знак відсотка збігається зі знаком різниці', () => {
    expect(compared(-50_000, -80_000)).toEqual({ base: -50_000, scenario: -80_000, diff: -30_000, share: -0.6 })
    expect(compared(-50_000, 10_000).share).toBeCloseTo(1.2)
    expect(compared(0, 10_000)).toEqual({ base: 0, scenario: 10_000, diff: 10_000, share: null })
  })

  it('вимкнений платіж і нова сума змінюють лише свої місяці', () => {
    const result = runScenario(input([salary, rent, tv]), {
      horizonMonths: 6,
      items: [stop('s', 'tv', '2027-03'), change('a', 'salary', '2027-02', 450_000)],
    })
    // Грудень і січень без змін; з лютого зарплата більша на 50 тисяч, з березня немає підписки на 5 тисяч.
    expect(result.months.map((row) => row.net.diff)).toEqual([0, 0, 50_000, 55_000, 55_000, 55_000])
    expect(result.months.map((row) => row.endBalance.diff)).toEqual([0, 0, 50_000, 105_000, 160_000, 215_000])
  })

  it('пункти, що не рахуються, є у звіті', () => {
    const result = runScenario(input([salary]), { horizonMonths: 3, items: [stop('s', 'gone', '2027-01')] })
    expect(result.plan.skipped).toEqual([{ itemId: 's', reason: 'missing' }])
    expect(result.scenario).toEqual(result.base)
  })
})

describe('попередження сценарію', () => {
  const once = (anchorDate: string) => ({ unit: 'once', every: 1, anchorDate, weekendShift: 'none' }) as const
  const car = planItem('car', { name: 'Авто', amount: 600_000, schedule: once('2027-02-15') })
  const warnings = (planItems: PlanItem[], reserve: number, items: ScenarioItem[]) => {
    const result = runScenario(input(planItems, { reserve }), { horizonMonths: 6, items })
    return scenarioWarnings(result.base, result.scenario)
  }

  it('без попереджень із обох боків список порожній', () => {
    // Залишок на кінець місяців: 420, 450, 480… тисяч без сценарію і на 50 тисяч менше щомісяця з ним.
    expect(warnings([salary, rent], 100_000, [add('loan')])).toEqual([])
    expect(warnings([salary, rent], 0, [])).toEqual([])
  })

  it('фонд зачеплено лише зі сценарієм', () => {
    expect(warnings([salary, rent], 100_000, [add('car', { amount: 400_000, schedule: once('2027-02-15') })])).toEqual([
      { kind: 'short', state: 'new', month: '2027-02', amount: 20_000 },
    ])
  })

  it('гроші закінчуються того ж місяця, що й фонд: показується лише від\'ємний залишок', () => {
    expect(warnings([salary, rent], 100_000, [add('car', { amount: 600_000, schedule: once('2027-02-15') })])).toEqual([
      { kind: 'negative', state: 'new', month: '2027-02', amount: -120_000 },
    ])
  })

  it('фонд зачеплено раніше, ніж закінчуються гроші: показуються обидва', () => {
    // Кредит по 100 тисяч із січня: 420, 350, 280, 210, 140, 70; а в травні ще й разова витрата на 200 тисяч.
    const items = [add('loan', { amount: 100_000 }), add('roof', { amount: 200_000, schedule: once('2027-05-20') })]
    expect(warnings([salary, rent], 300_000, items)).toEqual([
      { kind: 'short', state: 'new', month: '2027-02', amount: 20_000 },
      { kind: 'negative', state: 'new', month: '2027-05', amount: -130_000 },
    ])
  })

  it('попередження є і без сценарію: видно обидва місяці й суми', () => {
    // Фонд 450 тисяч зачеплено вже у грудні (420); із кредитом — теж у грудні, бо кредит починається з січня.
    expect(warnings([salary, rent], 450_000, [add('loan')])).toEqual([
      { kind: 'short', state: 'both', month: '2026-12', amount: 30_000, baseMonth: '2026-12', baseAmount: 30_000 },
    ])
    // Авто за 600 тисяч уже в плані: у лютому −120. Зі сценарієм воно коштує 700 тисяч: −220.
    expect(warnings([salary, rent, car], 100_000, [change('a', 'car', '2026-12', 700_000)])).toEqual([
      { kind: 'negative', state: 'both', month: '2027-02', amount: -220_000, baseMonth: '2027-02', baseAmount: -120_000 },
    ])
  })

  it('сценарій прибирає попередження: добра новина з тим, що було б без нього', () => {
    const bonus = add('bonus', { kind: 'income', amount: 100_000, schedule: once('2026-12-20') })
    expect(warnings([salary, rent], 450_000, [bonus])).toEqual([{ kind: 'short', state: 'gone', baseMonth: '2026-12', baseAmount: 30_000 }])
    expect(warnings([salary, rent, car], 100_000, [stop('s', 'car', '2026-12')])).toEqual([
      { kind: 'negative', state: 'gone', baseMonth: '2027-02', baseAmount: -120_000 },
    ])
  })

  it('сценарій рятує від мінуса, але фонд усе одно зачеплено: порівняння з фондом без сценарію', () => {
    // Авто за 400 тисяч замість 600: у лютому 80 тисяч, на 20 менше за фонд; без сценарію бракувало б 220.
    expect(warnings([salary, rent, car], 100_000, [change('a', 'car', '2026-12', 400_000)])).toEqual([
      { kind: 'short', state: 'both', month: '2027-02', amount: 20_000, baseMonth: '2027-02', baseAmount: 220_000 },
      { kind: 'negative', state: 'gone', baseMonth: '2027-02', baseAmount: -120_000 },
    ])
  })
})

describe('умови приймання етапу', () => {
  const items = [
    add('loan', { endDate: '2028-12-10' }),
    add('trip', { name: 'Відпустка', amount: 300_000, schedule: { unit: 'once', every: 1, anchorDate: '2027-07-03', weekendShift: 'before' } }),
    add('insurance', { amount: 120_000, schedule: { unit: 'year', every: 1, anchorDate: '2027-03-14', weekendShift: 'none' } }),
    add('bonus', { kind: 'income', categoryId: presetId('income.other'), amount: 200_000, schedule: { unit: 'once', every: 1, anchorDate: '2027-06-01', weekendShift: 'none' } }),
    stop('s', 'tv', '2027-03'),
    change('a', 'rent', '2027-02', 270_000),
  ]
  const planItems = [salary, rent, tv]

  it('сценарій не змінює справжніх записів і плану', () => {
    const data = input(planItems, { reserve: 100_000 })
    const before = JSON.stringify({ ...data, index: [...data.index.itemById] })
    const realForecast = forecast(data)
    runScenario(data, { horizonMonths: 12, items })
    compareScenarios(data, [{ id: 'one', name: 'Один', items }], 12)
    expect(JSON.stringify({ ...data, index: [...data.index.itemById] })).toBe(before)
    expect(forecast(data)).toEqual(realForecast)
  })

  it('після перенесення в план прогноз дорівнює прогнозу сценарію', () => {
    for (const horizonMonths of [3, 6, 12] as const) {
      const data = input(planItems, { reserve: 100_000 })
      const result = runScenario(data, { horizonMonths, items })
      expect(result.plan.skipped).toEqual([])
      const after = input(transfer(planItems, result.plan), { reserve: 100_000 })
      expect(forecast({ ...after, months: horizonMonths })).toEqual(result.scenario)
    }
  })

  it('те саме з оплатами, простроченим платежем і бюджетним місяцем із 10-го', () => {
    const monthStarts = [{ fromMonth: FIRST_MONTH, day: 10 }]
    const context = { ...ctx, monthStarts }
    const transactions = [...history(), payment(salary, '2026-11-10', { amount: 400_000 }), payment(tv, '2026-11-20', { amount: 5_000 })]
    const make = (list: PlanItem[]): ForecastInput => ({
      ...input(list, { transactions, reserve: 50_000 }),
      monthStarts,
      ctx: context,
      index: buildPlanIndex(list, [], transactions),
    })
    const data = make(planItems)
    const result = runScenario(data, { horizonMonths: 12, items })
    const after = make(transfer(planItems, result.plan))
    expect(forecast({ ...after, months: 12 })).toEqual(result.scenario)
  })

  it('перенесений сценарій поверх нового плану вже нічого не змінює', () => {
    const data = input(planItems)
    const first = runScenario(data, { horizonMonths: 12, items })
    const after = input(transfer(planItems, first.plan))
    const second = runScenario(after, { horizonMonths: 12, items })
    expect(second.scenario).toEqual(second.base)
    expect(second.plan.updated).toEqual([])
    expect(second.plan.skipped.map((entry) => entry.reason)).toEqual(['idle', 'idle'])
    // Нові платежі ті самі: створювати їх удруге нема потреби.
    expect(second.plan.created).toEqual(first.plan.created)
  })
})

describe('порівняння сценаріїв', () => {
  it('кожен сценарій — лінія залишку поруч із прогнозом без сценарію', () => {
    const data = input([salary, rent], { reserve: 350_000 })
    const result = compareScenarios(
      data,
      [
        { id: 'loan', name: 'Кредит', items: [add('loan')] },
        { id: 'car', name: 'Авто', items: [add('car', { amount: 600_000, schedule: { unit: 'once', every: 1, anchorDate: '2027-02-15', weekendShift: 'none' } })] },
        { id: 'empty', name: 'Порожній', items: [] },
      ],
      6,
    )
    const base = forecast({ ...data, months: 6 })
    expect(result.months.map((row) => row.month)).toEqual(base.months.map((row) => row.month))
    expect(result.months[0]).toMatchObject({ isCurrent: true, reserve: 350_000 })
    expect(result.base.balances).toEqual(base.months.map((row) => row.endBalance))
    expect(result.base.balances).toEqual([420_000, 450_000, 480_000, 510_000, 540_000, 570_000])
    expect(result.base).toMatchObject({ endBalance: 570_000, lowest: { month: '2026-12', amount: 420_000 }, firstShortfall: null, firstNegative: null })

    const [loan, car, empty] = result.scenarios
    expect(loan).toMatchObject({ id: 'loan', name: 'Кредит', endBalance: 320_000, toBase: { base: 570_000, scenario: 320_000, diff: -250_000 } })
    expect(loan!.balances).toEqual([420_000, 400_000, 380_000, 360_000, 340_000, 320_000])
    expect(loan!.lowest).toEqual({ month: '2027-05', amount: 320_000 })
    expect(loan!.firstShortfall).toEqual({ month: '2027-04', amount: 10_000 })
    expect(loan!.firstNegative).toBeNull()
    expect(car!.balances).toEqual([420_000, 450_000, -120_000, -90_000, -60_000, -30_000])
    expect(car!.lowest).toEqual({ month: '2027-02', amount: -120_000 })
    expect(car!.firstNegative).toEqual({ month: '2027-02', amount: -120_000 })
    expect(car!.firstShortfall).toEqual({ month: '2027-02', amount: 470_000 })
    expect(empty!.balances).toEqual(result.base.balances)
    expect(empty!.toBase).toMatchObject({ diff: 0, share: 0 })
  })
})
