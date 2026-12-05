import { describe, expect, it } from 'vitest'
import { balanceOn, unrecorded } from './balance'
import { budgetLines } from './budgets'
import { buildExport, parseExport, serializeExport } from './exchange'
import { generateFakeData } from './fakeData'
import { forecast } from './forecast'
import { buildGoalIndex, goalStates, goalsSaved } from './goals'
import { RHYTHMS, budgetId, occurrenceId } from './model'
import { addMonths, budgetMonthOf, budgetMonthRange } from './month'
import { buildPlanIndex, monthOccurrences, needsAttention, nextIncome, type PlanContext } from './plan'
import { toBaseAmount } from './rates'
import { reserveFor, reserveState } from './reserve'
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
