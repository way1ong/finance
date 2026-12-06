import { describe, expect, it } from 'vitest'
import { buildAdvice } from './advice'
import { analysisMonths, buildBalanceView, buildFlowView, buildNetView, UNRECORDED_KEY } from './analysis'
import { balanceOn, unrecorded, unrecordedEntries } from './balance'
import { budgetLines } from './budgets'
import { buildExport, parseExport, serializeExport } from './exchange'
import { generateFakeData } from './fakeData'
import { forecast } from './forecast'
import { buildGoalIndex, goalStates, goalsSaved } from './goals'
import { loanPlan } from './loanPlan'
import { RHYTHMS, budgetId, occurrenceId } from './model'
import { addMonths, budgetMonthOf, budgetMonthRange } from './month'
import { formatPercent } from './percent'
import { dataStart } from './periods'
import { buildPlanIndex, monthOccurrences, needsAttention, nextIncome, type PlanContext } from './plan'
import { toBaseAmount } from './rates'
import { reserveFor, reserveState } from './reserve'
import { compareScenarios, runScenario } from './scenario'
import { isScheduled, rhythmOf } from './schedule'
import { setAsideLines, setAsideTotal } from './setAside'
import { totals } from './transactions'

const today = '2026-12-05'
const data = generateFakeData({ today })

describe('генератор вигаданих даних', () => {
  it('той самий seed дає ті самі дані, інший — інші', () => {
    expect(generateFakeData({ today })).toEqual(data)
    const other = generateFakeData({ today, seed: 7 })
    expect(other.tables.transactions.length).toBeGreaterThan(100)
    expect(other.tables.transactions).not.toEqual(data.tables.transactions)
  })

  it('покриває 14 місяців, у кожному є надходження й витрати', () => {
    const rules = data.tables.household[0]!.monthStarts
    const byMonth = new Map<string, typeof data.tables.transactions>()
    for (const t of data.tables.transactions) {
      const month = budgetMonthOf(t.date, rules)
      byMonth.set(month, [...(byMonth.get(month) ?? []), t])
    }
    const expected = Array.from({ length: 14 }, (_, i) => addMonths('2025-11', i))
    expect([...byMonth.keys()].sort()).toEqual(expected)
    for (const [month, list] of byMonth) {
      const sum = totals(list)
      expect(sum.income, month).toBeGreaterThan(0)
      expect(sum.expense, month).toBeGreaterThan(0)
    }
  })

  it('не має записів із майбутнього й до початку обліку', () => {
    const household = data.tables.household[0]!
    for (const t of data.tables.transactions) {
      expect(t.date <= today).toBe(true)
      expect(t.date >= household.openingDate!).toBe(true)
    }
  })

  it('має всі ритми, персонажів усіх видів і записи в іншій валюті', () => {
    const tx = data.tables.transactions
    for (const rhythm of RHYTHMS) expect(tx.some((t) => t.rhythm === rhythm), rhythm).toBe(true)
    expect(new Set(data.tables.members.map((m) => m.kind))).toEqual(new Set(['adult', 'child', 'pet']))
    const pets = data.tables.members.filter((m) => m.kind === 'pet').map((m) => m.id)
    expect(tx.some((t) => t.memberId && pets.includes(t.memberId))).toBe(true)
    expect(tx.some((t) => t.memberId === null)).toBe(true)
    expect(tx.some((t) => t.currency === 'EUR')).toBe(true)
    expect(tx.some((t) => t.currency === 'UAH')).toBe(true)
  })

  it('суми — додатні цілі, базова сума відповідає курсу на дату', () => {
    const { rates, household } = data.tables
    for (const t of data.tables.transactions) {
      expect(Number.isInteger(t.amount) && t.amount > 0, t.id).toBe(true)
      expect(t.baseAmount).toBe(toBaseAmount(t.amount, t.currency, t.date, household[0]!.baseCurrency, rates)!.baseAmount)
    }
  })

  it('посилається лише на наявні типи й персонажів', () => {
    const categoryIds = new Set(data.tables.categories.map((c) => c.id))
    const memberIds = new Set(data.tables.members.map((m) => m.id))
    for (const t of data.tables.transactions) {
      expect(categoryIds.has(t.categoryId), t.categoryId).toBe(true)
      if (t.memberId) expect(memberIds.has(t.memberId)).toBe(true)
      expect(memberIds.has(t.createdBy!)).toBe(true)
    }
    expect(memberIds.has(data.meId)).toBe(true)
  })

  it('проходить перевірку файлу обміну', () => {
    const file = buildExport(data.tables, {
      appVersion: '0.0.0',
      exportedAt: '2026-12-05T12:00:00.000Z',
      deviceId: 'fake-device',
      memberId: data.meId,
    })
    const parsed = parseExport(serializeExport(file))
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.file.tables).toEqual(data.tables)
  })

  it('залишок сходиться з ручним підрахунком: записи плюс незареєстровані', () => {
    const household = data.tables.household[0]!
    const { transactions, balanceChecks } = data.tables
    const sum = totals(transactions)
    const hidden = unrecorded(household, transactions, balanceChecks).reduce((acc, item) => acc + item.delta, 0)
    expect(balanceOn(household, transactions, balanceChecks, today)).toBe(
      household.openingBalance + sum.income - sum.expense + hidden,
    )
    expect(balanceOn(household, transactions, [], today)).toBe(household.openingBalance + sum.income - sum.expense)
  })

  it('має звірки залишку: з нестачею, із зайвим і без різниці, остання — цього місяця', () => {
    const household = data.tables.household[0]!
    const { transactions, balanceChecks } = data.tables
    const memberIds = new Set(data.tables.members.map((m) => m.id))
    for (const check of balanceChecks) {
      expect(check.date <= today && check.date >= household.openingDate!, check.date).toBe(true)
      expect(Number.isInteger(check.amount)).toBe(true)
      expect(memberIds.has(check.createdBy!)).toBe(true)
    }
    const deltas = unrecorded(household, transactions, balanceChecks).map((item) => item.delta)
    expect(deltas).toHaveLength(5)
    expect(deltas.some((delta) => delta < 0)).toBe(true)
    expect(deltas.some((delta) => delta > 0)).toBe(true)
    expect(deltas.some((delta) => delta === 0)).toBe(true)
    // Різниці дрібні проти місячного обігу.
    for (const delta of deltas) expect(Math.abs(delta)).toBeLessThan(20_000)
    expect(balanceChecks[balanceChecks.length - 1]!.date).toBe('2026-12-03')
  })

  it('має резервний фонд, і залишок на сьогодні більший за нього', () => {
    const household = data.tables.household[0]!
    const reserve = reserveFor('2026-12', household.reserveFund)
    expect(reserve).toBe(500_000)
    expect(balanceOn(household, data.tables.transactions, data.tables.balanceChecks, today)).toBeGreaterThan(reserve)
  })

  it('коротка історія теж має звірку', () => {
    const short = generateFakeData({ today, months: 2 })
    expect(short.tables.balanceChecks).toHaveLength(1)
  })

  it('день початку бюджетного місяця можна задати', () => {
    const tenth = generateFakeData({ today, monthStartDay: 10 })
    expect(tenth.tables.household[0]!.monthStarts).toEqual([{ fromMonth: '1970-01', day: 10 }])
  })
})

