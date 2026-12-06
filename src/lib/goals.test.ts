import { describe, expect, it } from 'vitest'
import {
  buildGoalIndex,
  goalAttention,
  goalMonthLines,
  goalMoves,
  goalPurchaseMonth,
  goalSavedAtEnd,
  goalSavingIn,
  goalState,
  goalStates,
  goalsMonth,
  goalsSaved,
  goalsToSave,
} from './goals'
import type { GoalEntry, Transaction } from './model'
import { DEFAULT_MONTH_STARTS, FIRST_MONTH } from './month'
import { goal, goalEntry, tx } from './testkit'

const starts = DEFAULT_MONTH_STARTS
/** Подорож 600 000 до 10 червня: приклад зі специфікації. */
const trip = goal('trip')
const state = (today: string, entries: GoalEntry[] = [], transactions: Transaction[] = [], g = trip) =>
  goalState(g, buildGoalIndex([g], entries, transactions), starts, today)
const tickets = (date: string, amount: number, over: Partial<Transaction> = {}) =>
  tx({ date, amount, categoryId: 'preset.expense.leisure', rhythm: 'oneoff', goalId: 'trip', ...over })

describe('збір: приклад зі специфікації', () => {
  it('600 000 на шість місяців — мінімум 100 000', () => {
    const s = state('2027-01-15')
    expect(s).toMatchObject({
      closed: false,
      saved: 0,
      spent: 0,
      toSpend: 600_000,
      toCollect: 600_000,
      progress: 0,
      targetMonth: '2027-06',
      monthsLeft: 6,
      late: false,
      minimum: 100_000,
      collectedThisMonth: 0,
      toSaveNow: 100_000,
    })
    expect(s.schedule).toEqual([
      { month: '2027-01', amount: 100_000 },
      { month: '2027-02', amount: 100_000 },
      { month: '2027-03', amount: 100_000 },
      { month: '2027-04', amount: 100_000 },
      { month: '2027-05', amount: 100_000 },
      { month: '2027-06', amount: 100_000 },
    ])
  })

  it('у січні відкладено 200 000: цього місяця більше не треба, з лютого мінімум 80 000', () => {
    const entries = [goalEntry('trip', '2027-01-20', 200_000)]
    const january = state('2027-01-25', entries)
    expect(january).toMatchObject({ saved: 200_000, toCollect: 400_000, minimum: 100_000, collectedThisMonth: 200_000, toSaveNow: 0 })
    expect(january.progress).toBeCloseTo(1 / 3)
    expect(january.schedule.map((step) => step.amount)).toEqual([0, 80_000, 80_000, 80_000, 80_000, 80_000])
    const february = state('2027-02-10', entries)
    expect(february).toMatchObject({ monthsLeft: 5, minimum: 80_000, collectedThisMonth: 0, toSaveNow: 80_000 })
  })

  it('у лютому не відкладено нічого: з березня мінімум 100 000', () => {
    const march = state('2027-03-05', [goalEntry('trip', '2027-01-20', 200_000)])
    expect(march).toMatchObject({ monthsLeft: 4, toCollect: 400_000, minimum: 100_000, toSaveNow: 100_000 })
    expect(march.schedule.map((step) => step.amount)).toEqual([100_000, 100_000, 100_000, 100_000])
  })

  it('квитки на 150 000 зі збору: відкладеного лишилось 50 000, у плані решта 450 000, мінімум не змінився', () => {
    const march = state('2027-03-20', [goalEntry('trip', '2027-01-20', 200_000)], [tickets('2027-03-12', 150_000)])
    expect(march).toMatchObject({
      saved: 50_000,
      spent: 150_000,
      toSpend: 450_000,
      toCollect: 400_000,
      minimum: 100_000,
      collectedThisMonth: 0,
      toSaveNow: 100_000,
    })
    // Поступ теж не змінився: третина суми вже зібрана або витрачена.
    expect(march.progress).toBeCloseTo(1 / 3)
  })
})

