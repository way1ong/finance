import { describe, expect, it } from 'vitest'
import { setAmountFrom } from './amounts'
import { buildGoalIndex, goalStates } from './goals'
import { FIRST_MONTH } from './month'
import {
  attentionOf,
  buildPlanIndex,
  describeOccurrence,
  groupItems,
  groupOf,
  listOccurrences,
  monthOccurrences,
  needsAttention,
  nextIncome,
  nextOpen,
  openOccurrences,
  planCalendar,
  remainingOf,
  upcoming,
  type PlanContext,
} from './plan'
import { exception, goal, goalEntry, monthly, payment, plainContext as ctx, planItem, rate, tx } from './testkit'

// 5 грудня 2026 — субота.
const today = '2026-12-05'

const rent = planItem('rent', { amount: 290_000, schedule: monthly('2026-01-10') })

describe('раз планового платежу', () => {
  it('очікується, доки його дата не минула', () => {
    const index = buildPlanIndex([rent], [], [])
    const next = describeOccurrence(rent, '2026-12-10', index, ctx, today)
    expect(next).toMatchObject({ status: 'expected', date: '2026-12-10', dueDate: '2026-12-10', amount: 290_000, baseAmount: 290_000 })
    expect(next.moved).toBe(false)
    expect(next.customAmount).toBe(false)
  })

  it('прострочений, коли дата минула, а запису немає', () => {
    const index = buildPlanIndex([rent], [], [])
    expect(describeOccurrence(rent, '2026-11-10', index, ctx, today).status).toBe('overdue')
    // У день платежу він іще не прострочений.
    expect(describeOccurrence(rent, '2026-12-05', index, ctx, today).status).toBe('expected')
  })

  it('сплачений, коли є запис із цим платежем і датою; дата й сума — фактичні', () => {
    const paid = payment(rent, '2026-11-10', { date: '2026-11-12', amount: 295_000, baseAmount: 295_000 })
    const index = buildPlanIndex([rent], [], [paid])
    const done = describeOccurrence(rent, '2026-11-10', index, ctx, today)
    expect(done).toMatchObject({ status: 'paid', date: '2026-11-12', amount: 290_000, baseAmount: 295_000 })
    expect(done.paid).toEqual([paid])
  })

  it('дві оплати одного разу складаються, дата — найраніша', () => {
    const first = payment(rent, '2026-11-10', { date: '2026-11-09', amount: 100_000, baseAmount: 100_000 })
    const second = payment(rent, '2026-11-10', { date: '2026-11-20', amount: 190_000, baseAmount: 190_000 })
    const index = buildPlanIndex([rent], [], [second, first])
    expect(describeOccurrence(rent, '2026-11-10', index, ctx, today)).toMatchObject({ status: 'paid', date: '2026-11-09', baseAmount: 290_000 })
  })

  it('видалений запис оплатою не вважається', () => {
    const index = buildPlanIndex([rent], [], [payment(rent, '2026-11-10', { deleted: true })])
    expect(describeOccurrence(rent, '2026-11-10', index, ctx, today).status).toBe('overdue')
  })

  it('пропущений раз не прострочується', () => {
    const index = buildPlanIndex([rent], [exception('rent', '2026-11-10', { skipped: true })], [])
    expect(describeOccurrence(rent, '2026-11-10', index, ctx, today).status).toBe('skipped')
  })

  it('перенесена дата й сума одного разу беруться з винятку', () => {
    const index = buildPlanIndex([rent], [exception('rent', '2026-12-10', { date: '2026-12-15', amount: 300_000 })], [])
    const moved = describeOccurrence(rent, '2026-12-10', index, ctx, today)
    expect(moved).toMatchObject({ status: 'expected', date: '2026-12-15', dueDate: '2026-12-10', amount: 300_000, moved: true, customAmount: true })
  })

  it('видалений виняток нічого не змінює', () => {
    const index = buildPlanIndex([rent], [exception('rent', '2026-12-10', { date: '2026-12-15', deleted: true })], [])
    expect(describeOccurrence(rent, '2026-12-10', index, ctx, today)).toMatchObject({ date: '2026-12-10', moved: false })
  })

  it('дата на вихідному переноситься на робочий день', () => {
    const before = planItem('salary', { kind: 'income', schedule: monthly('2026-01-05', { weekendShift: 'before' }) })
    const after = planItem('loan', { schedule: monthly('2026-01-05', { weekendShift: 'after' }) })
    const index = buildPlanIndex([before, after], [], [])
    // За розкладом 5 грудня, субота: зарплата приходить у п'ятницю, кредит списують у понеділок.
    expect(describeOccurrence(before, '2026-12-05', index, ctx, today)).toMatchObject({ date: '2026-12-04', status: 'overdue', moved: false })
    expect(describeOccurrence(after, '2026-12-05', index, ctx, today)).toMatchObject({ date: '2026-12-07', status: 'expected', moved: false })
  })

  it('зміна суми не чіпає минулі місяці', () => {
    const raised = { ...rent, amounts: setAmountFrom(rent.amounts, '2026-12', 310_000) }
    const index = buildPlanIndex([raised], [], [])
    expect(describeOccurrence(raised, '2026-10-10', index, ctx, today).amount).toBe(290_000)
    expect(describeOccurrence(raised, '2026-11-10', index, ctx, today).amount).toBe(290_000)
    expect(describeOccurrence(raised, '2026-12-10', index, ctx, today).amount).toBe(310_000)
    expect(describeOccurrence(raised, '2027-03-10', index, ctx, today).amount).toBe(310_000)
  })

  it('сума береться для бюджетного місяця дати за розкладом', () => {
    // Місяць починається з 10-го: платіж 5 грудня належить до бюджетного листопада.
    const shifted: PlanContext = { ...ctx, monthStarts: [{ fromMonth: FIRST_MONTH, day: 10 }] }
    const item = planItem('net', { amounts: [{ fromMonth: FIRST_MONTH, amount: 100 }, { fromMonth: '2026-12', amount: 150 }], schedule: monthly('2026-01-05') })
    const index = buildPlanIndex([item], [], [])
    expect(describeOccurrence(item, '2026-12-05', index, shifted, today).amount).toBe(100)
    expect(describeOccurrence(item, '2027-01-05', index, shifted, today).amount).toBe(150)
  })

  it('платіж в іншій валюті перераховується за курсом на дату; без курсу суми в базовій валюті немає', () => {
    const euro = planItem('hosting', { currency: 'EUR', amount: 1_000, schedule: monthly('2026-01-20') })
    const index = buildPlanIndex([euro], [], [])
    expect(describeOccurrence(euro, '2026-12-20', index, ctx, today).baseAmount).toBeNull()
    const withRates: PlanContext = { ...ctx, rates: [rate('EUR', '2026-01-01', '400'), rate('EUR', '2026-12-10', '410')] }
    expect(describeOccurrence(euro, '2026-12-20', index, withRates, today)).toMatchObject({ amount: 1_000, baseAmount: 4_100 })
    expect(describeOccurrence(euro, '2026-11-20', index, withRates, today).baseAmount).toBe(4_000)
  })
})

