import { describe, expect, it } from 'vitest'
import { annuityPayment } from './loan'
import { canBeLoan, loanPeriodsPerYear, loanPlan } from './loanPlan'
import type { Occurrence, PlanItem, Transaction } from './model'
import { FIRST_MONTH } from './month'
import { buildPlanIndex } from './plan'
import { exception, monthly, payment, planItem, plainContext, rate } from './testkit'

const TODAY = '2026-12-06'

/** 1 000 000 під 12% річних: 1% за місяць, тож відсотки першого платежу — рівно 10 000. */
const LOAN = { balance: 1_000_000, date: '2026-12-06', rate: '12' }
/** Рівний платіж на 12 місяців: 88 849. */
const PAYMENT = annuityPayment(LOAN.balance, LOAN.rate, 12)

const credit = (over: Parameters<typeof planItem>[1] = {}): PlanItem =>
  planItem('credit', {
    amount: PAYMENT,
    schedule: monthly('2026-12-15'),
    endDate: '2027-11-15',
    loan: LOAN,
    ...over,
  })

const planOf = (item: PlanItem, transactions: Transaction[] = [], occurrences: Occurrence[] = [], today = TODAY) =>
  loanPlan(item, buildPlanIndex([item], occurrences, transactions), plainContext, today)

describe('loanPeriodsPerYear', () => {
  it('рахує платежі на рік для розкладів, що ділять рік націло', () => {
    const month = (every: number) => loanPeriodsPerYear({ unit: 'month', every })
    expect([1, 2, 3, 4, 6, 12].map(month)).toEqual([12, 6, 4, 3, 2, 1])
    expect([5, 7, 8, 9, 10, 11, 24].map(month)).toEqual([null, null, null, null, null, null, null])
    expect(loanPeriodsPerYear({ unit: 'year', every: 1 })).toBe(1)
    expect(loanPeriodsPerYear({ unit: 'year', every: 2 })).toBeNull()
    expect(loanPeriodsPerYear({ unit: 'week', every: 1 })).toBeNull()
    expect(loanPeriodsPerYear({ unit: 'once', every: 1 })).toBeNull()
    expect(loanPeriodsPerYear({ unit: 'month', every: 1.5 })).toBeNull()
    expect(loanPeriodsPerYear({ unit: 'month', every: 0 })).toBeNull()
  })

  it('кредитом буває лише витрата з таким розкладом', () => {
    expect(canBeLoan('expense', { unit: 'month', every: 1 })).toBe(true)
    expect(canBeLoan('expense', { unit: 'month', every: 3 })).toBe(true)
    expect(canBeLoan('income', { unit: 'month', every: 1 })).toBe(false)
    expect(canBeLoan('expense', { unit: 'week', every: 1 })).toBe(false)
    expect(canBeLoan('expense', { unit: 'once', every: 1 })).toBe(false)
  })
})

describe('loanPlan: що не є кредитом', () => {
  it('платіж без кредиту, призупинений, надходження й розклад, що не ділить рік', () => {
    expect(planOf(credit({ loan: null }))).toBeNull()
    expect(planOf(credit({ active: false }))).toBeNull()
    expect(planOf(credit({ kind: 'income' }))).toBeNull()
    expect(planOf(credit({ schedule: monthly('2026-12-15', { every: 5 }) }))).toBeNull()
    expect(planOf(credit({ schedule: monthly('2026-12-15', { unit: 'week' }) }))).toBeNull()
  })
})

