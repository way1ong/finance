import { describe, expect, it } from 'vitest'
import type { Schedule } from './model'
import {
  canSetAside,
  defaultRemindDays,
  firstDate,
  isScheduled,
  itemDates,
  PAYMENTS_MAX,
  paymentDate,
  paymentsCount,
  periodMonths,
  rhythmOf,
  scheduleDates,
  shiftWeekend,
  upcomingDates,
} from './schedule'

const schedule = (unit: Schedule['unit'], anchorDate: string, every = 1): Schedule => ({ unit, every, anchorDate, weekendShift: 'none' })

describe('перенесення з вихідних', () => {
  // 5 грудня 2026 — субота, 6 грудня — неділя.
  it('на п\'ятницю перед', () => {
    expect(shiftWeekend('2026-12-05', 'before')).toBe('2026-12-04')
    expect(shiftWeekend('2026-12-06', 'before')).toBe('2026-12-04')
  })

  it('на понеділок після', () => {
    expect(shiftWeekend('2026-12-05', 'after')).toBe('2026-12-07')
    expect(shiftWeekend('2026-12-06', 'after')).toBe('2026-12-07')
  })

  it('робочий день і «не переносити» лишають дату', () => {
    expect(shiftWeekend('2026-12-04', 'before')).toBe('2026-12-04')
    expect(shiftWeekend('2026-12-07', 'after')).toBe('2026-12-07')
    expect(shiftWeekend('2026-12-05', 'none')).toBe('2026-12-05')
  })

  it('перенесення може перейти в сусідній місяць', () => {
    // 1 серпня 2026 — субота, 31 жовтня 2026 — субота.
    expect(shiftWeekend('2026-08-01', 'before')).toBe('2026-07-31')
    expect(shiftWeekend('2026-10-31', 'after')).toBe('2026-11-02')
  })
})

describe('дати за розкладом', () => {
  it('щомісяця того самого числа', () => {
    expect(scheduleDates(schedule('month', '2026-10-10'), '2026-01-01', '2027-01-31')).toEqual([
      '2026-10-10',
      '2026-11-10',
      '2026-12-10',
      '2027-01-10',
    ])
  })

  it('31-ше число в коротшому місяці — останній день місяця', () => {
    expect(scheduleDates(schedule('month', '2026-01-31'), '2026-01-01', '2026-05-31')).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
    ])
  })

  it('раз на кілька місяців', () => {
    expect(scheduleDates(schedule('month', '2026-02-15', 3), '2026-01-01', '2027-03-01')).toEqual([
      '2026-02-15',
      '2026-05-15',
      '2026-08-15',
      '2026-11-15',
      '2027-02-15',
    ])
  })

  it('щороку; 29 лютого в невисокосний рік — 28-ме', () => {
    expect(scheduleDates(schedule('year', '2024-02-29'), '2024-01-01', '2028-12-31')).toEqual([
      '2024-02-29',
      '2025-02-28',
      '2026-02-28',
      '2027-02-28',
      '2028-02-29',
    ])
    expect(scheduleDates(schedule('year', '2026-03-14', 2), '2026-01-01', '2031-01-01')).toEqual(['2026-03-14', '2028-03-14', '2030-03-14'])
  })

  it('щотижня й раз на два тижні', () => {
    expect(scheduleDates(schedule('week', '2026-12-01'), '2026-12-01', '2026-12-20')).toEqual(['2026-12-01', '2026-12-08', '2026-12-15'])
    expect(scheduleDates(schedule('week', '2026-12-01', 2), '2026-12-10', '2027-01-15')).toEqual(['2026-12-15', '2026-12-29', '2027-01-12'])
  })

  it('один раз', () => {
    const once = schedule('once', '2026-12-24')
    expect(scheduleDates(once, '2026-12-01', '2026-12-31')).toEqual(['2026-12-24'])
    expect(scheduleDates(once, '2026-12-25', '2027-12-31')).toEqual([])
    expect(scheduleDates(once, '2026-01-01', '2026-12-23')).toEqual([])
  })

  it('до першої дати розкладу дат немає', () => {
    expect(scheduleDates(schedule('month', '2026-10-10'), '2026-01-01', '2026-10-09')).toEqual([])
    expect(scheduleDates(schedule('month', '2026-10-10'), '2026-12-31', '2026-12-01')).toEqual([])
  })

  it('вікно посеред розкладу починається з найближчої дати', () => {
    expect(scheduleDates(schedule('month', '2020-01-15'), '2026-12-16', '2027-02-15')).toEqual(['2027-01-15', '2027-02-15'])
    expect(scheduleDates(schedule('month', '2020-01-15'), '2026-12-15', '2026-12-15')).toEqual(['2026-12-15'])
  })

  it('зіпсований крок вважається одиницею', () => {
    for (const every of [0, -3, Number.NaN]) {
      expect(scheduleDates(schedule('month', '2026-10-10', every), '2026-10-01', '2026-12-31')).toHaveLength(3)
    }
    expect(scheduleDates(schedule('month', '2026-10-10', 2.9), '2026-10-01', '2027-02-28')).toEqual(['2026-10-10', '2026-12-10', '2027-02-10'])
  })
})

