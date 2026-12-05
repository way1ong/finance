import { useMemo } from 'react'
import { goalAttention, type GoalState } from '../lib/goals'
import { useData } from './data'
import { useI18n } from './i18n'
import { useFormat } from './queries'
import { useToday } from './today'

/** Чим збір виділяється у списку: тими самими кольорами, що й платежі. */
export type GoalTone = 'overdue' | 'soon' | 'paid' | 'plain'

export interface GoalStatus {
  /** Що зі збором цього місяця: «цього місяця ще відкласти 70 000 Ft», «мінімум цього місяця відкладено». */
  text: string
  tone: GoalTone
}

/**
 * Слова для зборів. Розрахунків тут немає: суми й те, чи збір потребує уваги, дає `lib/goals.ts`.
 */
export function useGoalText() {
  const { t } = useI18n()
  const { monthStarts } = useData()
  const fmt = useFormat()
  const today = useToday()

  return useMemo(() => {
    const status = (state: GoalState): GoalStatus => {
      if (state.closed) return { text: t('goals.status.closed'), tone: 'plain' }
      if (state.late) return { text: t('goals.status.late', { amount: fmt.money(state.toCollect) }), tone: 'overdue' }
      if (state.toSaveNow > 0) {
        const soon = goalAttention(state, monthStarts, today) === 'soon'
        return { text: t('goals.status.toSave', { amount: fmt.money(state.toSaveNow) }), tone: soon ? 'soon' : 'plain' }
      }
      if (state.toCollect > 0) return { text: t('goals.status.monthDone'), tone: 'paid' }
      if (state.toSpend > 0) return { text: t('goals.status.collected'), tone: 'paid' }
      return { text: t('goals.status.spent'), tone: 'paid' }
    }
    return { status }
  }, [t, fmt, monthStarts, today])
}