describe('збір: відкладене', () => {
  it('«Забрати» зменшує відкладене, але не нижче нуля', () => {
    const entries = [goalEntry('trip', '2027-01-05', 120_000), goalEntry('trip', '2027-01-08', -50_000)]
    expect(state('2027-01-15', entries)).toMatchObject({ saved: 70_000, toCollect: 530_000, collectedThisMonth: 70_000, toSaveNow: 30_000 })
    const over = [...entries, goalEntry('trip', '2027-01-09', -500_000)]
    expect(state('2027-01-15', over)).toMatchObject({ saved: 0, toCollect: 600_000, toSaveNow: 100_000 })
  })

  it('забране цього місяця треба відкласти знову: «ще відкласти» більше за мінімум', () => {
    const entries = [goalEntry('trip', '2027-01-20', 200_000), goalEntry('trip', '2027-02-03', -50_000)]
    // На початок лютого лишалось 400 000 на п'ять місяців: мінімум 80 000, а забрано ще 50 000.
    expect(state('2027-02-10', entries)).toMatchObject({ minimum: 80_000, collectedThisMonth: -50_000, toSaveNow: 130_000 })
  })

  it('витрата, більша за відкладене: решту сплачено з вільних грошей, і збирати лишилось менше', () => {
    const s = state('2027-01-25', [goalEntry('trip', '2027-01-05', 100_000)], [tickets('2027-01-10', 250_000)])
    expect(s).toMatchObject({ saved: 0, spent: 250_000, toSpend: 350_000, toCollect: 350_000, collectedThisMonth: 250_000, toSaveNow: 0 })
  })

  it('того самого дня спершу внесок, потім витрата, хоч у якому порядку їх внесено', () => {
    const expense = tickets('2027-01-10', 100_000, { createdAt: '2027-01-10T07:00:00.000Z' })
    const entry = goalEntry('trip', '2027-01-10', 100_000, { createdAt: '2027-01-10T19:00:00.000Z' })
    const index = buildGoalIndex([trip], [entry], [expense])
    expect(goalMoves('trip', index).map((move) => move.delta)).toEqual([100_000, -100_000])
    expect(goalState(trip, index, starts, '2027-01-15')).toMatchObject({ saved: 0, spent: 100_000, toCollect: 500_000 })
  })

  it('усе витрачено: збирати й відкладати більше нема чого', () => {
    const s = state('2027-05-01', [goalEntry('trip', '2027-01-20', 600_000)], [tickets('2027-04-12', 640_000)])
    expect(s).toMatchObject({ saved: 0, spent: 640_000, toSpend: 0, toCollect: 0, progress: 1, minimum: 0, toSaveNow: 0, schedule: [] })
    expect(goalPurchaseMonth(s, '2027-05')).toBeNull()
  })

  it('видалені внески й записи, чужі збори, надходження й видалений збір не рахуються', () => {
    const other = goal('other')
    const gone = goal('gone', { deleted: true })
    const index = buildGoalIndex(
      [trip, other, gone],
      [
        goalEntry('trip', '2027-01-05', 10_000),
        goalEntry('trip', '2027-01-06', 99_000, { deleted: true }),
        goalEntry('other', '2027-01-06', 7_000),
        goalEntry('gone', '2027-01-06', 5_000),
        goalEntry('missing', '2027-01-06', 5_000),
      ],
      [
        tickets('2027-01-07', 3_000),
        tickets('2027-01-07', 50_000, { deleted: true }),
        tickets('2027-01-07', 60_000, { kind: 'income' }),
        tickets('2027-01-07', 70_000, { goalId: null }),
        tickets('2027-01-07', 80_000, { goalId: 'gone' }),
      ],
    )
    expect(index.goals.map((g) => g.id)).toEqual(['trip', 'other'])
    expect(goalState(trip, index, starts, '2027-01-15')).toMatchObject({ saved: 7_000, spent: 3_000 })
    expect(goalsSaved(goalStates(index, starts, '2027-01-15'))).toBe(14_000)
  })

  it('закритий збір: відкладеного немає, у плані його немає; відкритий знову повертає внески', () => {
    const entries = [goalEntry('trip', '2027-01-20', 200_000)]
    const closed = state('2027-02-10', entries, [tickets('2027-02-01', 30_000)], goal('trip', { closedDate: '2027-02-05' }))
    expect(closed).toMatchObject({ closed: true, saved: 0, spent: 30_000, toSpend: 0, toCollect: 0, toSaveNow: 0, late: false, schedule: [] })
    expect(goalPurchaseMonth(closed, '2027-02')).toBeNull()
    expect(goalSavingIn(closed, '2027-02', '2027-02')).toBe(0)
    expect(goalSavedAtEnd(closed, '2027-02', '2027-03')).toBe(0)
    expect(state('2027-02-10', entries, [tickets('2027-02-01', 30_000)])).toMatchObject({ closed: false, saved: 170_000 })
  })
})

