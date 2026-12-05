import { useLiveQuery } from 'dexie-react-hooks'
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { db } from '../db/db'
import { forecast, type Forecast } from '../lib/forecast'
import { alive, type Budget, type PlanItem } from '../lib/model'
import { buildPlanIndex, needsAttention, type AttentionItem, type PlanContext, type PlanIndex } from '../lib/plan'
import { useData } from './data'
import { useLedger } from './queries'
import { useToday } from './today'

/**
 * План для всіх екранів: платежі, винятки, оплати й ліміти одним читанням бази.
 * Усе, що з них випливає (рази, статуси, попередження), рахує `lib/plan.ts`.
 */
export interface Plan {
  /** Платежі без видалених; призупинені позначені `active: false`. */
  items: PlanItem[]
  /** Ліміти без видалених. */
  budgets: Budget[]
  index: PlanIndex
  ctx: PlanContext
  /** Прострочені, сьогоднішні й близькі платежі, найдавніші зверху. */
  attention: AttentionItem[]
}

const PlanStore = createContext<Plan | undefined>(undefined)

/** Показує кількість платежів, що потребують уваги, на іконці застосунку: там, де телефон це вміє. */
function useAppBadge(count: number | undefined) {
  useEffect(() => {
    if (count === undefined) return
    try {
      const done = count > 0 ? navigator.setAppBadge?.(count) : navigator.clearAppBadge?.()
      done?.catch(() => {})
    } catch {
      // Позначку на іконці підтримують не всі телефони: без неї нічого не втрачається.
    }
  }, [count])
}

export function PlanProvider({ children }: { children: ReactNode }) {
  const { monthStarts, rates, household } = useData()
  const today = useToday()
  const raw = useLiveQuery(async () => {
    const [planItems, occurrences, budgets, linked] = await Promise.all([
      db.planItems.toArray(),
      db.occurrences.toArray(),
      db.budgets.toArray(),
      // Індекс містить лише записи з плановим платежем: решту записів читати не треба.
      db.transactions.orderBy('planItemId').toArray(),
    ])
    return { planItems, occurrences, budgets, linked }
  }, [])

  const plan = useMemo<Plan | undefined>(() => {
    if (!raw) return undefined
    const index = buildPlanIndex(raw.planItems, raw.occurrences, raw.linked)
    const ctx: PlanContext = { monthStarts, rates, baseCurrency: household.baseCurrency }
    return { items: index.items, budgets: alive(raw.budgets), index, ctx, attention: needsAttention(index, ctx, today) }
  }, [raw, monthStarts, rates, household.baseCurrency, today])

  useAppBadge(plan?.attention.length)

  return <PlanStore.Provider value={plan}>{children}</PlanStore.Provider>
}

/** План; `undefined`, доки база читається. */
export function usePlan(): Plan | undefined {
  return useContext(PlanStore)
}

/** Прогноз залишку на 12 місяців; `undefined`, доки база читається. */
export function useForecast(): Forecast | undefined {
  const plan = usePlan()
  const ledger = useLedger()
  const { household, monthStarts, reserveFund, categories } = useData()
  const today = useToday()
  return useMemo(() => {
    if (!plan || !ledger) return undefined
    return forecast({
      household,
      monthStarts,
      reserveFund,
      transactions: ledger.transactions,
      checks: ledger.checks,
      categories,
      budgets: plan.budgets,
      index: plan.index,
      ctx: plan.ctx,
      today,
    })
  }, [plan, ledger, household, monthStarts, reserveFund, categories, today])
}