describe('рази за проміжок', () => {
  it('місяць показує рази за датою, на якій вони стоять', () => {
    const index = buildPlanIndex([rent], [], [])
    expect(monthOccurrences(index, ctx, '2026-12', today).map((o) => o.dueDate)).toEqual(['2026-12-10'])
    expect(monthOccurrences(index, ctx, '2025-12', today)).toEqual([])
  })

  it('перенесений вихідним раз стоїть у сусідньому місяці', () => {
    // 31 жовтня 2026 — субота: платіж очікується в понеділок 2 листопада.
    const item = planItem('tax', { schedule: monthly('2026-01-31', { weekendShift: 'after' }) })
    const index = buildPlanIndex([item], [], [])
    expect(monthOccurrences(index, ctx, '2026-10', today).map((o) => o.dueDate)).toEqual([])
    expect(monthOccurrences(index, ctx, '2026-11', today).map((o) => [o.dueDate, o.date])).toEqual([
      ['2026-10-31', '2026-11-02'],
      ['2026-11-30', '2026-11-30'],
    ])
  })

  it('раз, перенесений вручну в інший місяць, стоїть там', () => {
    const index = buildPlanIndex([rent], [exception('rent', '2026-12-10', { date: '2027-01-03' })], [])
    expect(monthOccurrences(index, ctx, '2026-12', today)).toEqual([])
    expect(monthOccurrences(index, ctx, '2027-01', today).map((o) => [o.dueDate, o.date])).toEqual([
      ['2026-12-10', '2027-01-03'],
      ['2027-01-10', '2027-01-10'],
    ])
  })

  it('сплачений наперед раз стоїть у місяці оплати', () => {
    const index = buildPlanIndex([rent], [], [payment(rent, '2026-12-10', { date: '2026-11-28' })])
    expect(monthOccurrences(index, ctx, '2026-12', today)).toEqual([])
    expect(monthOccurrences(index, ctx, '2026-11', today).map((o) => [o.dueDate, o.status])).toEqual([
      ['2026-11-10', 'overdue'],
      ['2026-12-10', 'paid'],
    ])
  })

  it('оплата лишається в історії після зміни розкладу, а виняток для зниклої дати — ні', () => {
    const changed = { ...rent, schedule: monthly('2026-01-15') }
    const index = buildPlanIndex(
      [changed],
      [exception('rent', '2026-10-10', { skipped: true })],
      [payment(changed, '2026-11-10', { date: '2026-11-10' })],
    )
    expect(monthOccurrences(index, ctx, '2026-11', today).map((o) => [o.dueDate, o.status])).toEqual([
      ['2026-11-10', 'paid'],
      ['2026-11-15', 'overdue'],
    ])
    expect(monthOccurrences(index, ctx, '2026-10', today).map((o) => [o.dueDate, o.status])).toEqual([['2026-10-15', 'overdue']])
  })

  it('призупинений платіж не очікується, але сплачене лишається', () => {
    const paused = { ...rent, active: false }
    const index = buildPlanIndex([paused], [exception('rent', '2026-12-10', { date: '2026-12-12' })], [payment(paused, '2026-11-10')])
    expect(listOccurrences(index, ctx, '2026-01-01', '2027-12-31', today).map((o) => [o.dueDate, o.status])).toEqual([['2026-11-10', 'paid']])
    expect(openOccurrences(index, ctx, '2027-12-31', today)).toEqual([])
  })

  it('видалений платіж зникає разом зі своїми разами', () => {
    const index = buildPlanIndex([{ ...rent, deleted: true }], [], [payment(rent, '2026-11-10')])
    expect(index.items).toEqual([])
    expect(listOccurrences(index, ctx, '2026-01-01', '2027-12-31', today)).toEqual([])
  })

  it('у один день надходження стоять перед витратами, далі за назвою', () => {
    const a = planItem('b-internet', { name: 'Інтернет' })
    const b = planItem('a-salary', { name: 'Зарплата', kind: 'income' })
    const c = planItem('c-rent', { name: 'Оренда' })
    const index = buildPlanIndex([a, b, c], [], [])
    expect(listOccurrences(index, ctx, '2026-12-10', '2026-12-10', today).map((o) => o.item.name)).toEqual(['Зарплата', 'Інтернет', 'Оренда'])
  })
})

