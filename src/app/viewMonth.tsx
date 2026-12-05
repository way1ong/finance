import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { monthKeyOf, type MonthKey } from '../lib/month'

/**
 * Місяць, відкритий на екрані. Від нього залежать обої; на етапі 1
 * його перемикатимуть Огляд і Записи.
 */
interface ViewMonth {
  month: MonthKey
  setMonth: (month: MonthKey) => void
}

const ViewMonthContext = createContext<ViewMonth | null>(null)

export function ViewMonthProvider({ children }: { children: ReactNode }) {
  const [month, setMonth] = useState<MonthKey>(() => monthKeyOf(new Date()))
  const value = useMemo(() => ({ month, setMonth }), [month])
  return <ViewMonthContext.Provider value={value}>{children}</ViewMonthContext.Provider>
}

export function useViewMonth(): ViewMonth {
  const ctx = useContext(ViewMonthContext)
  if (!ctx) throw new Error('useViewMonth outside ViewMonthProvider')
  return ctx
}
