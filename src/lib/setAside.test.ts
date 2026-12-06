import { describe, expect, it } from 'vitest'
import { FIRST_MONTH } from './month'
import { buildPlanIndex, type PlanContext } from './plan'
import { setAsideAtEnd, setAsideFor, setAsideLines, setAsideTotal } from './setAside'
import { exception, payment, plainContext as ctx, planItem } from './testkit'

const yearly = (anchorDate: string, every = 1) => ({ unit: 'year' as const, every, anchorDate, weekendShift: 'none' as const })

describe('скільки має бути відкладено', () => {
  it('страховка 240 на рік дає 180 відкладеного за три місяці до сплати', () => {
    expect(setAsideFor(240, 12, 3)).toBe(180)
  })

  it('росте рівними частками й доходить до всієї суми в місяці платежу', () => {
    expect(setAsideFor(240, 12, 12)).toBe(0)
    expect(setAsideFor(240, 12, 11)).toBe(20)
    expect(setAsideFor(240, 12, 1)).toBe(220)
    expect(setAsideFor(240, 12, 0)).toBe(240)
  })

  it('не виходить за межі від нуля до всієї суми', () => {
    expect(setAsideFor(240, 12, 30)).toBe(0)
    expect(setAsideFor(240, 12, -2)).toBe(240)
    expect(setAsideFor(0, 12, 3)).toBe(0)
    expect(setAsideFor(240, 0, 3)).toBe(0)
  })

  it('округлює до мінімальної одиниці', () => {
    expect(setAsideFor(100, 3, 2)).toBe(33)
    expect(setAsideFor(100, 3, 1)).toBe(67)
  })
})

describe('відкладено на платежі', () => {
  const insurance = planItem('insurance', {
    name: 'Страховка авто',
    amount: 118_000,
    rhythm: 'periodic',
    schedule: yearly('2026-03-14'),
    setAside: true,
    startDate: '2026-03-15',
  })

  it('за три місяці до сплати відкладено дев\'ять дванадцятих', () => {
    const index = buildPlanIndex([insurance], [], [])
    const lines = setAsideLines(index, ctx, '2026-12-05')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ period: 12, amount: 88_500, share: 9_833 })
    expect(lines[0]!.next?.dueDate).toBe('2027-03-14')
    expect(setAsideTotal(lines)).toBe(88_500)
  })

  it('частка додається з початком кожного бюджетного місяця', () => {
    const index = buildPlanIndex([insurance], [], [])
    const amountOn = (today: string) => setAsideTotal(setAsideLines(index, ctx, today))
    expect(amountOn('2026-04-01')).toBe(9_833)
    expect(amountOn('2026-12-31')).toBe(88_500)
    expect(amountOn('2027-01-01')).toBe(98_333)
    expect(amountOn('2027-03-01')).toBe(118_000)
    expect(amountOn('2027-03-14')).toBe(118_000)
  })

  it('після сплати відлік починається знову', () => {
    const paid = payment(insurance, '2027-03-14', { date: '2027-03-12' })
    const index = buildPlanIndex([insurance], [], [paid])
    const lines = setAsideLines(index, ctx, '2027-03-20')
    // Наступний раз — у березні 2028-го, до нього 12 місяців: ще нічого не відкладено.
    expect(lines[0]).toMatchObject({ amount: 0 })
    expect(lines[0]!.next?.dueDate).toBe('2028-03-14')
    expect(setAsideTotal(setAsideLines(index, ctx, '2027-04-02'))).toBe(9_833)
  })

  it('прострочений платіж лишається відкладеним повністю, а наступний уже набирається', () => {
    const index = buildPlanIndex([insurance], [], [])
    // Квітень 2027-го: березневий платіж не сплачено, до березня 2028-го лишилось 11 місяців.
    expect(setAsideTotal(setAsideLines(index, ctx, '2027-04-10'))).toBe(118_000 + 9_833)
  })

  it('пропущений раз нічого не відкладає', () => {
    const index = buildPlanIndex([insurance], [exception('insurance', '2027-03-14', { skipped: true })], [])
    const lines = setAsideLines(index, ctx, '2026-12-05')
    expect(lines[0]).toMatchObject({ amount: 0 })
    expect(lines[0]!.next?.dueDate).toBe('2028-03-14')
  })

  it('сума одного разу з винятку змінює й відкладене', () => {
    const index = buildPlanIndex([insurance], [exception('insurance', '2027-03-14', { amount: 240_000 })], [])
    expect(setAsideTotal(setAsideLines(index, ctx, '2026-12-05'))).toBe(180_000)
  })

  it('платіж раз на пів року має період шість місяців', () => {
    const vet = planItem('vet', { amount: 60_000, rhythm: 'periodic', schedule: { unit: 'month', every: 6, anchorDate: '2026-08-20', weekendShift: 'none' }, setAside: true, startDate: '2026-08-21' })
    const index = buildPlanIndex([vet], [], [])
    // Наступний раз — 20 лютого 2027-го; у грудні до нього два місяці: 60 000 × 4 ÷ 6.
    expect(setAsideLines(index, ctx, '2026-12-05')[0]).toMatchObject({ period: 6, amount: 40_000, share: 10_000 })
  })

  it('не відкладається: вимкнено, щомісячний, надходження, призупинений', () => {
    const off = { ...insurance, id: 'off', setAside: false }
    const monthlyItem = planItem('m', { setAside: true })
    const income = planItem('bonus', { kind: 'income', rhythm: 'periodic', schedule: yearly('2026-12-20'), setAside: true })
    const paused = { ...insurance, id: 'paused', active: false }
    const index = buildPlanIndex([off, monthlyItem, income, paused], [], [])
    expect(setAsideLines(index, ctx, '2026-12-05')).toEqual([])
  })

  it('місяці рахуються бюджетні', () => {
    // Бюджетний місяць із 10-го: 5 грудня — ще бюджетний листопад, а 14 березня — бюджетний березень.
    const shifted: PlanContext = { ...ctx, monthStarts: [{ fromMonth: FIRST_MONTH, day: 10 }] }
    const index = buildPlanIndex([insurance], [], [])
    expect(setAsideTotal(setAsideLines(index, shifted, '2026-12-05'))).toBe(78_667)
    expect(setAsideTotal(setAsideLines(index, shifted, '2026-12-10'))).toBe(88_500)
  })

  it('кілька платежів: найближчий зверху', () => {
    const tax = planItem('tax', { name: 'Податок', amount: 60_000, rhythm: 'periodic', schedule: yearly('2026-01-20'), setAside: true, startDate: '2026-01-21' })
    const index = buildPlanIndex([insurance, tax], [], [])
    const lines = setAsideLines(index, ctx, '2026-12-05')
    expect(lines.map((line) => [line.item.name, line.amount])).toEqual([
      ['Податок', 55_000],
      ['Страховка авто', 88_500],
    ])
    expect(setAsideTotal(lines)).toBe(143_500)
  })
})