describe('попередження про платежі', () => {
  const soon = planItem('internet', { name: 'Інтернет', schedule: monthly('2026-12-08'), remindDays: 3 })
  const later = planItem('gym', { name: 'Зал', schedule: monthly('2026-12-09'), remindDays: 3 })
  const dueToday = planItem('phone', { name: 'Телефон', schedule: monthly('2026-12-05') })
  const late = planItem('netflix', { name: 'Netflix', schedule: monthly('2026-12-03') })

  it('прострочений, сьогоднішній і близький', () => {
    const index = buildPlanIndex([soon, later, dueToday, late], [], [])
    const at = (item: typeof soon, dueDate: string) => attentionOf(describeOccurrence(item, dueDate, index, ctx, today), today)
    expect(at(late, '2026-12-03')).toEqual({ kind: 'overdue', days: 2 })
    expect(at(dueToday, '2026-12-05')).toEqual({ kind: 'today', days: 0 })
    expect(at(soon, '2026-12-08')).toEqual({ kind: 'soon', days: 3 })
    expect(at(later, '2026-12-09')).toBeNull()
  })

  it('блок «Потребують уваги»: найдавніші зверху, далекі не входять', () => {
    const index = buildPlanIndex([soon, later, dueToday, late], [], [])
    expect(needsAttention(index, ctx, today).map((a) => [a.occurrence.item.name, a.kind, a.days])).toEqual([
      ['Netflix', 'overdue', 2],
      ['Телефон', 'today', 0],
      ['Інтернет', 'soon', 3],
    ])
  })

  it('сплачений і пропущений платежі уваги не потребують', () => {
    const index = buildPlanIndex(
      [soon, dueToday, late],
      [exception('phone', '2026-12-05', { skipped: true })],
      [payment(late, '2026-12-03', { date: '2026-12-04' })],
    )
    expect(needsAttention(index, ctx, today).map((a) => a.occurrence.item.name)).toEqual(['Інтернет'])
  })

  it('прострочені з минулих місяців теж видно, кожен раз окремо', () => {
    const index = buildPlanIndex([rent], [], [payment(rent, '2026-09-10')])
    const paidUntil = { ...rent, startDate: '2026-09-01' }
    const list = needsAttention(buildPlanIndex([paidUntil], [], index.paid.get('rent|2026-09-10')!), ctx, today)
    expect(list.map((a) => [a.occurrence.dueDate, a.kind, a.days])).toEqual([
      ['2026-10-10', 'overdue', 56],
      ['2026-11-10', 'overdue', 25],
    ])
  })

  it('платіж, доданий сьогодні з давньою першою датою, минулих разів не має', () => {
    const old = planItem('old', { schedule: monthly('2020-01-10'), startDate: today })
    const index = buildPlanIndex([old], [], [])
    expect(needsAttention(index, ctx, today)).toEqual([])
    expect(nextOpen(old, index, ctx, today)?.dueDate).toBe('2026-12-10')
  })

  it('перенесений на раніше раз не губиться', () => {
    const fresh = planItem('fresh', { schedule: monthly('2026-12-20'), remindDays: 3 })
    const index = buildPlanIndex([fresh], [exception('fresh', '2026-12-20', { date: '2026-12-06' })], [])
    expect(needsAttention(index, ctx, today).map((a) => [a.occurrence.dueDate, a.kind, a.days])).toEqual([['2026-12-20', 'soon', 1]])
  })

  it('надходження з нагадуванням 0 виділяється лише в день приходу й після нього', () => {
    const salary = planItem('salary', { kind: 'income', schedule: monthly('2026-01-07'), remindDays: 0, startDate: '2026-12-01' })
    const index = buildPlanIndex([salary], [], [])
    expect(needsAttention(index, ctx, '2026-12-05')).toEqual([])
    expect(needsAttention(index, ctx, '2026-12-07').map((a) => a.kind)).toEqual(['today'])
    expect(needsAttention(index, ctx, '2026-12-09').map((a) => [a.kind, a.days])).toEqual([['overdue', 2]])
  })

  it('найближчі 14 днів: без тих, що вже потребують уваги', () => {
    const salary = planItem('salary', { name: 'Зарплата', kind: 'income', schedule: monthly('2026-12-10'), remindDays: 0 })
    const far = planItem('far', { name: 'Далекий', schedule: monthly('2026-12-20') })
    const index = buildPlanIndex([soon, later, late, salary, far], [], [])
    expect(upcoming(index, ctx, today).map((o) => [o.item.name, o.date])).toEqual([
      ['Зал', '2026-12-09'],
      ['Зарплата', '2026-12-10'],
    ])
  })

  it('найближче надходження', () => {
    const adam = planItem('adam', { name: 'Зарплата Адама', kind: 'income', schedule: monthly('2026-01-10') })
    const eve = planItem('eve', { name: 'Зарплата Єви', kind: 'income', schedule: monthly('2026-01-05') })
    const index = buildPlanIndex([rent, adam, eve], [], [payment(eve, '2026-12-05', { date: '2026-12-04' })])
    expect(nextIncome(index, ctx, today)).toMatchObject({ dueDate: '2026-12-10', item: { id: 'adam' } })
    expect(nextIncome(buildPlanIndex([rent], [], []), ctx, today)).toBeNull()
  })

  it('найближчий раз платежу — прострочений, якщо такий є', () => {
    const index = buildPlanIndex([{ ...rent, startDate: '2026-11-01' }], [], [])
    expect(nextOpen(index.items[0]!, index, ctx, today)).toMatchObject({ dueDate: '2026-11-10', status: 'overdue' })
  })
})