describe('дати платежу', () => {
  const item = { schedule: schedule('month', '2026-01-10'), startDate: null, endDate: null, active: true }

  it('`startDate` і `endDate` обрізають розклад', () => {
    expect(itemDates({ ...item, startDate: '2026-03-11' }, '2026-01-01', '2026-05-31')).toEqual(['2026-04-10', '2026-05-10'])
    expect(itemDates({ ...item, endDate: '2026-03-10' }, '2026-01-01', '2026-12-31')).toEqual(['2026-01-10', '2026-02-10', '2026-03-10'])
  })

  it('призупинений платіж дат не має', () => {
    expect(itemDates({ ...item, active: false }, '2026-01-01', '2026-12-31')).toEqual([])
  })

  it('перевіряє, чи дата є датою розкладу', () => {
    expect(isScheduled(item, '2026-07-10')).toBe(true)
    expect(isScheduled(item, '2026-07-11')).toBe(false)
    expect(isScheduled(item, '2025-12-10')).toBe(false)
    expect(isScheduled({ ...item, endDate: '2026-06-30' }, '2026-07-10')).toBe(false)
  })

  it('перша дата в плані — не раніша за `startDate`', () => {
    expect(firstDate(item)).toBe('2026-01-10')
    expect(firstDate({ ...item, startDate: '2026-12-05' })).toBe('2026-12-10')
    expect(firstDate({ ...item, active: false })).toBeNull()
    expect(firstDate({ ...item, endDate: '2026-01-05' })).toBeNull()
  })
})

describe('найближчі дати для підказки у формі', () => {
  it('починаються з першої дати, не ранішої за `from`, і вже перенесені з вихідних', () => {
    // 10 січня 2027 — неділя: за правилом «на п'ятницю перед» це 8 січня.
    const monthly: Schedule = { unit: 'month', every: 1, anchorDate: '2026-01-10', weekendShift: 'before' }
    expect(upcomingDates(monthly, null, '2026-12-05', 3)).toEqual(['2026-12-10', '2027-01-08', '2027-02-10'])
    expect(upcomingDates(monthly, null, '2026-12-10', 1)).toEqual(['2026-12-10'])
  })

  it('остання дата обрізає список; разовий платіж у минулому дат не має', () => {
    const monthly = schedule('month', '2026-01-10')
    expect(upcomingDates(monthly, '2027-01-31', '2026-12-05', 3)).toEqual(['2026-12-10', '2027-01-10'])
    expect(upcomingDates(monthly, '2026-11-30', '2026-12-05', 3)).toEqual([])
    expect(upcomingDates(schedule('once', '2026-12-21'), null, '2026-12-05', 3)).toEqual(['2026-12-21'])
    expect(upcomingDates(schedule('once', '2026-11-21'), null, '2026-12-05', 3)).toEqual([])
    expect(upcomingDates(schedule('year', '2024-03-14', 3), null, '2026-12-05', 2)).toEqual(['2027-03-14', '2030-03-14'])
    expect(upcomingDates(monthly, null, '2026-12-05', 0)).toEqual([])
  })
})