describe('збір: місяці й дата', () => {
  it('мінімум округлюється вгору, останній місяць забирає залишок від округлення', () => {
    const s = state('2027-04-02', [], [], goal('trip', { targetAmount: 100 }))
    expect(s).toMatchObject({ monthsLeft: 3, minimum: 34, toSaveNow: 34 })
    expect(s.schedule.map((step) => step.amount)).toEqual([34, 33, 33])
  })

  it('місяць дати збору: лишився один місяць, відкласти треба все', () => {
    const s = state('2027-06-02', [goalEntry('trip', '2027-01-20', 200_000)])
    expect(s).toMatchObject({ monthsLeft: 1, minimum: 400_000, toSaveNow: 400_000, late: false, pastDate: false })
    expect(s.schedule).toEqual([{ month: '2027-06', amount: 400_000 }])
    // У день збору він іще не прострочений.
    expect(state('2027-06-10', [goalEntry('trip', '2027-01-20', 200_000)])).toMatchObject({ monthsLeft: 1, late: false })
  })

  it('дата минула, а зібрано не все: уся решта стає сумою «ще відкласти»', () => {
    const entries = [goalEntry('trip', '2027-01-20', 200_000)]
    const sameMonth = state('2027-06-11', entries)
    expect(sameMonth).toMatchObject({ monthsLeft: 0, late: true, pastDate: true, minimum: 400_000, toSaveNow: 400_000 })
    const later = state('2027-08-03', entries)
    expect(later).toMatchObject({ monthsLeft: 0, late: true, toSaveNow: 400_000 })
    expect(later.schedule).toEqual([{ month: '2027-08', amount: 400_000 }])
    // Витрата чекає в поточному місяці, як прострочений платіж.
    expect(goalPurchaseMonth(later, '2027-08')).toBe('2027-08')
  })

  it('дата минула, усе зібрано, але ще не витрачено: збір не відстає, витрата чекає', () => {
    const s = state('2027-06-20', [goalEntry('trip', '2027-01-20', 600_000)])
    expect(s).toMatchObject({ late: false, pastDate: true, toCollect: 0, toSpend: 600_000, toSaveNow: 0 })
    expect(goalAttention(s, starts, '2027-06-20')).toBeNull()
  })

  it('місяці рахуються бюджетні: з 10-го числа 5 лютого — це ще січень', () => {
    const tenth = [{ fromMonth: FIRST_MONTH, day: 10 }]
    // Дата збору 10 червня — перший день бюджетного червня; сьогодні бюджетний січень.
    const s = goalState(trip, buildGoalIndex([trip], [], []), tenth, '2027-02-05')
    expect(s).toMatchObject({ targetMonth: '2027-06', monthsLeft: 6, minimum: 100_000 })
    // Внесок 3 лютого зроблено ще в бюджетному січні.
    const withEntry = goalState(trip, buildGoalIndex([trip], [goalEntry('trip', '2027-02-03', 40_000)], []), tenth, '2027-02-05')
    expect(withEntry).toMatchObject({ collectedThisMonth: 40_000, toSaveNow: 60_000 })
    expect(goalState(trip, buildGoalIndex([trip], [goalEntry('trip', '2027-02-03', 40_000)], []), tenth, '2027-02-10')).toMatchObject({
      monthsLeft: 5,
      collectedThisMonth: 0,
      minimum: 112_000,
    })
  })
})