describe('вигаданий план', () => {
  const { planItems, occurrences, budgets, transactions, categories, members, household, rates, balanceChecks } = data.tables
  const home = household[0]!
  const ctx: PlanContext = { monthStarts: home.monthStarts, rates, baseCurrency: home.baseCurrency }
  const index = buildPlanIndex(planItems, occurrences, transactions)
  const item = (name: string) => planItems.find((p) => p.name === name)!

  it('має надходження й платежі всіх ритмів, кредит з останньою датою й платежі з відкладанням', () => {
    expect(planItems.filter((p) => p.kind === 'income')).toHaveLength(2)
    expect(new Set(planItems.map((p) => p.rhythm))).toEqual(new Set(['fixed', 'periodic', 'oneoff']))
    expect(planItems.some((p) => p.endDate !== null)).toBe(true)
    expect(planItems.filter((p) => p.setAside).length).toBeGreaterThanOrEqual(2)
    const categoryIds = new Set(categories.map((c) => c.id))
    const memberIds = new Set(members.map((m) => m.id))
    for (const p of planItems) {
      expect(categoryIds.has(p.categoryId), p.name).toBe(true)
      if (p.memberId) expect(memberIds.has(p.memberId), p.name).toBe(true)
      expect(p.rhythm, p.name).toBe(rhythmOf(p.schedule))
      expect(p.amounts.length, p.name).toBeGreaterThan(0)
    }
  })

  it('оплати позначені наявним платежем і датою з його розкладу', () => {
    const linked = transactions.filter((t) => t.planItemId)
    expect(linked.length).toBeGreaterThan(80)
    const seen = new Set<string>()
    for (const t of linked) {
      const plan = index.itemById.get(t.planItemId!)
      expect(plan, t.id).toBeDefined()
      expect(t.dueDate && isScheduled({ ...plan!, startDate: null }, t.dueDate), `${plan!.name} ${t.dueDate}`).toBe(true)
      expect(t.kind).toBe(plan!.kind)
      // Один раз сплачено один раз.
      expect(seen.has(`${t.planItemId}|${t.dueDate}`)).toBe(false)
      seen.add(`${t.planItemId}|${t.dueDate}`)
    }
  })

  it('винятки й ліміти мають сталі id й посилаються на наявні записи', () => {
    expect(occurrences.length).toBeGreaterThanOrEqual(3)
    for (const o of occurrences) {
      expect(o.id).toBe(occurrenceId(o.planItemId, o.dueDate))
      expect(isScheduled(index.itemById.get(o.planItemId)!, o.dueDate), o.id).toBe(true)
    }
    expect(budgets.length).toBeGreaterThanOrEqual(4)
    for (const b of budgets) {
      expect(b.id).toBe(budgetId(b.categoryId))
      expect(categories.some((c) => c.id === b.categoryId && c.kind === 'expense')).toBe(true)
    }
  })

  it('на сьогодні є прострочений і близькі платежі, а зарплата попереду', () => {
    const attention = needsAttention(index, ctx, today)
    const overdue = attention.filter((a) => a.kind === 'overdue')
    expect(overdue.map((a) => a.occurrence.item.name)).toEqual(['Netflix'])
    expect(overdue[0]).toMatchObject({ days: 2 })
    expect(attention.some((a) => a.kind === 'soon')).toBe(true)
    const income = nextIncome(index, ctx, today)
    expect(income?.item.name).toBe('Зарплата Адама')
    expect(income?.date).toBe('2026-12-10')
  })

  it('у поточному місяці видно всі статуси: сплачено, прострочено, очікується, перенесено, інша сума', () => {
    const month = monthOccurrences(index, ctx, '2026-12', today)
    const status = (name: string) => month.find((o) => o.item.name === name)!
    expect(status('Оренда квартири')).toMatchObject({ status: 'paid', date: '2026-12-01' })
    expect(status('Зарплата Єви')).toMatchObject({ status: 'paid' })
    expect(status('Netflix')).toMatchObject({ status: 'overdue', date: '2026-12-03' })
    expect(status('Кредит за авто')).toMatchObject({ status: 'expected', date: '2026-12-08' })
    expect(status('Комунальні')).toMatchObject({ status: 'expected', date: '2026-12-18', moved: true })
    expect(status('Інтернет і телефони')).toMatchObject({ amount: 16_990, customAmount: true })
    expect(status('Подарунки до свят')).toMatchObject({ status: 'expected', date: '2026-12-21' })
    const january = monthOccurrences(index, ctx, '2027-01', today)
    expect(january.find((o) => o.item.name === 'Spotify')).toMatchObject({ status: 'skipped' })
  })

  it('кредит за авто має графік погашення, що закінчується разом із планом', () => {
    const credit = item('Кредит за авто')
    expect(credit.loan).toMatchObject({ date: '2025-11-01', rate: '9.9' })
    const plan = loanPlan(credit, index, ctx, today)!
    // 13 платежів уже внесено, 11 попереду: останній — в останню дату платежу.
    expect(plan.doneCount).toBe(13)
    expect(plan.leftCount).toBe(11)
    expect(plan.rows).toHaveLength(24)
    expect(plan.payoffDate).toBe(credit.endDate)
    expect(plan).toMatchObject({ remaining: 0, shortfall: 'none', unneeded: 0, growing: false, closed: false })
    expect(plan.debt).toBeLessThan(credit.loan!.balance)
    // Останній платіж трохи менший за звичайний: саме стільки лишилось боргу з відсотками.
    const last = plan.rows[23]!
    expect(last.payment).toBeGreaterThan(80_000)
    expect(last.payment).toBeLessThanOrEqual(85_000)
    expect(last.balance).toBe(0)
    // Інший розмір історії дає такий самий охайний графік.
    for (const months of [3, 8, 26]) {
      const other = generateFakeData({ today, months })
      const otherIndex = buildPlanIndex(other.tables.planItems, other.tables.occurrences, other.tables.transactions)
      const otherCredit = other.tables.planItems.find((p) => p.name === 'Кредит за авто')!
      const otherPlan = loanPlan(otherCredit, otherIndex, ctx, today)!
      expect(otherPlan.payoffDate).toBe(otherCredit.endDate)
      expect(otherPlan).toMatchObject({ remaining: 0, unneeded: 0 })
    }
  })

  it('зміна суми зарплати не чіпає минулі місяці', () => {
    const salary = item('Зарплата Адама')
    expect(salary.amounts).toHaveLength(2)
    const paid = (month: string) => monthOccurrences(index, ctx, month, today).find((o) => o.item.id === salary.id)!
    expect(paid('2026-03').amount).toBe(620_000)
    expect(paid('2026-11').amount).toBe(655_000)
  })

  it('відкладене на платежі рахується частками й зменшує вільний залишок', () => {
    const lines = setAsideLines(index, ctx, today)
    const insurance = lines.find((line) => line.item.name === 'КАСКО на рік')!
    // 118 000 раз на 12 місяців, до сплати 3 місяці: 118 000 × 9 ÷ 12.
    expect(insurance).toMatchObject({ period: 12, amount: 88_500, share: 9_833 })
    const total = setAsideTotal(lines)
    expect(total).toBeGreaterThan(insurance.amount)
    const balance = balanceOn(home, transactions, balanceChecks, today)
    const state = reserveState(balance, reserveFor('2026-12', home.reserveFund), total)
    expect(state.free).toBe(balance - 500_000 - total)
  })

  it('ліміти мають факт поточного місяця, а прогноз рахується на 12 місяців із середніх', () => {
    const range = budgetMonthRange('2026-12', home.monthStarts)
    const lines = budgetLines(budgets, categories, transactions, '2026-12', range)
    expect(lines.length).toBe(budgets.length)
    expect(lines.find((line) => line.categoryId === 'preset.expense.food')).toMatchObject({ limit: 215_000 })
    expect(lines.some((line) => line.spent > 0)).toBe(true)

    const result = forecast({
      household: home,
      monthStarts: home.monthStarts,
      reserveFund: home.reserveFund,
      transactions,
      checks: balanceChecks,
      categories,
      budgets,
      index,
      ctx,
      today,
    })
    expect(result.months).toHaveLength(12)
    expect(result.basis).toBe('average')
    expect(result.basisMonths).toEqual(['2026-09', '2026-10', '2026-11'])
    expect(result.months[0]).toMatchObject({ month: '2026-12', isCurrent: true, startBalance: result.balance })
    for (const row of result.months) expect(Number.isInteger(row.endBalance)).toBe(true)
  })
})

