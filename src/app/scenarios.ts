import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'
import { db } from '../db/db'
import { amountFor } from '../lib/amounts'
import type { AnalysisMonth } from '../lib/analysis'
import type { IsoDate } from '../lib/date'
import { monthPhrase, shortDate, shortMonth } from '../lib/format'
import { SCENARIO_HORIZONS, alive, type Category, type PlanItem, type Scenario, type ScenarioHorizon, type ScenarioItem } from '../lib/model'
import { formatMoneyCompact } from '../lib/money'
import type { MonthKey } from '../lib/month'
import { useData } from './data'
import { useI18n } from './i18n'
import { scheduleText } from './planText'
import { useFormat } from './queries'
import { useToday } from './today'

/**
 * Сценарії «Що якби» для екранів і слова для їхніх пунктів.
 * Розрахунків тут немає: результат сценарію рахує `lib/scenario.ts`.
 */

/** Сценарії без видалених, найдавніші зверху; `undefined`, доки база читається. */
export function useScenarios(): Scenario[] | undefined {
  const all = useLiveQuery(() => db.scenarios.toArray(), [])
  return useMemo(
    () => (all ? alive(all).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1)) : undefined),
    [all],
  )
}

/**
 * Усі планові платежі за ідентифікатором, разом із прибраними: зміна сценарію має назвати платіж,
 * якого в плані вже немає. `undefined`, доки база читається.
 */
export function usePlanItemsById(): Map<string, PlanItem> | undefined {
  const all = useLiveQuery(() => db.planItems.toArray(), [])
  return useMemo(() => (all ? new Map(all.map((item) => [item.id, item])) : undefined), [all])
}

/** Пункт сценарію одним рядком списку. */
export interface ItemLine {
  emoji: string
  title: string
  detail: string
  /** Сума пункту: нова витрата чи надходження або нова сума платежу. У вимкнення суми немає. */
  amount: { value: number; currency: string; income: boolean } | null
}

/** Де шукати тип і плановий платіж пункту: на екрані імпорту вони можуть бути у файлі. */
export interface ItemLookup {
  category: (id: string) => Category | undefined
  planItem: (id: string) => PlanItem | undefined
}

export function useScenarioText() {
  const { t, tn, locale } = useI18n()
  const { household } = useData()
  const fmt = useFormat()
  const today = useToday()

  return useMemo(() => {
    const line = (item: ScenarioItem, lookup: ItemLookup): ItemLine => {
      if (item.type === 'add') {
        const until = item.endDate ? t('scenario.line.until', { date: shortDate(item.endDate, locale, today) }) : ''
        return {
          emoji: lookup.category(item.categoryId)?.emoji || '•',
          title: item.name,
          detail: [scheduleText(item.schedule, t, tn, locale), until].filter(Boolean).join(' · '),
          amount: { value: item.amount, currency: household.baseCurrency, income: item.kind === 'income' },
        }
      }
      const target = lookup.planItem(item.planItemId)
      if (!target) return { emoji: '•', title: t('common.unknown'), detail: t('scenario.line.gone'), amount: null }
      const emoji = lookup.category(target.categoryId)?.emoji || '•'
      // Прибраний із плану платіж лишається в базі з позначкою: його назву ще видно.
      if (target.deleted) return { emoji, title: target.name, detail: t('scenario.line.gone'), amount: null }
      const month = monthPhrase(item.fromMonth, locale)
      if (item.type === 'stop') return { emoji, title: target.name, detail: t('scenario.line.stop', { month }), amount: null }
      // Після перенесення в план платіж уже має цю суму: «зараз» тоді нічого не додає.
      const now = amountFor(target.amounts, item.fromMonth)
      const was = now === item.amount ? '' : t('scenario.line.was', { amount: fmt.moneyIn(now, target.currency) })
      return {
        emoji,
        title: target.name,
        detail: [t('scenario.line.amount', { month }), was].filter(Boolean).join(' · '),
        amount: { value: item.amount, currency: target.currency, income: target.kind === 'income' },
      }
    }
    /** Сума пункту зі знаком: надходження з плюсом, витрата з мінусом. */
    const amount = (value: NonNullable<ItemLine['amount']>) =>
      fmt.moneyIn(value.income ? value.value : -value.value, value.currency, value.income ? 'always' : 'auto')
    /** Пункт одним реченням: для порівняння версій на екрані імпорту. */
    const sentence = (item: ScenarioItem, lookup: ItemLookup) => {
      const view = line(item, lookup)
      return [view.title, view.detail, view.amount && amount(view.amount)].filter(Boolean).join(' · ')
    }
    return { line, amount, sentence }
  }, [t, tn, locale, today, household.baseCurrency, fmt])
}

/** Місяць прогнозу для графіка. */
interface ForecastSpan {
  month: MonthKey
  from: IsoDate
  to: IsoDate
  isCurrent: boolean
}

/**
 * Усе, чого графік залишку потребує, крім самих чисел: місяці прогнозу у вигляді, який розуміє `MonthChart`,
 * і підписи осі. Місяці прогнозу всі «повні»: блідим неповний місяць тут не малюється.
 */
export function useForecastAxis() {
  const { locale } = useI18n()
  const { household } = useData()
  return useMemo(
    () => ({
      months: (rows: readonly ForecastSpan[]): AnalysisMonth[] =>
        rows.map((row) => ({ month: row.month, from: row.from, to: row.to, full: true, current: row.isCurrent })),
      tick: (value: number) => formatMoneyCompact(value, household.baseCurrency, locale),
      monthLabel: (month: AnalysisMonth) => shortMonth(month.month, locale),
    }),
    [locale, household.baseCurrency],
  )
}

/** Горизонт сценарію як значення перемикача. */
export type HorizonKey = `${ScenarioHorizon}`

/** Варіанти горизонту для перемикача: «3 місяці», «6 місяців», «12 місяців». */
export function horizonOptions(tn: (key: 'scenarios.months', n: number) => string): { value: HorizonKey; label: string }[] {
  return SCENARIO_HORIZONS.map((months) => ({ value: `${months}`, label: tn('scenarios.months', months) }))
}

export const horizonOf = (key: HorizonKey) => Number(key) as ScenarioHorizon