describe('loanPlan: графік із плану', () => {
  it('дванадцять рівних платежів гасять борг на останній даті', () => {
    const plan = planOf(credit())!
    expect(plan.rows).toHaveLength(12)
    expect(plan.rows[0]).toMatchObject({ payment: PAYMENT, interest: 10_000, principal: PAYMENT - 10_000, balance: 1_000_000 - (PAYMENT - 10_000), done: false })
    expect(plan.rows[0]!.occurrence.dueDate).toBe('2026-12-15')
    expect(plan.rows[11]!.balance).toBe(0)
    // Останній платіж — лише решта боргу з відсотками: не більший за звичайний.
    expect(plan.rows[11]!.payment).toBeLessThanOrEqual(PAYMENT)
    expect(plan.rows[11]!.payment).toBeGreaterThan(PAYMENT - 12)
    expect(plan).toMatchObject({
      doneCount: 0,
      debt: 1_000_000,
      paid: 0,
      paidInterest: 0,
      leftCount: 12,
      payoffDate: '2027-11-15',
      payoffDueDate: '2027-11-15',
      closed: false,
      remaining: 0,
      shortfall: 'none',
      unneeded: 0,
      growing: false,
      capped: false,
    })
    expect(plan.left).toBe(plan.rows.reduce((sum, row) => sum + row.payment, 0))
    expect(plan.left - plan.leftInterest).toBe(1_000_000)
  })

  it('кожен рядок сходиться: платіж = відсотки + зменшення боргу, а борг зменшується на це зменшення', () => {
    const plan = planOf(credit())!
    let balance = LOAN.balance
    for (const row of plan.rows) {
      expect(row.payment).toBe(row.interest + row.principal)
      expect(row.balance).toBe(balance - row.principal)
      balance = row.balance
    }
  })

  it('сплачений платіж іде фактичною сумою, і борг на сьогодні — після нього', () => {
    const item = credit({ loan: { ...LOAN, date: '2026-11-30' } })
    // Сплачено більше, ніж у плані: 300 000 замість 88 849.
    const plan = planOf(item, [payment(item, '2026-12-15', { date: '2026-12-14', amount: 300_000 })], [], '2026-12-20')!
    expect(plan.doneCount).toBe(1)
    expect(plan.rows[0]).toMatchObject({ payment: 300_000, interest: 10_000, principal: 290_000, balance: 710_000, done: true })
    expect(plan.rows[0]!.occurrence.status).toBe('paid')
    expect(plan).toMatchObject({ debt: 710_000, paid: 300_000, paidInterest: 10_000 })
    // Більший платіж зменшив борг швидше: 710 000 гасяться дев'ятьма платежами, тож два останні рази плану не потрібні.
    expect(plan.rows).toHaveLength(10)
    expect(plan.rows[9]!.balance).toBe(0)
    expect(plan.unneeded).toBe(2)
    expect(plan.payoffDate).toBe('2027-09-15')
    expect(plan.payoffDueDate).toBe('2027-09-15')
    expect(plan.leftCount).toBe(9)
    expect(plan.left - plan.leftInterest).toBe(710_000)
  })

  it('раз, сплачений двома записами, рахується їх сумою', () => {
    const item = credit({ loan: { ...LOAN, date: '2026-11-30' } })
    const plan = planOf(
      item,
      [payment(item, '2026-12-15', { amount: 50_000 }), payment(item, '2026-12-15', { date: '2026-12-16', amount: 38_849 })],
      [],
      '2026-12-20',
    )!
    expect(plan.rows[0]).toMatchObject({ payment: 88_849, done: true })
    expect(plan.doneCount).toBe(1)
  })

  it('платіж, зроблений до дня боргу включно, у графік не йде: борг його вже врахував', () => {
    const item = credit({ loan: { ...LOAN, date: '2026-12-15' } })
    const plan = planOf(item, [payment(item, '2026-12-15')], [], '2026-12-20')!
    expect(plan.doneCount).toBe(0)
    expect(plan.rows[0]!.occurrence.dueDate).toBe('2027-01-15')
    expect(plan.debt).toBe(1_000_000)
    // Такий збіг екран пояснює окремо: платіж саме в день боргу.
    expect(plan.sameDay).toBe(1)
    // Одинадцять платежів, що лишились, боргу не гасять: бракує менше ніж одного платежу.
    expect(plan.rows).toHaveLength(11)
    expect(plan.payoffDate).toBeNull()
    expect(plan.shortfall).toBe('small')
    expect(plan.remaining).toBeGreaterThan(0)
    expect(plan.remaining).toBeLessThan(PAYMENT + 1)
  })

  it('той самий платіж, зроблений наступного дня після дня боргу, у графік іде', () => {
    const item = credit({ loan: { ...LOAN, date: '2026-12-14' } })
    const plan = planOf(item, [payment(item, '2026-12-15')], [], '2026-12-20')!
    expect(plan.doneCount).toBe(1)
    expect(plan.rows[0]!.occurrence.dueDate).toBe('2026-12-15')
    expect(plan.sameDay).toBe(0)
  })

  it('платіж, внесений раніше за день боргу, окремого пояснення не потребує', () => {
    const item = credit({ loan: { ...LOAN, date: '2026-12-16' } })
    const plan = planOf(item, [payment(item, '2026-12-15')], [], '2026-12-20')!
    expect(plan.doneCount).toBe(0)
    expect(plan.sameDay).toBe(0)
  })

  it('прострочений раз іще чекає оплати й стоїть першим серед тих, що попереду', () => {
    const item = credit({ loan: { ...LOAN, date: '2026-12-01' } })
    const plan = planOf(item, [], [], '2027-01-20')!
    expect(plan.doneCount).toBe(0)
    expect(plan.rows.slice(0, 3).map((row) => [row.occurrence.dueDate, row.occurrence.status])).toEqual([
      ['2026-12-15', 'overdue'],
      ['2027-01-15', 'overdue'],
      ['2027-02-15', 'expected'],
    ])
    expect(plan.leftCount).toBe(12)
    expect(plan.debt).toBe(1_000_000)
  })

  it('прострочений раз іде в графік, навіть якщо його дата раніша за день боргу', () => {
    const item = credit({ loan: { ...LOAN, date: '2026-12-20' } })
    const plan = planOf(item, [], [], '2026-12-20')!
    expect(plan.rows[0]!.occurrence).toMatchObject({ dueDate: '2026-12-15', status: 'overdue' })
    expect(plan.rows).toHaveLength(12)
  })

  it('сплачене стоїть перед простроченим, навіть якщо прострочений раз раніший', () => {
    const item = credit({ loan: { ...LOAN, date: '2026-12-01' } })
    const plan = planOf(item, [payment(item, '2027-01-15')], [], '2027-01-20')!
    expect(plan.rows.slice(0, 2).map((row) => [row.occurrence.dueDate, row.done])).toEqual([
      ['2027-01-15', true],
      ['2026-12-15', false],
    ])
    expect(plan.doneCount).toBe(1)
    expect(plan.debt).toBe(plan.rows[0]!.balance)
  })

  it('пропущений у минулому раз дописує відсотки до боргу', () => {
    const item = credit({ loan: { ...LOAN, date: '2026-12-01' } })
    const plan = planOf(item, [], [exception(item.id, '2026-12-15', { skipped: true })], '2026-12-20')!
    expect(plan.rows[0]).toMatchObject({ payment: 0, interest: 10_000, principal: -10_000, balance: 1_010_000, done: true })
    expect(plan.doneCount).toBe(1)
    expect(plan.debt).toBe(1_010_000)
    expect(plan.paid).toBe(0)
    // Пропуск — це не «платіж, менший за відсотки»: окремого попередження він не дає.
    expect(plan.growing).toBe(false)
    expect(plan.leftCount).toBe(11)
    expect(plan.shortfall).toBe('large')
  })

  it('пропуск, запланований наперед, стоїть серед майбутніх платежів і платежем не рахується', () => {
    const item = credit()
    const plan = planOf(item, [], [exception(item.id, '2027-02-15', { skipped: true })])!
    expect(plan.rows[2]).toMatchObject({ payment: 0, done: false })
    expect(plan.rows[2]!.occurrence.status).toBe('skipped')
    expect(plan.doneCount).toBe(0)
    expect(plan.leftCount).toBe(11)
    expect(plan.growing).toBe(false)
  })

  it('інша сума й перенесена дата одного разу беруться з винятку', () => {
    const item = credit()
    const plan = planOf(item, [], [exception(item.id, '2027-01-15', { amount: 200_000, date: '2027-01-20' })])!
    expect(plan.rows[1]).toMatchObject({ payment: 200_000 })
    expect(plan.rows[1]!.occurrence.date).toBe('2027-01-20')
    expect(plan.unneeded).toBeGreaterThan(0)
  })

  it('сума платежу, змінена з певного місяця, діє в графіку з цього місяця', () => {
    const item = credit({ amounts: [{ fromMonth: FIRST_MONTH, amount: PAYMENT }, { fromMonth: '2027-03', amount: 120_000 }] })
    const plan = planOf(item)!
    expect(plan.rows.slice(0, 4).map((row) => row.payment)).toEqual([PAYMENT, PAYMENT, PAYMENT, 120_000])
  })

  it('платежів замало: після останнього лишається борг', () => {
    const plan = planOf(credit({ endDate: '2027-05-15' }))!
    expect(plan.rows).toHaveLength(6)
    expect(plan.payoffDate).toBeNull()
    expect(plan.payoffDueDate).toBeNull()
    expect(plan.remaining).toBe(plan.rows[5]!.balance)
    expect(plan.remaining).toBeGreaterThan(PAYMENT)
    expect(plan.shortfall).toBe('large')
    expect(plan.closed).toBe(false)
  })

  it('платіж без останньої дати триває до погашення', () => {
    const plan = planOf(credit({ endDate: null }))!
    expect(plan.rows).toHaveLength(12)
    expect(plan.payoffDate).toBe('2027-11-15')
    expect(plan.payoffDueDate).toBe('2027-11-15')
    expect(plan.unneeded).toBe(0)
    expect(plan.capped).toBe(false)
  })

  it('платіж, менший за відсотки: борг росте, і за 50 років не гаситься', () => {
    const plan = planOf(credit({ amount: 9_000, endDate: null }))!
    expect(plan.growing).toBe(true)
    expect(plan.payoffDate).toBeNull()
    expect(plan.shortfall).toBe('large')
    expect(plan.rows[0]).toMatchObject({ payment: 9_000, interest: 10_000, principal: -1_000, balance: 1_001_000 })
    expect(plan.rows.length).toBeGreaterThan(590)
    expect(plan.rows.length).toBeLessThanOrEqual(601)
  })

  it('борг, погашений уже сплаченим платежем, — закритий кредит', () => {
    const item = credit({ loan: { ...LOAN, balance: 80_000, date: '2026-12-01' } })
    const plan = planOf(item, [payment(item, '2026-12-15')], [], '2026-12-20')!
    expect(plan.rows).toHaveLength(1)
    // Із 88 849 сплачених борг і відсотки забрали 80 800.
    expect(plan.rows[0]).toMatchObject({ payment: 80_800, interest: 800, balance: 0, done: true })
    expect(plan).toMatchObject({ closed: true, debt: 0, left: 0, leftCount: 0, payoffDate: '2026-12-15', payoffDueDate: '2026-12-15', unneeded: 11 })
  })

  it('платіж іншою валютою, ніж кредит, іде плановою сумою', () => {
    const item = credit({ loan: { ...LOAN, date: '2026-12-01' } })
    const ctx = { ...plainContext, rates: [rate('EUR', '2026-01-01', '400')] }
    const paidInEur = payment(item, '2026-12-15', { amount: 22_000, currency: 'EUR', baseAmount: 88_000 })
    const plan = loanPlan(item, buildPlanIndex([item], [], [paidInEur]), ctx, '2026-12-20')!
    expect(plan.rows[0]).toMatchObject({ payment: PAYMENT, done: true })
  })

  it('кредит раз на три місяці: відсотки за квартал', () => {
    const item = credit({ schedule: monthly('2026-12-15', { every: 3 }), endDate: '2027-09-15', amount: 300_000 })
    const plan = planOf(item)!
    // 12% річних — це 3% за квартал.
    expect(plan.rows[0]).toMatchObject({ interest: 30_000, principal: 270_000, balance: 730_000 })
    expect(plan.rows).toHaveLength(4)
  })

  it('нульова ставка: увесь платіж зменшує борг', () => {
    const item = credit({ loan: { ...LOAN, balance: 600_000, rate: '0' }, amount: 100_000, endDate: '2027-05-15' })
    const plan = planOf(item)!
    expect(plan.rows).toHaveLength(6)
    expect(plan.leftInterest).toBe(0)
    expect(plan.payoffDate).toBe('2027-05-15')
    expect(plan.shortfall).toBe('none')
  })

  it('день боргу в майбутньому: графік починається після нього', () => {
    const item = credit({ loan: { ...LOAN, date: '2027-02-01' }, endDate: '2028-01-15' })
    const plan = planOf(item)!
    // Платежі грудня й січня ще чекають оплати, тож теж ідуть у графік: застосунок не знає, що їх не буде.
    expect(plan.rows[0]!.occurrence.dueDate).toBe('2026-12-15')
    expect(plan.debt).toBe(1_000_000)
  })
})