describe('список платежів', () => {
  const salary = planItem('s', { name: 'Зарплата', kind: 'income' })
  const insurance = planItem('i', { name: 'Страховка', rhythm: 'periodic', schedule: { unit: 'year', every: 1, anchorDate: '2026-03-14', weekendShift: 'none' } })
  const gift = planItem('g', { name: 'Подарунок', rhythm: 'oneoff', schedule: { unit: 'once', every: 1, anchorDate: '2026-12-24', weekendShift: 'none' } })
  const paused = planItem('p', { name: 'Зал', active: false })

  it('групи: надходження, планові, періодичні, разові, призупинені', () => {
    expect(groupOf(salary)).toBe('income')
    expect(groupOf(rent)).toBe('fixed')
    expect(groupOf(insurance)).toBe('periodic')
    expect(groupOf(gift)).toBe('oneoff')
    expect(groupOf(paused)).toBe('paused')
    expect(groupItems([gift, paused, rent, insurance, salary, { ...rent, id: 'x', deleted: true }]).map((g) => [g.group, g.items.map((i) => i.id)])).toEqual([
      ['income', ['s']],
      ['fixed', ['rent']],
      ['periodic', ['i']],
      ['oneoff', ['g']],
      ['paused', ['p']],
    ])
  })

  it('кредит: скільки платежів і грошей лишилось до останньої дати', () => {
    const loan = planItem('loan', { amount: 85_000, schedule: monthly('2026-01-08'), startDate: '2026-11-01', endDate: '2027-03-08' })
    const index = buildPlanIndex([loan], [exception('loan', '2027-02-08', { skipped: true })], [payment(loan, '2026-11-08')])
    // Лишились грудень, січень і березень: лютий пропущено, листопад сплачено.
    expect(remainingOf(loan, index, ctx, today)).toEqual({ count: 3, amount: 255_000 })
    expect(remainingOf(rent, index, ctx, today)).toBeNull()
  })
})