describe('збори: порядок і попередження', () => {
  it('чинні за датою, закриті наприкінці', () => {
    const index = buildGoalIndex(
      [
        goal('later', { targetDate: '2027-09-01' }),
        goal('closed', { targetDate: '2027-03-01', closedDate: '2027-01-10' }),
        goal('sooner', { targetDate: '2027-04-01' }),
      ],
      [],
      [],
    )
    expect(goalStates(index, starts, '2027-01-15').map((s) => s.goal.id)).toEqual(['sooner', 'later', 'closed'])
  })

  it('останні три дні місяця збір із невідкладеним мінімумом виділяється', () => {
    const waiting = state('2027-01-28')
    expect(goalAttention(waiting, starts, '2027-01-28')).toBeNull()
    expect(goalAttention(state('2027-01-29'), starts, '2027-01-29')).toBe('soon')
    expect(goalAttention(state('2027-01-31'), starts, '2027-01-31')).toBe('soon')
    // Мінімум відкладено: виділяти нема чого.
    const done = state('2027-01-31', [goalEntry('trip', '2027-01-20', 100_000)])
    expect(goalAttention(done, starts, '2027-01-31')).toBeNull()
    expect(goalAttention(state('2027-07-02'), starts, '2027-07-02')).toBe('late')
    expect(goalsToSave([waiting, done]).map((s) => s.toSaveNow)).toEqual([100_000])
  })
})

