import { addDays, daysInMonth, diffDays, parseIso, toIso, weekdayOf, type IsoDate } from './date'
import type { Kind, PlanItem, Rhythm, Schedule, WeekendShift } from './model'

/**
 * Розклад планового платежу: дати обчислюються з першої дати (`anchorDate`) і кроку
 * й ніде не зберігаються. Дата за розкладом — ключ разу (`dueDate`); на суботу чи неділю
 * вона може випасти, а на яку дату платіж тоді очікується, каже `shiftWeekend`.
 */

export const EVERY_MIN = 1
export const EVERY_MAX = 120
export const REMIND_DAYS_MAX = 60

/** Запобіжник від зіпсованих даних: більше дат за один раз не будується. */
const MAX_DATES = 2000

/** Переносить дату з вихідного на найближчий робочий день: п'ятницю перед або понеділок після. */
export function shiftWeekend(date: IsoDate, shift: WeekendShift): IsoDate {
  if (shift === 'none') return date
  const weekday = weekdayOf(date)
  if (weekday === 6) return addDays(date, shift === 'before' ? -1 : 2)
  if (weekday === 0) return addDays(date, shift === 'before' ? -2 : 1)
  return date
}

function stepOf(schedule: Schedule): number {
  const every = Math.floor(schedule.every)
  return Number.isFinite(every) && every >= EVERY_MIN ? Math.min(every, EVERY_MAX) : EVERY_MIN
}

/**
 * Дати за розкладом у межах `from…to` включно, за зростанням.
 * Якщо в місяці немає дня першої дати (31-ше в лютому), береться останній день місяця.
 */
export function scheduleDates(schedule: Schedule, from: IsoDate, to: IsoDate): IsoDate[] {
  const { unit, anchorDate } = schedule
  if (to < from || to < anchorDate) return []
  if (unit === 'once') return anchorDate >= from ? [anchorDate] : []

  const every = stepOf(schedule)
  const out: IsoDate[] = []
  if (unit === 'week') {
    const step = 7 * every
    const first = from > anchorDate ? Math.ceil(diffDays(anchorDate, from) / step) : 0
    for (let k = first; out.length < MAX_DATES; k++) {
      const date = addDays(anchorDate, k * step)
      if (date > to) break
      out.push(date)
    }
    return out
  }

  const anchor = parseIso(anchorDate)
  const step = unit === 'year' ? 12 * every : every
  const anchorIndex = anchor.year * 12 + (anchor.month - 1)
  const start = parseIso(from > anchorDate ? from : anchorDate)
  const first = Math.floor((start.year * 12 + (start.month - 1) - anchorIndex) / step)
  for (let k = Math.max(0, first); out.length < MAX_DATES; k++) {
    const index = anchorIndex + k * step
    const year = Math.floor(index / 12)
    const month = (index % 12) + 1
    if (year > 9999) break
    const date = toIso(year, month, Math.min(anchor.day, daysInMonth(year, month)))
    if (date > to) break
    if (date >= from) out.push(date)
  }
  return out
}

type Planned = Pick<PlanItem, 'schedule' | 'startDate' | 'endDate' | 'active'>

/**
 * Дати платежу за розкладом у межах `from…to`: призупинений платіж дат не має,
 * а `startDate` й `endDate` обрізають розклад з обох боків.
 */
export function itemDates(item: Planned, from: IsoDate, to: IsoDate): IsoDate[] {
  if (!item.active) return []
  const lower = item.startDate && item.startDate > from ? item.startDate : from
  const upper = item.endDate && item.endDate < to ? item.endDate : to
  return scheduleDates(item.schedule, lower, upper)
}

/** Чи є `date` датою цього платежу за розкладом. */
export function isScheduled(item: Planned, date: IsoDate): boolean {
  return itemDates(item, date, date).length === 1
}

/** Перша дата платежу в плані: перша дата розкладу, не раніша за `startDate`. */
export function firstDate(item: Planned): IsoDate | null {
  const from = item.startDate && item.startDate > item.schedule.anchorDate ? item.startDate : item.schedule.anchorDate
  return itemDates(item, from, '9999-12-31')[0] ?? null
}

/** На скільки днів уперед шукаються найближчі дати: десять років вистачає й для платежу раз на кілька років. */
const LOOKAHEAD_DAYS = 3700

/**
 * Найближчі дати, на які платіж очікується, починаючи з `from`: уже з перенесенням із вихідних.
 * Для підказки у формі платежу.
 */
export function upcomingDates(schedule: Schedule, endDate: IsoDate | null, from: IsoDate, count: number): IsoDate[] {
  const to = addDays(from, LOOKAHEAD_DAYS)
  const upper = endDate && endDate < to ? endDate : to
  return scheduleDates(schedule, from, upper)
    .slice(0, Math.max(0, count))
    .map((date) => shiftWeekend(date, schedule.weekendShift))
}

/** Найбільша кількість платежів, яку можна задати числом: 50 років щомісячних платежів. */
export const PAYMENTS_MAX = 600

/** Найбільший проміжок між сусідніми датами розкладу, у днях. */
function longestStep(schedule: Schedule): number {
  if (schedule.unit === 'week') return 7 * stepOf(schedule)
  return (schedule.unit === 'year' ? 366 : 31) * stepOf(schedule)
}

/**
 * Дата платежу з номером `count` за розкладом (перший — `anchorDate`): остання дата кредиту
 * на `count` платежів. `null` для разового розкладу й для числа поза межами `1…PAYMENTS_MAX`.
 */
export function paymentDate(schedule: Schedule, count: number): IsoDate | null {
  if (schedule.unit === 'once' || !Number.isInteger(count) || count < 1 || count > PAYMENTS_MAX) return null
  const dates = scheduleDates(schedule, schedule.anchorDate, addDays(schedule.anchorDate, count * longestStep(schedule)))
  return dates[count - 1] ?? null
}

/** Скільки дат розкладу від першої до `endDate` включно; `null` — без кінця або більше, ніж `PAYMENTS_MAX`. */
export function paymentsCount(schedule: Schedule, endDate: IsoDate | null): number | null {
  if (schedule.unit === 'once' || endDate === null) return null
  const count = scheduleDates(schedule, schedule.anchorDate, endDate).length
  return count <= PAYMENTS_MAX ? count : null
}

/** Період у місяцях: раз на скільки місяців платіж. Тижневий і разовий періоду в місяцях не мають. */
export function periodMonths(schedule: Schedule): number | null {
  if (schedule.unit === 'month') return stepOf(schedule)
  if (schedule.unit === 'year') return 12 * stepOf(schedule)
  return null
}

/** Ритм платежу випливає з розкладу: щотижня й щомісяця — плановий, рідше — періодичний, один раз — разовий. */
export function rhythmOf(schedule: Schedule): Rhythm {
  if (schedule.unit === 'once') return 'oneoff'
  if (schedule.unit === 'week') return 'fixed'
  return schedule.unit === 'month' && stepOf(schedule) === 1 ? 'fixed' : 'periodic'
}

/** За скільки днів платіж стає «близьким», якщо користувач не вибрав інакше. */
export function defaultRemindDays(kind: Kind, rhythm: Rhythm): number {
  if (kind === 'income') return 0
  return rhythm === 'periodic' ? 7 : 3
}

/** Чи можна відкладати на платіж частками: лише періодична витрата. */
export function canSetAside(kind: Kind, schedule: Schedule): boolean {
  return kind === 'expense' && rhythmOf(schedule) === 'periodic'
}
