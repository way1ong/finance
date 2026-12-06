import { addDays, type IsoDate } from './date'
import { loanSchedule, type LoanRow } from './loan'
import type { Kind, Loan, PlanItem, Schedule } from './model'
import { isOpen, occurrencesOf, openOf, type PlanContext, type PlanIndex, type PlanOccurrence } from './plan'

/**
 * Графік погашення кредиту з плану. Кредит — плановий платіж, до якого додано борг на певний день
 * і річну ставку (`PlanItem.loan`). Платежі графіка — рази цього планового платежу:
 * сплачений раз іде фактичною сумою, пропущений — нулем (відсотки дописуються до боргу),
 * а той, що ще чекає оплати, — плановою сумою. Арифметика відсотків — у `loan.ts`: один платіж — один період.
 */

/** Скільки платежів на рік за розкладом; `null` — для такого розкладу графік не рахується. */
export function loanPeriodsPerYear(schedule: Pick<Schedule, 'unit' | 'every'>): number | null {
  const { unit, every } = schedule
  if (unit === 'month') return Number.isInteger(every) && every >= 1 && 12 % every === 0 ? 12 / every : null
  if (unit === 'year') return every === 1 ? 1 : null
  return null
}

/** Чи може платіж бути кредитом: витрата, що повторюється раз на 1, 2, 3, 4, 6 чи 12 місяців. */
export function canBeLoan(kind: Kind, schedule: Pick<Schedule, 'unit' | 'every'>): boolean {
  return kind === 'expense' && loanPeriodsPerYear(schedule) !== null
}

/** На скільки днів уперед будується графік кредиту без останньої дати: 50 років. */
const OPEN_ENDED_DAYS = 18_263
/** Найбільше рядків у графіку: запобіжник від зіпсованих даних. */
export const LOAN_ROWS_MAX = 1200
/** Сплачений із запізненням раз може стояти пізніше за останню дату платежу. */
const LATE_REACH_DAYS = 366

export interface LoanPlanRow extends LoanRow {
  /** Раз планового платежу, з якого взято рядок: його дата й статус показуються в графіку. */
  occurrence: PlanOccurrence
  /** Рядок уже позаду: раз сплачено або пропущено в минулому. */
  done: boolean
}

export type LoanShortfall =
  /** Платежів плану вистачає, щоб погасити борг. */
  | 'none'
  /** Після останнього платежу лишається не більше одного звичайного платежу: останній платіж буде більшим. */
  | 'small'
  /** Лишається більше: платежів у плані замало, або борг чи ставку введено не так. */
  | 'large'

export interface LoanPlan {
  loan: Loan
  /** Рядки графіка: спершу те, що вже позаду, далі те, що попереду. Після погашення рядків немає. */
  rows: LoanPlanRow[]
  /** Скільки рядків на початку вже позаду. */
  doneCount: number
  /** Борг на сьогодні: після останнього сплаченого платежу. */
  debt: number
  /** Сплачено від дня `loan.date`: разом і з них відсотки. */
  paid: number
  paidInterest: number
  /** Ще сплатити за графіком: разом і з них відсотки. */
  left: number
  leftInterest: number
  /** Скільки платежів попереду (без пропущених). */
  leftCount: number
  /** Дата останнього платежу за графіком; `null` — платежів плану не вистачає. */
  payoffDate: IsoDate | null
  /** Дата за розкладом того разу, що гасить борг: нею можна обрізати план. */
  payoffDueDate: IsoDate | null
  /** Борг гасить уже сплачений платіж: кредит закрито. */
  closed: boolean
  /** Борг після останнього платежу плану; 0 — погашено. */
  remaining: number
  shortfall: LoanShortfall
  /** Скільки разів плану після погашення вже не знадобляться; для платежу без останньої дати — 0. */
  unneeded: number
  /** Хоч один платіж попереду менший за відсотки: борг росте. */
  growing: boolean
  /** Графік обрізано на `LOAN_ROWS_MAX` рядках. */
  capped: boolean
  /** Скільки разів сплачено саме в день `loan.date`: вказаний борг уже враховує їх, і в графік вони не входять. */
  sameDay: number
}

/** Скільки сплачено за раз у валюті платежу; якщо платили іншою валютою, береться планова сума. */
function paidAmount(occurrence: PlanOccurrence): number {
  const { paid, item, amount } = occurrence
  return paid.every((t) => t.currency === item.currency) ? paid.reduce((sum, t) => sum + t.amount, 0) : amount
}

const byDate = (a: PlanOccurrence, b: PlanOccurrence) =>
  a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0