describe('кількість платежів', () => {
  it('дата платежу з номером — остання дата кредиту на стільки платежів', () => {
    const monthly = schedule('month', '2027-01-10')
    expect(paymentDate(monthly, 1)).toBe('2027-01-10')
    expect(paymentDate(monthly, 24)).toBe('2028-12-10')
    expect(paymentDate(schedule('month', '2027-01-31'), 2)).toBe('2027-02-28')
    expect(paymentDate(schedule('month', '2027-01-10', 3), 4)).toBe('2027-10-10')
    expect(paymentDate(schedule('week', '2027-01-04', 2), 3)).toBe('2027-02-01')
    expect(paymentDate(schedule('year', '2027-03-14'), 5)).toBe('2031-03-14')
    expect(paymentDate(monthly, PAYMENTS_MAX)).toBe('2076-12-10')
  })

  it('разовий розклад і число поза межами дати не мають', () => {
    expect(paymentDate(schedule('once', '2027-01-10'), 1)).toBeNull()
    expect(paymentDate(schedule('month', '2027-01-10'), 0)).toBeNull()
    expect(paymentDate(schedule('month', '2027-01-10'), 2.5)).toBeNull()
    expect(paymentDate(schedule('month', '2027-01-10'), PAYMENTS_MAX + 1)).toBeNull()
  })

  it('кількість дат до останньої дати — обернена дія', () => {
    const monthly = schedule('month', '2027-01-10')
    expect(paymentsCount(monthly, '2028-12-10')).toBe(24)
    expect(paymentsCount(monthly, '2028-12-09')).toBe(23)
    expect(paymentsCount(monthly, '2027-01-09')).toBe(0)
    expect(paymentsCount(monthly, null)).toBeNull()
    expect(paymentsCount(schedule('once', '2027-01-10'), '2027-01-10')).toBeNull()
    expect(paymentsCount(schedule('week', '2027-01-04'), '2060-01-01')).toBeNull()
    for (const count of [1, 7, 60, PAYMENTS_MAX]) {
      for (const unit of ['week', 'month', 'year'] as const) {
        const rule = schedule(unit, '2027-01-31', 2)
        expect(paymentsCount(rule, paymentDate(rule, count))).toBe(count)
      }
    }
  })
})

describe('ритм і період', () => {
  it('період у місяцях є лише в місячного й річного розкладу', () => {
    expect(periodMonths(schedule('month', '2026-01-01', 3))).toBe(3)
    expect(periodMonths(schedule('year', '2026-01-01'))).toBe(12)
    expect(periodMonths(schedule('year', '2026-01-01', 2))).toBe(24)
    expect(periodMonths(schedule('week', '2026-01-01'))).toBeNull()
    expect(periodMonths(schedule('once', '2026-01-01'))).toBeNull()
  })

  it('ритм випливає з розкладу', () => {
    expect(rhythmOf(schedule('month', '2026-01-01'))).toBe('fixed')
    expect(rhythmOf(schedule('week', '2026-01-01', 2))).toBe('fixed')
    expect(rhythmOf(schedule('month', '2026-01-01', 2))).toBe('periodic')
    expect(rhythmOf(schedule('year', '2026-01-01'))).toBe('periodic')
    expect(rhythmOf(schedule('once', '2026-01-01'))).toBe('oneoff')
  })

  it('нагадування: 3 дні, для періодичних 7, для надходжень 0', () => {
    expect(defaultRemindDays('expense', 'fixed')).toBe(3)
    expect(defaultRemindDays('expense', 'oneoff')).toBe(3)
    expect(defaultRemindDays('expense', 'periodic')).toBe(7)
    expect(defaultRemindDays('income', 'fixed')).toBe(0)
  })

  it('відкладати можна лише на періодичну витрату', () => {
    expect(canSetAside('expense', schedule('year', '2026-01-01'))).toBe(true)
    expect(canSetAside('expense', schedule('month', '2026-01-01'))).toBe(false)
    expect(canSetAside('income', schedule('year', '2026-01-01'))).toBe(false)
  })
})
