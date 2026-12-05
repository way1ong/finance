import { useMemo } from 'react'
import type { MessageKey, Params, PluralKey } from '../i18n/dictionaries'
import { diffDays, parseIso } from '../lib/date'
import { dayMonth, longDate, shortDate, weekdayName } from '../lib/format'
import type { Schedule } from '../lib/model'
import { UPCOMING_DAYS, type PlanOccurrence } from '../lib/plan'
import { shiftWeekend } from '../lib/schedule'
import { useI18n } from './i18n'
import { useToday } from './today'

/**
 * Слова для Плану: розклад одним рядком і що зараз із разом платежу.
 * Розрахунків тут немає: статус разу й дні до нього дає `lib/plan.ts`.
 */

type Translate = (key: MessageKey, params?: Params) => string
type TranslatePlural = (key: PluralKey, n: number, params?: Params) => string

/** Розклад словами: «Щомісяця, 10 числа», «Раз на 6 місяців, 20 числа», «Один раз, 21 грудня 2026 р.». */
export function scheduleText(schedule: Schedule, t: Translate, tn: TranslatePlural, locale: string): string {
  const { unit, every, anchorDate } = schedule
  if (unit === 'once') return t('plan.schedule.once', { date: longDate(anchorDate, locale) })
  if (unit === 'week') {
    const weekday = weekdayName(anchorDate, locale)
    return every === 1 ? t('plan.schedule.weekly', { weekday }) : tn('plan.schedule.weeks', every, { weekday })
  }
  if (unit === 'month') {
    const day = parseIso(anchorDate).day
    return every === 1 ? t('plan.schedule.monthly', { day }) : tn('plan.schedule.months', every, { day })
  }
  const date = dayMonth(anchorDate, locale)
  return every === 1 ? t('plan.schedule.yearly', { date }) : tn('plan.schedule.years', every, { date })
}

/** Чим раз виділяється у списку. */
export type OccurrenceTone = 'overdue' | 'today' | 'soon' | 'paid' | 'skipped' | 'plain'

export interface OccurrenceText {
  /** Що з разом зараз: «прострочено на 2 дні», «сьогодні», «через 3 дні», «сплачено 3 груд.». Порожньо для далекої дати. */
  status: string
  /** Підпис під назвою: дата, статус і звідки раз перенесено. */
  sub: string
  tone: OccurrenceTone
}

export function usePlanText() {
  const { t, tn, locale } = useI18n()
  const today = useToday()

  return useMemo(() => {
    const describe = (occurrence: PlanOccurrence): OccurrenceText => {
      const income = occurrence.item.kind === 'income'
      const date = shortDate(occurrence.date, locale, today)
      if (occurrence.status === 'paid') {
        const status = t(income ? 'plan.receivedOn' : 'plan.paidOn', { date })
        return { status, sub: status, tone: 'paid' }
      }
      const moved = occurrence.moved
        ? t('plan.movedFrom', { date: shortDate(shiftWeekend(occurrence.dueDate, occurrence.item.schedule.weekendShift), locale, today) })
        : ''
      const line = (status: string, tone: OccurrenceTone): OccurrenceText => ({
        status,
        sub: [date, status, moved].filter(Boolean).join(' · '),
        tone,
      })
      if (occurrence.status === 'skipped') return line(t('plan.status.skipped'), 'skipped')
      const days = diffDays(today, occurrence.date)
      if (days < 0) return line(tn(income ? 'plan.due.late' : 'plan.due.overdue', -days), 'overdue')
      if (days === 0) return line(t('plan.due.today'), 'today')
      const soon = days <= occurrence.item.remindDays
      if (days === 1) return line(t('plan.due.tomorrow'), soon ? 'soon' : 'plain')
      // Про далеку дату досить самої дати.
      if (!soon && days > UPCOMING_DAYS) return line('', 'plain')
      return line(tn('plan.due.inDays', days), soon ? 'soon' : 'plain')
    }

    return {
      schedule: (schedule: Schedule) => scheduleText(schedule, t, tn, locale),
      describe,
    }
  }, [t, tn, locale, today])
}