const later = (a: IsoDate, b: IsoDate) => (a > b ? a : b)

/**
 * Графік погашення для планового платежу; `null` — це не кредит, платіж призупинено
 * або для його розкладу графік не рахується.
 *
 * Борг `loan.balance` — на кінець дня `loan.date`. У графік ідуть: сплачене й пропущене після цього дня
 * та все, що ще чекає оплати. Прострочений раз вважається сплаченим не раніше ніж сьогодні.
 */
export function loanPlan(item: PlanItem, index: PlanIndex, ctx: PlanContext, today: IsoDate): LoanPlan | null {
  const { loan } = item
  const periods = loanPeriodsPerYear(item.schedule)
  if (!loan || !item.active || item.kind !== 'expense' || periods === null) return null

  const to = item.endDate ? addDays(item.endDate, LATE_REACH_DAYS) : addDays(later(today, loan.date), OPEN_ENDED_DAYS)
  const settled = occurrencesOf(item, index, ctx, addDays(loan.date, 1), to, today).filter((o) => !isOpen(o))
  const done = settled.filter((o) => o.status === 'paid' || o.date < today).sort(byDate)
  // Пропуск, запланований наперед, стоїть серед майбутніх платежів на своїй даті.
  const ahead = [...openOf(item, index, ctx, to, today), ...settled.filter((o) => o.status !== 'paid' && o.date >= today)]
    .map((occurrence) => ({ occurrence, date: later(occurrence.date, today) }))
    .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : byDate(a.occurrence, b.occurrence)))

  const all = [
    ...done.map((occurrence) => ({ occurrence, done: true, amount: occurrence.status === 'paid' ? paidAmount(occurrence) : 0 })),
    ...ahead.map(({ occurrence }) => ({ occurrence, done: false, amount: occurrence.status === 'skipped' ? 0 : occurrence.amount })),
  ]
  const capped = all.length > LOAN_ROWS_MAX
  const list = capped ? all.slice(0, LOAN_ROWS_MAX) : all

  // `loanSchedule` сама впорядковує платежі за датою; щоб порядок лишився цим, дати йдуть за зростанням.
  let clock = loan.date
  const payments = list.map(({ occurrence, done: isDone, amount }) => {
    clock = later(clock, isDone ? occurrence.date : later(occurrence.date, today))
    return { date: clock, amount }
  })
  const schedule = loanSchedule(loan.balance, loan.rate, payments, periods)

  const rows: LoanPlanRow[] = schedule.rows.map((row, i) => ({ ...row, occurrence: list[i]!.occurrence, done: list[i]!.done }))
  const doneCount = rows.filter((row) => row.done).length
  const aheadRows = rows.slice(doneCount)
  const sum = (part: readonly LoanPlanRow[], pick: (row: LoanPlanRow) => number) => part.reduce((total, row) => total + pick(row), 0)
  const last = rows[rows.length - 1]
  const paidOff = schedule.remaining === 0 && last !== undefined

  // Звичайний платіж для порівняння з тим, що лишилось: останній із тих, що попереду, інакше останній у плані.
  const reference = [...list].reverse().find((entry) => entry.amount > 0)?.amount ?? 0
  const shortfall: LoanShortfall = schedule.remaining === 0 ? 'none' : schedule.remaining <= reference ? 'small' : 'large'

  return {
    loan,
    rows,
    doneCount,
    debt: doneCount > 0 ? rows[doneCount - 1]!.balance : loan.balance,
    paid: sum(rows.slice(0, doneCount), (row) => row.payment),
    paidInterest: sum(rows.slice(0, doneCount), (row) => row.interest),
    left: sum(aheadRows, (row) => row.payment),
    leftInterest: sum(aheadRows, (row) => row.interest),
    leftCount: aheadRows.filter((row) => row.occurrence.status !== 'skipped').length,
    payoffDate: paidOff ? last.occurrence.date : null,
    payoffDueDate: paidOff ? last.occurrence.dueDate : null,
    closed: paidOff && last.done,
    remaining: schedule.remaining,
    shortfall,
    // Платіж без останньої дати триває в плані без кінця: «зайвих» разів у нього не рахують.
    unneeded: item.endDate ? list.slice(rows.length).filter((entry) => isOpen(entry.occurrence)).length : 0,
    growing: aheadRows.some((row) => row.occurrence.status !== 'skipped' && row.principal < 0),
    capped,
    sameDay: occurrencesOf(item, index, ctx, loan.date, loan.date, today).filter((o) => o.status === 'paid').length,
  }
}
