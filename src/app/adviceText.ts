import { useMemo } from 'react'
import type { Advice } from '../lib/advice'
import { analysisQuery, DEFAULT_STATE } from '../lib/analysisState'
import { UNRECORDED_CATEGORY_ID } from '../lib/balance'
import { monthTitle, shortDate } from '../lib/format'
import { useData } from './data'
import { useI18n } from './i18n'
import { useFormat } from './queries'
import { navigate, withQuery } from './router'
import { useToday } from './today'
import { useViewMonth } from './viewMonth'

/**
 * Слова порад і куди кожна веде. Розрахунків тут немає: суми, відсотки й рівень дає `lib/advice.ts`.
 */
export interface AdviceText {
  title: string
  /** Пояснення із сумою й відсотком. */
  text: string
  /** Напис на кнопці переходу. */
  action: string
  /** Відкриває екран, де видно причину поради. */
  open: () => void
}

export function useAdviceText(): (advice: Advice) => AdviceText {
  const { t, tn, locale, categoryName } = useI18n()
  const { categoryById } = useData()
  const { setMonth } = useViewMonth()
  const fmt = useFormat()
  const today = useToday()

  return useMemo(() => {
    const go = (path: string) => () => navigate(path)
    const typeName = (id: string) => categoryName(categoryById.get(id))

    return (advice: Advice): AdviceText => {
      switch (advice.kind) {
        case 'reserveBreached':
          return {
            title: t('advice.reserveBreached.title'),
            text: t('advice.reserveBreached.text', { amount: fmt.money(advice.shortfall) }),
            action: t('advice.open.forecast'),
            open: go('plan/forecast'),
          }
        case 'balanceNegative':
          return {
            title: t('forecast.negativeTitle'),
            text: t('forecast.negativeText', { month: monthTitle(advice.month, locale), amount: fmt.money(advice.amount) }),
            action: t('advice.open.forecast'),
            open: go('plan/forecast'),
          }
        case 'overdue':
          return {
            title: tn('advice.overdue.title', advice.count),
            text: t('advice.overdue.text', { amount: fmt.money(advice.amount) }),
            action: t('advice.open.overview'),
            // Прострочені платежі зібрані на Огляді, у блоці «Потребують уваги».
            open: () => {
              setMonth(null)
              navigate('overview')
            },
          }
        case 'goalLate':
          return {
            title: t('advice.goalLate.title', { name: advice.name }),
            text: t('advice.goalLate.text', { percent: fmt.percent(advice.progress), amount: fmt.money(advice.toCollect) }),
            action: t('advice.open.goal'),
            open: go(`plan/goal/${advice.goalId}`),
          }
        case 'reserveThreat':
          return {
            title: t('forecast.shortTitle'),
            text: t('forecast.shortText', { month: monthTitle(advice.month, locale), amount: fmt.money(advice.shortfall) }),
            action: t('advice.open.forecast'),
            open: go('plan/forecast'),
          }
        case 'setAsideShort':
          return {
            title: t('advice.setAsideShort.title'),
            text: t('advice.setAsideShort.text', { amount: fmt.money(advice.shortfall) }),
            action: t('advice.open.items'),
            open: go('plan/items'),
          }
        case 'limitAtRisk': {
          // Перевищений ліміт називається прямо: «під загрозою» він був до цього.
          const exceeded = advice.over > 0
          return {
            title: t(exceeded ? 'advice.limitAtRisk.overTitle' : 'advice.limitAtRisk.title', { name: typeName(advice.categoryId) }),
            text: exceeded
              ? t('advice.limitAtRisk.overText', {
                  spent: fmt.money(advice.spent),
                  limit: fmt.money(advice.limit),
                  over: fmt.money(advice.over),
                  elapsed: fmt.percent(advice.elapsed),
                })
              : t('advice.limitAtRisk.text', {
                  spent: fmt.money(advice.spent),
                  limit: fmt.money(advice.limit),
                  used: fmt.percent(advice.used),
                  elapsed: fmt.percent(advice.elapsed),
                }),
            action: t('advice.open.limits'),
            open: go('plan/limits'),
          }
        }
        case 'goalBehind':
          return {
            title: t('advice.goalBehind.title', { name: advice.name }),
            text: t('advice.goalBehind.text', {
              collected: fmt.money(advice.collected),
              was: fmt.money(advice.minimumWas),
              minimum: fmt.money(advice.minimum),
            }),
            action: t('advice.open.goal'),
            open: go(`plan/goal/${advice.goalId}`),
          }
        case 'heavyMonth':
          return {
            title: t('advice.heavyMonth.title'),
            text: t('advice.heavyMonth.text', {
              month: monthTitle(advice.month, locale),
              total: fmt.money(advice.total),
              percent: fmt.percent(advice.excess),
              average: fmt.money(advice.average),
            }),
            action: t('advice.open.calendar'),
            open: () => {
              setMonth(advice.month)
              navigate('plan')
            },
          }
        case 'categoryGrowing':
          return {
            title: t('advice.categoryGrowing.title', { name: typeName(advice.categoryId) }),
            text: t('advice.categoryGrowing.text', {
              average: fmt.money(advice.average),
              previous: fmt.money(advice.previous),
              percent: fmt.percent(advice.growth, 'always'),
            }),
            action: t('advice.open.chart'),
            open: go(withQuery('analysis', analysisQuery({ ...DEFAULT_STATE, scope: { by: 'category', key: advice.categoryId } }))),
          }
        case 'unrecorded':
          return {
            title: t('advice.unrecorded.title'),
            text: t('advice.unrecorded.text', { amount: fmt.money(advice.amount), percent: fmt.percent(advice.share) }),
            action: t('advice.open.records'),
            open: () => {
              setMonth(null)
              navigate(withQuery('records', { type: UNRECORDED_CATEGORY_ID }))
            },
          }
        case 'backup':
          return {
            title: t('advice.backup.title'),
            text: advice.never ? t('advice.backup.never') : tn('advice.backup.text', advice.days),
            action: t('advice.open.export'),
            open: go('more/exchange'),
          }
        case 'creditEnding':
          return {
            title: t('advice.creditEnding.title', { name: advice.name }),
            text: tn('advice.creditEnding.text', advice.payments, {
              remaining: fmt.money(advice.remaining),
              date: shortDate(advice.endDate, locale, today),
              freed: fmt.money(advice.freed),
            }),
            action: t('advice.open.item'),
            open: go(`plan/item/${advice.planItemId}`),
          }
        case 'subscriptions': {
          const base = tn('advice.subscriptions.text', advice.count, {
            perYear: fmt.money(advice.perYear),
            perMonth: fmt.money(advice.perMonth),
          })
          return {
            title: t('advice.subscriptions.title'),
            text: advice.share === null ? base : `${base} ${t('advice.subscriptions.share', { percent: fmt.percent(advice.share) })}`,
            action: t('advice.open.items'),
            open: go('plan/items'),
          }
        }
      }
    }
  }, [t, tn, locale, categoryName, categoryById, setMonth, fmt, today])
}
