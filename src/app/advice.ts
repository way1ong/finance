import { useMemo } from 'react'
import { setLocal } from '../db/db'
import { buildAdvice, hideAdvice, normalizeHidden, showAdvice, splitAdvice, type Advice, type AdviceLists } from '../lib/advice'
import { diffDays, isoOf } from '../lib/date'
import { dataStart } from '../lib/periods'
import { useData } from './data'
import { useForecast, useMoneyNow, usePlan } from './plan'
import { useLedger, useLocal } from './queries'
import { useToday } from './today'
import { useViewMonth } from './viewMonth'

/**
 * Поради на сьогодні для Огляду й вкладки «Аналіз». Самі правила й пороги — у `lib/advice.ts`
 * і `lib/adviceRules.ts`; тут лише збирається те, з чого вони рахуються, і пам'ятається сховане.
 */
export interface AdviceView extends AdviceLists {
  /** Усі поради: і видимі, і сховані. */
  all: Advice[]
  /** Сховати пораду до кінця бюджетного місяця. Лише на цьому телефоні. */
  hide: (id: string) => void
  show: (id: string) => void
}

/** `undefined`, доки база читається. */
export function useAdvice(): AdviceView | undefined {
  const { household, monthStarts, categories } = useData()
  const today = useToday()
  const { current } = useViewMonth()
  const ledger = useLedger()
  const plan = usePlan()
  const forecast = useForecast()
  const money = useMoneyNow()
  const lastExportAt = useLocal<string>('lastExportAt')
  const firstRunAt = useLocal<string>('firstRunAt')
  const stored = useLocal<unknown>('hiddenAdvice')

  const all = useMemo(() => {
    if (!ledger || !plan || !forecast || !money || lastExportAt === undefined || firstRunAt === undefined) return undefined
    // Про копію нагадувати є сенс, лише коли вже є що втрачати.
    const backupFrom = lastExportAt ?? firstRunAt
    const backup =
      ledger.transactions.length > 0 && backupFrom !== null
        ? { days: diffDays(isoOf(new Date(backupFrom)), today), never: lastExportAt === null }
        : null
    return buildAdvice({
      today,
      monthStarts,
      categories,
      entries: ledger.entries,
      start: dataStart(household, ledger.transactions),
      budgets: plan.budgets,
      index: plan.index,
      ctx: plan.ctx,
      attention: plan.attention,
      goals: plan.goals,
      goalIndex: plan.goalIndex,
      forecast,
      reserve: money.reserve,
      backup,
    })
  }, [ledger, plan, forecast, money, lastExportAt, firstRunAt, today, monthStarts, categories, household])

  return useMemo(() => {
    if (!all || stored === undefined) return undefined
    const hidden = normalizeHidden(stored, current)
    return {
      all,
      ...splitAdvice(all, hidden, current),
      hide: (id) => void setLocal('hiddenAdvice', hideAdvice(hidden, id, current)),
      show: (id) => void setLocal('hiddenAdvice', showAdvice(hidden, id, current)),
    }
  }, [all, stored, current])
}