describe('відкладено на платежі на кінець місяця', () => {
  const insurance = planItem('insurance', {
    name: 'Страховка авто',
    amount: 118_000,
    rhythm: 'periodic',
    schedule: yearly('2026-03-14'),
    setAside: true,
    startDate: '2026-03-15',
  })
  const today = '2026-12-05'

  it('частки ростуть щомісяця, а в місяці платежу відкладене йде на сплату', () => {
    const index = buildPlanIndex([insurance], [], [])
    const atEnd = (month: string) => setAsideAtEnd(index, ctx, month, today)
    // Кінець поточного місяця: стільки ж, скільки сьогодні.
    expect(atEnd('2026-12')).toBe(setAsideTotal(setAsideLines(index, ctx, today)))
    expect(atEnd('2026-12')).toBe(88_500)
    expect(atEnd('2027-01')).toBe(98_333)
    expect(atEnd('2027-02')).toBe(108_167)
    // У березні платіж сплачено; до наступного 12 місяців, тож відкладеного ще немає.
    expect(atEnd('2027-03')).toBe(0)
    expect(atEnd('2027-04')).toBe(9_833)
    expect(atEnd('2028-02')).toBe(108_167)
  })

  it('те, що чекає оплати до кінця місяця, вважається сплаченим', () => {
    const index = buildPlanIndex([insurance], [], [])
    // Квітень 2027-го, березневий платіж прострочено: сьогодні він відкладений повністю, на кінець місяця — вже ні.
    expect(setAsideTotal(setAsideLines(index, ctx, '2027-04-10'))).toBe(118_000 + 9_833)
    expect(setAsideAtEnd(index, ctx, '2027-04', '2027-04-10')).toBe(9_833)
    // Березень, до платежу ще тиждень: сьогодні відкладено всю суму, на кінець місяця її сплачено.
    expect(setAsideTotal(setAsideLines(index, ctx, '2027-03-07'))).toBe(118_000)
    expect(setAsideAtEnd(index, ctx, '2027-03', '2027-03-07')).toBe(0)
  })

  it('пропущений і сплачений наперед раз нічого не відкладають', () => {
    const skipped = buildPlanIndex([insurance], [exception('insurance', '2027-03-14', { skipped: true })], [])
    expect(setAsideAtEnd(skipped, ctx, '2026-12', today)).toBe(0)
    const paidAhead = buildPlanIndex([insurance], [], [payment(insurance, '2027-03-14', { date: '2026-12-01' })])
    expect(setAsideAtEnd(paidAhead, ctx, '2026-12', today)).toBe(0)
    // Після пропуску чи ранньої сплати відлік іде до наступного разу, у березні 2028-го.
    expect(setAsideAtEnd(paidAhead, ctx, '2027-04', today)).toBe(9_833)
  })

  it('кілька платежів складаються; вимкнені, призупинені й щомісячні не рахуються', () => {
    const tax = planItem('tax', { name: 'Податок', amount: 60_000, rhythm: 'periodic', schedule: yearly('2026-01-20'), setAside: true, startDate: '2026-01-21' })
    const off = { ...insurance, id: 'off', setAside: false }
    const paused = { ...insurance, id: 'paused', active: false }
    const monthlyItem = planItem('m', { setAside: true })
    const index = buildPlanIndex([insurance, tax, off, paused, monthlyItem], [], [])
    // Грудень: страховка 88 500 і податок 55 000; у січні податок сплачено, страховка росте.
    expect(setAsideAtEnd(index, ctx, '2026-12', today)).toBe(143_500)
    expect(setAsideAtEnd(index, ctx, '2027-01', today)).toBe(98_333)
    expect(setAsideAtEnd(index, ctx, '2027-02', today)).toBe(108_167 + 5_000)
  })

  it('місяці рахуються бюджетні', () => {
    // Бюджетний місяць із 10-го: бюджетний листопад закінчується 9 грудня.
    const shifted: PlanContext = { ...ctx, monthStarts: [{ fromMonth: FIRST_MONTH, day: 10 }] }
    const index = buildPlanIndex([insurance], [], [])
    expect(setAsideAtEnd(index, shifted, '2026-11', today)).toBe(78_667)
    expect(setAsideAtEnd(index, shifted, '2026-12', today)).toBe(88_500)
  })
})
