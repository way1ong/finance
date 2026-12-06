import { useLiveQuery } from 'dexie-react-hooks'
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { db } from '../db/db'
import { balanceOn } from '../lib/balance'
import { forecast, type Forecast, type ForecastInput } from '../lib/forecast'
import { buildGoalIndex, goalAttention, goalStates, goalsSaved, type GoalIndex, type GoalState } from '../lib/goals'
import { alive, type Budget, type PlanItem } from '../lib/model'
import { buildPlanIndex, needsAttention, type AttentionItem, type PlanContext, type PlanIndex } from '../lib/plan'
import { reserveFor, reserveState, type ReserveState } from '../lib/reserve'
import { setAsideLines, setAsideTotal } from '../lib/setAside'
import { useData } from './data'
import { useLedger } from './queries'
import { useToday } from './today'
import { useViewMonth } from './viewMonth'

/**
 * План для всіх екранів: платежі, винятки, оплати, ліміти й збори одним читанням бази.
 * Усе, що з них випливає (рази, статуси, попередження, стан зборів), рахують `lib/plan.ts` і `lib/goals.ts`.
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
  /** Збори, внески до них і витрати зі зборів. */
  goalIndex: GoalIndex
  /** Стани зборів на сьогодні: спершу чинні за датою, потім закриті. */
  goals: GoalState[]
  /** Скільки платежів і зборів потребують уваги: число на вкладці «План» і на іконці застосунку. */
  attentionCount: number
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
    const [planItems, occurrences, budgets, linked, goals, goalEntries, fromGoals] = await Promise.all([
      db.planItems.toArray(),
      db.occurrences.toArray(),
      db.budgets.toArray(),
      // Індекс містить лише записи з плановим платежем: решту записів читати не треба.
      db.transactions.orderBy('planItemId').toArray(),
      db.goals.toArray(),
      db.goalEntries.toArray(),
      // Так само з витратами зі зборів.
      db.transactions.orderBy('goalId').toArray(),
    ])
    return { planItems, occurrences, budgets, linked, goals, goalEntries, fromGoals }
  }, [])

  const plan = useMemo<Plan | undefined>(() => {
    if (!raw) return undefined
    const index = buildPlanIndex(raw.planItems, raw.occurrences, raw.linked)
    const ctx: PlanContext = { monthStarts, rates, baseCurrency: household.baseCurrency }
    const attention = needsAttention(index, ctx, today)
    const goalIndex = buildGoalIndex(raw.goals, raw.goalEntries, raw.fromGoals)
    const goals = goalStates(goalIndex, monthStarts, today)
    const goalsWaiting = goals.filter((state) => goalAttention(state, monthStarts, today) !== null).length
    return {
      items: index.items,
      budgets: alive(raw.budgets),
      index,
      ctx,
      attention,
      goalIndex,
      goals,
      attentionCount: attention.length + goalsWaiting,
    }
  }, [raw, monthStarts, rates, household.baseCurrency, today])

  useAppBadge(plan?.attentionCount)

  return <PlanStore.Provider value={plan}>{children}</PlanStore.Provider>
}

/** План; `undefined`, доки база читається. */
export function usePlan(): Plan | undefined {
  return useContext(PlanStore)
}

/**
 * Усе, з чого рахується прогноз; `undefined`, доки база читається. З того самого рахуються
 * й сценарії «Що якби»: вони це лише читають.
 */
export function useForecastInput(): ForecastInput | undefined {
  const plan = usePlan()
  const ledger = useLedger()
  const { household, monthStarts, reserveFund, categories } = useData()
  const today = useToday()
  return useMemo(() => {
    if (!plan || !ledger) return undefined
    return {
      household,
      monthStarts,
      reserveFund,
      transactions: ledger.transactions,
      checks: ledger.checks,
      categories,
      budgets: plan.budgets,
      index: plan.index,
      ctx: plan.ctx,
      goals: plan.goals,
      today,
    }
  }, [plan, ledger, household, monthStarts, reserveFund, categories, today])
}

/** Прогноз залишку на 12 місяців; `undefined`, доки база читається. */
export function useForecast(): Forecast | undefined {
  const input = useForecastInput()
  return useMemo(() => (input ? forecast(input) : undefined), [input])
}

/** Гроші на сьогодні: залишок і те, що в ньому вже зайняте. */
export interface MoneyNow {
  balance: number
  /** Резервний фонд поточного місяця. */
  fund: number
  /** Відкладено на періодичні платежі. */
  setAside: number
  /** Відкладено у зборах. */
  goalsSaved: number
  /** Вільний залишок і те, чи вистачає залишку на фонд і відкладене. */
  reserve: ReserveState
}

/** Залишок, резервний фонд, відкладене й вільний залишок на сьогодні; `undefined`, доки база читається. */
export function useMoneyNow(): MoneyNow | undefined {
  const plan = usePlan()
  const ledger = useLedger()
  const { household, reserveFund } = useData()
  const { current } = useViewMonth()
  const today = useToday()
  return useMemo(() => {
    if (!plan || !ledger) return undefined
    const balance = balanceOn(household, ledger.transactions, ledger.checks, today)
    const fund = reserveFor(current, reserveFund)
    const setAside = setAsideTotal(setAsideLines(plan.index, plan.ctx, today))
    const saved = goalsSaved(plan.goals)
    return { balance, fund, setAside, goalsSaved: saved, reserve: reserveState(balance, fund, setAside + saved) }
  }, [plan, ledger, household, reserveFund, current, today])
}