describe('збори в плані й прогнозі', () => {
  const entries = [goalEntry('trip', '2027-01-20', 200_000)]

  it('відкладування по місяцях: у поточному — уже зібране й те, що ще треба', () => {
    const january = state('2027-01-25', entries)
    expect(goalSavingIn(january, '2027-01', '2027-01')).toBe(200_000)
    expect(goalSavingIn(january, '2027-01', '2027-02')).toBe(80_000)
    expect(goalSavingIn(january, '2027-01', '2027-06')).toBe(80_000)
    expect(goalSavingIn(january, '2027-01', '2027-07')).toBe(0)
    const february = state('2027-02-10', [...entries, goalEntry('trip', '2027-02-02', 30_000)])
    // Мінімум лютого 80 000: 30 000 уже відкладено, ще 50 000.
    expect(goalSavingIn(february, '2027-02', '2027-02')).toBe(80_000)
  })

  it('покупка стоїть у місяці дати збору й забирає відкладене', () => {
    const march = state('2027-03-05', entries)
    expect(goalPurchaseMonth(march, '2027-03')).toBe('2027-06')
    expect(goalSavedAtEnd(march, '2027-03', '2027-02')).toBe(0)
    expect(goalSavedAtEnd(march, '2027-03', '2027-03')).toBe(300_000)
    expect(goalSavedAtEnd(march, '2027-03', '2027-05')).toBe(500_000)
    expect(goalSavedAtEnd(march, '2027-03', '2027-06')).toBe(0)
    expect(goalSavedAtEnd(march, '2027-03', '2027-09')).toBe(0)
  })

  it('відкладено більше за суму збору: зайве лишається у зборі й після покупки', () => {
    const s = state('2027-03-05', [goalEntry('trip', '2027-01-20', 650_000)])
    expect(s).toMatchObject({ saved: 650_000, toCollect: 0, toSaveNow: 0, schedule: [] })
    expect(goalSavedAtEnd(s, '2027-03', '2027-05')).toBe(650_000)
    expect(goalSavedAtEnd(s, '2027-03', '2027-06')).toBe(50_000)
  })

  it('усі збори в одному місяці', () => {
    const car = goal('car', { targetAmount: 300_000, targetDate: '2027-04-20' })
    const index = buildGoalIndex([trip, car], entries, [])
    const states = goalStates(index, starts, '2027-03-05')
    // Подорож: 400 000 на чотири місяці; авто: 300 000 на два.
    expect(goalsMonth(states, '2027-03', '2027-03')).toEqual({ saving: 250_000, purchases: 0, savedAtEnd: 450_000 })
    expect(goalsMonth(states, '2027-03', '2027-04')).toEqual({ saving: 250_000, purchases: 300_000, savedAtEnd: 400_000 })
    expect(goalsMonth(states, '2027-03', '2027-06')).toEqual({ saving: 100_000, purchases: 600_000, savedAtEnd: 0 })
    expect(goalsMonth(states, '2027-03', '2027-07')).toEqual({ saving: 0, purchases: 0, savedAtEnd: 0 })
  })

  it('рядки зборів у плані місяця: відкладування й майбутня витрата', () => {
    const car = goal('car', { targetAmount: 300_000, targetDate: '2027-04-20' })
    const states = goalStates(buildGoalIndex([trip, car], entries, []), starts, '2027-03-05')
    const lines = (month: string) =>
      goalMonthLines(states, '2027-03', month).map((line) => [line.state.goal.id, line.saving, line.toSave, line.collected, line.purchase])
    // Минулі місяці порожні: там є лише історія самого збору.
    expect(lines('2027-02')).toEqual([])
    expect(lines('2027-03')).toEqual([
      ['car', true, 150_000, 0, 0],
      ['trip', true, 100_000, 0, 0],
    ])
    expect(lines('2027-04')).toEqual([
      ['car', true, 150_000, null, 300_000],
      ['trip', true, 100_000, null, 0],
    ])
    expect(lines('2027-05')).toEqual([['trip', true, 100_000, null, 0]])
    expect(lines('2027-06')).toEqual([['trip', true, 100_000, null, 600_000]])
    expect(lines('2027-07')).toEqual([])
  })

  it('у поточному місяці рядок лишається й після відкладеного мінімуму', () => {
    const january = state('2027-01-25', entries)
    expect(goalMonthLines([january], '2027-01', '2027-01')).toEqual([{ state: january, saving: true, toSave: 0, collected: 200_000, purchase: 0 }])
    const february = state('2027-02-10', [...entries, goalEntry('trip', '2027-02-02', 30_000)])
    expect(goalMonthLines([february], '2027-02', '2027-02')[0]).toMatchObject({ saving: true, toSave: 50_000, collected: 30_000 })
    // Забране з початку місяця «зібраним» не стає.
    const taken = state('2027-02-10', [...entries, goalEntry('trip', '2027-02-03', -50_000)])
    expect(goalMonthLines([taken], '2027-02', '2027-02')[0]).toMatchObject({ toSave: 130_000, collected: 0 })
  })

  it('зібраний збір має в плані лише витрату; збір із минулою датою чекає в поточному місяці', () => {
    const full = state('2027-03-05', [goalEntry('trip', '2027-01-20', 600_000)])
    expect(goalMonthLines([full], '2027-03', '2027-03')).toEqual([])
    expect(goalMonthLines([full], '2027-03', '2027-06')).toEqual([{ state: full, saving: false, toSave: 0, collected: null, purchase: 600_000 }])
    const late = state('2027-08-03', entries)
    expect(goalMonthLines([late], '2027-08', '2027-08')).toEqual([{ state: late, saving: true, toSave: 400_000, collected: 0, purchase: 600_000 }])
    expect(goalMonthLines([late], '2027-08', '2027-09')).toEqual([])
    const closed = state('2027-02-10', entries, [], goal('trip', { closedDate: '2027-02-05' }))
    expect(goalMonthLines([closed], '2027-02', '2027-02')).toEqual([])
  })
})