describe('вигадані збори', () => {
  const { goals, goalEntries, planItems, occurrences, transactions, categories, members, household, rates, balanceChecks, budgets } = data.tables
  const home = household[0]!
  const states = goalStates(buildGoalIndex(goals, goalEntries, transactions), home.monthStarts, today)

  it('є чинний збір із внесками й витратою та закритий збір', () => {
    expect(states.map((state) => [state.goal.name, state.closed])).toEqual([
      ['Відпустка на морі', false],
      ['Ноутбук Маркові', true],
    ])
    // 880 000 до 20 червня: відкладено 320 000, з них 80 000 уже пішло на аванс за готель.
    expect(states[0]).toMatchObject({
      saved: 240_000,
      spent: 80_000,
      toSpend: 800_000,
      toCollect: 560_000,
      targetMonth: '2027-06',
      monthsLeft: 7,
      minimum: 80_000,
      collectedThisMonth: 0,
      toSaveNow: 80_000,
      late: false,
    })
    expect(states[1]).toMatchObject({ saved: 0, spent: 315_000, toSaveNow: 0 })
    expect(goalsSaved(states)).toBe(240_000)
  })

  it('внески, збори й витрати зі зборів посилаються лише на наявні записи', () => {
    const categoryIds = new Set(categories.filter((c) => c.kind === 'expense').map((c) => c.id))
    const memberIds = new Set(members.map((m) => m.id))
    const goalIds = new Set(goals.map((g) => g.id))
    for (const g of goals) {
      expect(categoryIds.has(g.categoryId)).toBe(true)
      expect(g.memberId === null || memberIds.has(g.memberId)).toBe(true)
      expect(Number.isInteger(g.targetAmount) && g.targetAmount > 0).toBe(true)
    }
    expect(goalEntries.length).toBeGreaterThan(5)
    for (const entry of goalEntries) {
      expect(goalIds.has(entry.goalId)).toBe(true)
      expect(entry.date <= today).toBe(true)
      expect(Number.isInteger(entry.amount) && entry.amount !== 0).toBe(true)
      expect(memberIds.has(entry.createdBy!)).toBe(true)
    }
    const fromGoals = transactions.filter((t) => t.goalId !== null)
    expect(fromGoals.map((t) => t.note).sort()).toEqual(['аванс за готель', 'ноутбук'])
    for (const t of fromGoals) {
      expect(goalIds.has(t.goalId!)).toBe(true)
      expect(t).toMatchObject({ kind: 'expense', rhythm: 'oneoff', planItemId: null })
    }
  })

  it('відкладене у зборах зменшує вільний залишок, а не залишок', () => {
    const ctx: PlanContext = { monthStarts: home.monthStarts, rates, baseCurrency: home.baseCurrency }
    const index = buildPlanIndex(planItems, occurrences, transactions)
    // Залишок рахується лише із записів і звірок: внески до зборів у нього не входять.
    const balance = balanceOn(home, transactions, balanceChecks, today)
    const setAside = setAsideTotal(setAsideLines(index, ctx, today))
    const state = reserveState(balance, reserveFor('2026-12', home.reserveFund), setAside + goalsSaved(states))
    expect(state.free).toBe(balance - 500_000 - setAside - 240_000)
    expect(state.kind).toBe('ok')

    const result = forecast({
      household: home,
      monthStarts: home.monthStarts,
      reserveFund: home.reserveFund,
      transactions,
      checks: balanceChecks,
      categories,
      budgets,
      index,
      ctx,
      goals: states,
      today,
    })
    // Покупка стоїть у червні й забирає відкладене: 240 000 і сім мінімумів по 80 000.
    expect(result.months.map((row) => row.goalPurchases)).toEqual([0, 0, 0, 0, 0, 0, 800_000, 0, 0, 0, 0, 0])
    expect(result.months.slice(0, 8).map((row) => row.goalsSaved)).toEqual([320_000, 400_000, 480_000, 560_000, 640_000, 720_000, 0, 0])
    for (const row of result.months) expect(row.free).toBe(row.endBalance - row.reserve - row.setAside - row.goalsSaved)
  })
})