describe('календар', () => {
  it('суми по місяцях: сплачене фактичною сумою, пропущене не рахується', () => {
    const salary = planItem('salary', { kind: 'income', amount: 600_000, schedule: monthly('2026-01-07') })
    const index = buildPlanIndex(
      [rent, salary],
      [exception('rent', '2027-01-10', { skipped: true })],
      [payment(rent, '2026-11-10', { amount: 300_000, baseAmount: 300_000 }), payment(salary, '2026-11-07')],
    )
    const rows = planCalendar(index, ctx, ['2026-11', '2026-12', '2027-01'], today)
    expect(rows.map(({ month, expense, income, open }) => ({ month, expense, income, open }))).toEqual([
      { month: '2026-11', expense: 300_000, income: 600_000, open: 0 },
      { month: '2026-12', expense: 290_000, income: 600_000, open: 2 },
      { month: '2027-01', expense: 0, income: 600_000, open: 1 },
    ])
  })

  it('місяць із сумою на 30% більшою за середню підсвічується', () => {
    const insurance = planItem('ins', { amount: 400_000, schedule: { unit: 'year', every: 1, anchorDate: '2027-03-14', weekendShift: 'none' } })
    const flat = planItem('flat', { amount: 200_000, schedule: monthly('2026-01-10') })
    const index = buildPlanIndex([insurance, flat], [], [])
    const rows = planCalendar(index, ctx, ['2027-01', '2027-02', '2027-03', '2027-04'], today)
    // Середня (200 + 200 + 600 + 200) ÷ 4 = 300 тисяч; поріг 390 тисяч.
    expect(rows.map((row) => [row.month, row.expense, row.heavy])).toEqual([
      ['2027-01', 200_000, false],
      ['2027-02', 200_000, false],
      ['2027-03', 600_000, true],
      ['2027-04', 200_000, false],
    ])
  })

  it('без платежів нічого не підсвічується', () => {
    expect(planCalendar(buildPlanIndex([], [], []), ctx, ['2027-01'], today)).toEqual([
      { month: '2027-01', expense: 0, income: 0, open: 0, saving: 0, total: 0, heavy: false },
    ])
  })

  it('відкладування у збори додаються до суми місяця, а майбутня витрата збору вдруге не рахується', () => {
    const flat = planItem('flat', { amount: 200_000, schedule: monthly('2026-01-10') })
    const index = buildPlanIndex([flat], [], [])
    // 400 000 до 20 березня: грудень, січень, лютий і березень по 100 000; у грудні 40 000 уже відкладено.
    const trip = goal('trip', { targetAmount: 400_000, targetDate: '2027-03-20' })
    const goals = goalStates(buildGoalIndex([trip], [goalEntry('trip', '2026-12-02', 40_000)], []), ctx.monthStarts, today)
    const rows = planCalendar(index, ctx, ['2026-12', '2027-01', '2027-02', '2027-03', '2027-04'], today, goals)
    expect(rows.map((row) => [row.month, row.expense, row.saving, row.total, row.heavy])).toEqual([
      ['2026-12', 200_000, 100_000, 300_000, false],
      ['2027-01', 200_000, 100_000, 300_000, false],
      ['2027-02', 200_000, 100_000, 300_000, false],
      // Сама покупка на 400 000 стоїть у березні, але вона вже зібрана внесками попередніх місяців.
      ['2027-03', 200_000, 100_000, 300_000, false],
      ['2027-04', 200_000, 0, 200_000, false],
    ])
  })

  it('місяць може стати важким через відкладування у збір', () => {
    const flat = planItem('flat', { amount: 200_000, schedule: monthly('2026-01-10') })
    const index = buildPlanIndex([flat], [], [])
    const months = ['2026-12', '2027-01', '2027-02', '2027-03']
    expect(planCalendar(index, ctx, months, today).some((row) => row.heavy)).toBe(false)
    // Збір до 20 грудня: усі 500 000 треба відкласти цього місяця.
    const goals = goalStates(buildGoalIndex([goal('car', { targetAmount: 500_000, targetDate: '2026-12-20' })], [], []), ctx.monthStarts, today)
    const rows = planCalendar(index, ctx, months, today, goals)
    expect(rows.map((row) => [row.total, row.heavy])).toEqual([
      [700_000, true],
      [200_000, false],
      [200_000, false],
      [200_000, false],
    ])
  })

  it('закритий збір у календар нічого не додає', () => {
    const closed = goal('trip', { targetAmount: 400_000, targetDate: '2027-03-20', closedDate: '2026-12-01' })
    const goals = goalStates(buildGoalIndex([closed], [], []), ctx.monthStarts, today)
    expect(planCalendar(buildPlanIndex([], [], []), ctx, ['2026-12', '2027-01'], today, goals).map((row) => row.total)).toEqual([0, 0])
  })
})

describe('записи без плану', () => {
  it('звичайні записи на план не впливають', () => {
    const index = buildPlanIndex([rent], [], [tx({ date: '2026-11-10', categoryId: rent.categoryId })])
    expect(describeOccurrence(rent, '2026-11-10', index, ctx, today).status).toBe('overdue')
  })
})
