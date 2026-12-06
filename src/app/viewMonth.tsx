import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import type { IsoDate } from '../lib/date'
import { budgetMonthOf, budgetMonthRange, parseMonthKey, type MonthKey } from '../lib/month'
import { useData } from './data'
import { useToday } from './today'

/**
 * Бюджетний місяць, відкритий на екрані. Його перемикають Огляд і Записи;
 * від нього залежать і обої.
 */
interface ViewMonth {
  month: MonthKey
  /** Межі місяця включно. */
  range: { from: IsoDate; to: IsoDate }
  /** Поточний бюджетний місяць. */
  current: MonthKey
  isCurrent: boolean
  /** `null` повертає до поточного місяця. */
  setMonth: (month: MonthKey | null) => void
  /** Календарний місяць 1–12, чиї обої зараз на екрані. */
  wallpaperMonth: number
  /** Тимчасово показати обої іншого місяця (екран вибору обоїв); `null` — як у відкритого місяця. */
  previewWallpaper: (month: number | null) => void
}

const ViewMonthContext = createContext<ViewMonth | null>(null)

export function ViewMonthProvider({ children }: { children: ReactNode }) {
  const { monthStarts } = useData()
  const today = useToday()
  const [selected, setMonth] = useState<MonthKey | null>(null)
  const [preview, previewWallpaper] = useState<number | null>(null)
  const current = budgetMonthOf(today, monthStarts)
  const month = selected ?? current
  const value = useMemo(
    () => ({
      month,
      range: budgetMonthRange(month, monthStarts),
      current,
      isCurrent: month === current,
      setMonth,
      wallpaperMonth: preview ?? parseMonthKey(month).month,
      previewWallpaper,
    }),
    [month, current, monthStarts, preview],
  )
  return <ViewMonthContext.Provider value={value}>{children}</ViewMonthContext.Provider>
}

export function useViewMonth(): ViewMonth {
  const ctx = useContext(ViewMonthContext)
  if (!ctx) throw new Error('useViewMonth outside ViewMonthProvider')
  return ctx
}