describe('вигадані сценарії', () => {
  const { scenarios, goals, goalEntries, planItems, occurrences, transactions, categories, members, household, rates, balanceChecks, budgets } =
    data.tables
  const home = household[0]!
  const input = {
    household: home,
    monthStarts: home.monthStarts,
    reserveFund: home.reserveFund,
    transactions,
    checks: balanceChecks,
    categories,
    budgets,
    index: buildPlanIndex(planItems, occurrences, transactions),
    ctx: { monthStarts: home.monthStarts, rates, baseCurrency: home.baseCurrency } satisfies PlanContext,
    goals: goalStates(buildGoalIndex(goals, goalEntries, transactions), home.monthStarts, today),
    today,
  }

  it('є два сценарії різних авторів з усіма видами змін, жоден не перенесено', () => {
    expect(scenarios.map((s) => [s.name, s.horizonMonths, s.items.map((item) => item.type)])).toEqual([
      ['Нове авто в кредит', 12, ['add', 'add', 'stop']],
      ['Менше підписок', 6, ['stop', 'amount']],
    ])
    expect(new Set(scenarios.map((s) => s.createdBy)).size).toBe(2)
    expect(scenarios.every((s) => s.appliedDate === null && !s.deleted)).toBe(true)
    const ids = scenarios.flatMap((s) => [s.id, ...s.items.map((item) => item.id)])
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('пункти посилаються лише на наявні типи, персонажів і чинні платежі', () => {
    const categoryIds = new Set(categories.map((c) => c.id))
    const memberIds = new Set(members.map((m) => m.id))
    const itemIds = new Set(planItems.filter((p) => !p.deleted && p.active).map((p) => p.id))
    for (const scenario of scenarios) {
      expect(memberIds.has(scenario.createdBy!)).toBe(true)
      for (const item of scenario.items) {
        if (item.type === 'add') {
          expect(categoryIds.has(item.categoryId)).toBe(true)
          expect(item.memberId === null || memberIds.has(item.memberId)).toBe(true)
          expect(item.schedule.anchorDate > today).toBe(true)
        } else {
          expect(itemIds.has(item.planItemId)).toBe(true)
          expect(item.fromMonth > '2026-12').toBe(true)
        }
      }
    }
  })

  it('кожен пункт щось змінює, а справжній прогноз лишається тим самим', () => {
    const baseline = forecast(input)
    for (const scenario of scenarios) {
      const result = runScenario(input, scenario)
      expect(result.plan.skipped).toEqual([])
      expect(result.plan.created.length + result.plan.updated.length).toBe(scenario.items.length)
      expect(result.months).toHaveLength(scenario.horizonMonths)
      expect(result.base.months).toEqual(baseline.months.slice(0, scenario.horizonMonths))
      expect(result.total.endBalance.diff).not.toBe(0)
    }
    expect(forecast(input)).toEqual(baseline)
  })

  it('нове авто: перший внесок у лютому, далі різниця між новим і старим кредитом', () => {
    const car = runScenario(input, scenarios[0]!)
    // Старий кредит 85 000 зупиняється з лютого, новий 62 000 починається в лютому: щомісяця лишається 23 000.
    // У листопаді старого кредиту вже не було б і без сценарію (остання дата — 8 жовтня), тож різниця — увесь новий платіж.
    expect(car.months.map((row) => row.net.diff)).toEqual([0, 0, -450_000 + 23_000, ...Array<number>(8).fill(23_000), -62_000])
    expect(car.total.net.diff).toBe(-450_000 + 23_000 * 9 - 62_000)
    expect(car.total.endBalance.diff).toBe(car.total.net.diff)
    expect(car.months[11]!.endBalance.scenario).toBe(car.months[11]!.endBalance.base + car.total.net.diff)
  })

  it('менше підписок: з січня щомісяця лишається вартість підписки й різниця тарифів', () => {
    const subs = runScenario(input, scenarios[1]!)
    const diffs = subs.months.map((row) => row.net.diff)
    expect(diffs[0]).toBe(0)
    expect(new Set(diffs.slice(1)).size).toBe(1)
    expect(diffs[1]).toBeGreaterThan(0)
    expect(subs.total.endBalance.diff).toBe(diffs[1]! * 5)
  })

  it('порівняння: базова лінія й обидва сценарії на одних місяцях', () => {
    const view = compareScenarios(input, scenarios, 12)
    expect(view.months).toHaveLength(12)
    expect(view.scenarios.map((line) => line.name)).toEqual(['Нове авто в кредит', 'Менше підписок'])
    expect(view.base.balances).toEqual(forecast(input).months.map((row) => row.endBalance))
    expect(view.scenarios[0]!.toBase.diff).toBeLessThan(0)
    expect(view.scenarios[1]!.toBase.diff).toBeGreaterThan(0)
  })
})

describe('вигадані дані в аналізі: ручний розрахунок за 14 місяців', () => {
  const { tables } = data
  const household = tables.household[0]!
  const rules = household.monthStarts
  const entries = [...tables.transactions, ...unrecordedEntries(household, tables.transactions, tables.balanceChecks)]
  const months = analysisMonths(dataStart(household, tables.transactions), today, rules)
  const base = { scope: null, unrecorded: true, period: 'all' as const, unit: 'money' as const, window: 3 as const }
  const view = buildFlowView(entries, tables.categories, months, rules, { ...base, kind: 'expense', breakdown: 'category' })

  /** Витрати місяця руками: записи з датою цього місяця плюс нестача зі звірок того ж місяця. */
  const byHand = months.map(({ month }) => {
    let sum = 0
    for (const t of tables.transactions) if (t.kind === 'expense' && t.date.slice(0, 7) === month) sum += t.baseAmount
    for (const item of unrecorded(household, tables.transactions, tables.balanceChecks)) {
      if (item.delta < 0 && item.check.date.slice(0, 7) === month) sum -= item.delta
    }
    return sum
  })

  it('тринадцять повних місяців і грудень, що триває', () => {
    expect(months.map((item) => item.month)).toEqual(Array.from({ length: 14 }, (_, i) => addMonths('2025-11', i)))
    expect(months.filter((item) => item.full)).toHaveLength(13)
    expect(months[13]).toMatchObject({ month: '2026-12', full: false, current: true })
    expect(view.fullCount).toBe(13)
  })

  it('місячні суми витрат збігаються з підрахунком руками', () => {
    expect(view.total.amounts).toEqual(byHand)
    expect(byHand.slice(0, 3)).toEqual([835_680, 1_017_800, 1_100_215])
    expect(byHand[12]).toBe(877_040)
    // Сума рядів кожного місяця дорівнює сумі місяця.
    months.forEach((_, i) => {
      expect(view.series.reduce((sum, series) => sum + series.amounts[i]!, 0)).toBe(byHand[i])
    })
  })

  it('нахил лінії тренду: b = Σ(x − x̄)(y − ȳ) ÷ Σ(x − x̄)² за тринадцять повних місяців', () => {
    const y = byHand.slice(0, 13)
    const n = y.length
    const xMean = (n - 1) / 2
    const yMean = y.reduce((a, b) => a + b, 0) / n
    let top = 0
    let bottom = 0
    y.forEach((value, x) => {
      top += (x - xMean) * (value - yMean)
      bottom += (x - xMean) * (x - xMean)
    })
    const trend = view.total.trend!
    expect(bottom).toBe(182)
    expect(trend.slope).toBeCloseTo(top / bottom, 6)
    expect(trend.mean).toBeCloseTo(yMean, 6)
    expect(trend.intercept).toBeCloseTo(yMean - (top / bottom) * xMean, 6)
    // Витрати сім'ї повільно спадають: близько 11 тисяч на місяць, це 1,2% від середнього 891 тисячі.
    expect(Math.round(trend.slope)).toBe(-11_059)
    expect(Math.round(trend.mean)).toBe(891_367)
    expect(formatPercent(trend.slopeShare, 'uk', 'always')).toBe('-1,2%')
    expect(view.total.line[13]).toBeNull()
    expect(view.total.line[0]).toBeCloseTo(trend.intercept, 6)
  })

  it('ковзне середнє листопада — середнє вересня, жовтня й листопада', () => {
    expect(view.total.average[12]).toBeCloseTo((byHand[10]! + byHand[11]! + byHand[12]!) / 3, 6)
    expect(view.total.average[0]).toBe(byHand[0])
    expect(view.total.average[1]).toBeCloseTo((byHand[0]! + byHand[1]!) / 2, 6)
    expect(view.total.average[13]).toBeNull()
  })

  it('відсотки листопада: до жовтня, до середнього за три місяці й до листопада торік', () => {
    const { changes, amount } = view.total.row
    expect(view.months[view.selected]!.month).toBe('2026-11')
    expect(amount).toBe(877_040)
    // (877 040 − 856 396) ÷ 856 396
    expect(changes.toPrevious.diff).toBe(20_644)
    expect(changes.toPrevious.share).toBeCloseTo(20_644 / 856_396, 10)
    expect(formatPercent(changes.toPrevious.share, 'uk', 'always')).toBe('+2,4%')
    // Середнє серпня–жовтня: (796 510 + 759 640 + 856 396) ÷ 3 = 804 182
    expect(changes.toAverage.base).toBeCloseTo(804_182, 6)
    expect(formatPercent(changes.toAverage.share, 'uk', 'always')).toBe('+9,1%')
    // Листопад 2025: 835 680
    expect(changes.toLastYear.diff).toBe(41_360)
    expect(formatPercent(changes.toLastYear.share, 'uk', 'always')).toBe('+4,9%')
    const six = buildFlowView(entries, tables.categories, months, rules, { ...base, kind: 'expense', breakdown: 'total', window: 6 })
    expect(six.total.row.changes.toAverage.base).toBeCloseTo(byHand.slice(6, 12).reduce((a, b) => a + b, 0) / 6, 6)
  })

  it('частки: тип у витратах місяця й від надходжень місяця', () => {
    const food = view.series.find((series) => series.key === 'preset.expense.food')!
    let income = 0
    for (const t of entries) if (t.kind === 'income' && t.date.slice(0, 7) === '2026-11') income += t.baseAmount
    expect(food.row.expenseShare).toBeCloseTo(food.row.amount / 877_040, 10)
    expect(food.row.incomeShare).toBeCloseTo(food.row.amount / income, 10)
    expect(view.series.reduce((sum, series) => sum + (series.row.expenseShare ?? 0), 0)).toBeCloseTo(1, 10)
  })

  it('нульовий знаменник показує «—»', () => {
    // Першого місяця порівнювати нема з чим, а торішнього грудня в обліку не було.
    const first = buildFlowView(entries, tables.categories, months, rules, { ...base, kind: 'expense', breakdown: 'category', month: '2025-11' })
    expect(formatPercent(first.total.row.changes.toPrevious.share, 'uk')).toBe('—')
    expect(formatPercent(first.total.row.changes.toLastYear.share, 'uk')).toBe('—')
    // Тип, якого в попередньому місяці не було: різниця є, відсотка немає.
    const zeroBase = view.series.flatMap((series) =>
      months.map((_, i) => ({ series, i })).filter(({ i }) => i > 0 && i < 13 && series.amounts[i - 1] === 0 && series.amounts[i]! > 0),
    )[0]!
    expect(zeroBase).toBeDefined()
    const at = buildFlowView(entries, tables.categories, months, rules, {
      ...base,
      kind: 'expense',
      breakdown: 'category',
      month: months[zeroBase.i]!.month,
    })
    const row = at.series.find((series) => series.key === zeroBase.series.key)!.row
    expect(row.changes.toPrevious.diff).toBe(row.amount)
    expect(row.changes.toPrevious.share).toBeNull()
    expect(formatPercent(row.changes.toPrevious.share, 'uk', 'always')).toBe('—')
  })

  it('із двома повними місяцями лінії тренду немає, з трьома — є', () => {
    const lineFor = (count: number) => {
      const short = generateFakeData({ today, months: count }).tables
      const home = short.household[0]!
      const list = analysisMonths(dataStart(home, short.transactions), today, home.monthStarts)
      const all = [...short.transactions, ...unrecordedEntries(home, short.transactions, short.balanceChecks)]
      const result = buildFlowView(all, short.categories, list, home.monthStarts, { ...base, kind: 'expense', breakdown: 'total' })
      return { full: result.fullCount, trend: result.total.trend, average: result.total.average }
    }
    const two = lineFor(3)
    expect(two.full).toBe(2)
    expect(two.trend).toBeNull()
    expect(two.average.slice(0, 2).every((value) => value !== null)).toBe(true)
    const three = lineFor(4)
    expect(three.full).toBe(3)
    expect(three.trend).not.toBeNull()
  })

  it('найбільші типи стоять на графіку окремо, решта — в «Іншому», незареєстровані — окремим рядом', () => {
    expect(view.shown.map((series) => series.key)).toEqual([
      'preset.expense.housing',
      'preset.expense.food',
      'preset.expense.loans',
      'preset.expense.car',
      'preset.expense.other',
      'preset.expense.leisure',
      UNRECORDED_KEY,
    ])
    expect(view.series).toHaveLength(12)
    months.forEach((_, i) => {
      const drawn = view.shown.reduce((sum, series) => sum + series.amounts[i]!, 0) + view.other!.amounts[i]!
      expect(drawn).toBe(byHand[i])
    })
    expect(view.hasUnrecorded).toBe(true)
  })

  it('персонажі: «Спільне», люди й тварини; разом — усі витрати', () => {
    const byMember = buildFlowView(entries, tables.categories, months, rules, { ...base, kind: 'expense', breakdown: 'member' })
    const ids = new Set(tables.members.map((member) => member.id))
    const people = byMember.series.filter((series) => ids.has(series.key))
    expect(people).toHaveLength(5)
    expect(byMember.series[0]!.key).toBe('shared')
    expect(byMember.total.amounts).toEqual(byHand)
    // Вибраний персонаж: частка у витратах сім'ї за листопад.
    const eve = tables.members.find((member) => member.name === 'Єва')!
    const own = buildFlowView(entries, tables.categories, months, rules, {
      ...base,
      kind: 'expense',
      breakdown: 'category',
      scope: { by: 'member', key: eve.id },
    })
    expect(own.total.row.expenseShare).toBeCloseTo(own.total.row.amount / 877_040, 10)
    expect(own.total.trend).not.toBeNull()
  })

  it('чистий потік і залишок сходяться з Оглядом', () => {
    const net = buildNetView(entries, tables.categories, months, rules, { period: 'all', window: 3, unit: 'money', unrecorded: true })
    months.forEach((month, i) => {
      const range = budgetMonthRange(month.month, rules)
      expect(net.amounts[i]).toBe(totals(entries.filter((t) => t.date >= range.from && t.date <= range.to)).net)
    })
    const balance = buildBalanceView(household, tables.transactions, tables.balanceChecks, household.reserveFund, months, today, {
      period: 'all',
      window: 3,
    })
    expect(balance.amounts[13]).toBe(balanceOn(household, tables.transactions, tables.balanceChecks, today))
    // Залишок кінця місяця — це залишок попереднього плюс чистий потік місяця.
    for (let i = 1; i < 13; i++) expect(balance.amounts[i]).toBe(balance.amounts[i - 1]! + net.amounts[i]!)
    expect(balance.reserve.every((value) => value === 500_000)).toBe(true)
    expect(balance.trend!.slope).toBeGreaterThan(0)
  })
})

describe('вигадані дані в порадах', () => {
  it('є поради різних рівнів, і кожна посилається на наявні записи', () => {
    const { tables } = data
    const household = tables.household[0]!
    const ctx: PlanContext = { monthStarts: household.monthStarts, rates: tables.rates, baseCurrency: household.baseCurrency }
    const index = buildPlanIndex(tables.planItems, tables.occurrences, tables.transactions)
    const goalIndex = buildGoalIndex(tables.goals, tables.goalEntries, tables.transactions)
    const goals = goalStates(goalIndex, household.monthStarts, today)
    const balance = balanceOn(household, tables.transactions, tables.balanceChecks, today)
    const setAside = setAsideTotal(setAsideLines(index, ctx, today))
    const list = buildAdvice({
      today,
      monthStarts: household.monthStarts,
      categories: tables.categories,
      entries: [...tables.transactions, ...unrecordedEntries(household, tables.transactions, tables.balanceChecks)],
      start: dataStart(household, tables.transactions),
      budgets: tables.budgets,
      index,
      ctx,
      attention: needsAttention(index, ctx, today),
      goals,
      goalIndex,
      forecast: forecast({
        household,
        monthStarts: household.monthStarts,
        reserveFund: household.reserveFund,
        transactions: tables.transactions,
        checks: tables.balanceChecks,
        categories: tables.categories,
        budgets: tables.budgets,
        index,
        ctx,
        goals,
        today,
      }),
      reserve: reserveState(balance, reserveFor('2026-12', household.reserveFund), setAside + goalsSaved(goals)),
      backup: { days: 20, never: false },
    })
    expect(list.map((advice) => advice.kind)).toEqual([
      'overdue',
      'limitAtRisk',
      'categoryGrowing',
      'categoryGrowing',
      'backup',
      'subscriptions',
    ])
    expect(new Set(list.map((advice) => advice.level))).toEqual(new Set(['critical', 'attention', 'info']))
    const categoryIds = new Set(tables.categories.map((category) => category.id))
    for (const advice of list) {
      if (advice.kind === 'limitAtRisk' || advice.kind === 'categoryGrowing') expect(categoryIds.has(advice.categoryId)).toBe(true)
    }
    const subscriptions = list.find((advice) => advice.kind === 'subscriptions')
    expect(subscriptions).toMatchObject({ count: 2, perYear: 86_770, perMonth: 7_231 })
  })
})
