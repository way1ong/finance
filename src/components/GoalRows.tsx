import { useState, type ReactNode } from 'react'
import { useGoalText } from '../app/goalText'
import { useI18n } from '../app/i18n'
import { useFormat } from '../app/queries'
import { navigate } from '../app/router'
import { useToday } from '../app/today'
import { shortDate } from '../lib/format'
import { DEFAULT_GOAL_EMOJI, type GoalState } from '../lib/goals'
import { GoalEntryDialog } from './GoalEntryDialog'

/**
 * Збори списком: дотик до рядка відкриває збір, кнопка «Відкласти» — вікно внеску.
 * `detailed` додає поступ і дату: так збори стоять у розділі «Збори», коротко — на Огляді.
 */
export function GoalRows({ states, detailed }: { states: readonly GoalState[]; detailed?: boolean }) {
  const { t, locale } = useI18n()
  const fmt = useFormat()
  const today = useToday()
  const text = useGoalText()
  const [openId, setOpenId] = useState<string | null>(null)
  // Збір, що зник зі списку (у нього вже відкладено мінімум), закриває й своє вікно.
  const active = states.find((state) => state.goal.id === openId)

  return (
    <>
      {states.map((state) => {
        const { goal } = state
        const status = text.status(state)
        let body: ReactNode
        if (detailed) {
          body = (
            <span className="row-main">
              <span className="bar-head">
                <span className="row-label">{goal.name}</span>
                <span className="bar-values">
                  <strong>{fmt.percent(state.progress)}</strong>
                </span>
              </span>
              <span className="bar">
                <span style={{ width: `${Math.max(state.progress > 0 ? 2 : 0, state.progress * 100)}%` }} />
              </span>
              <span className="row-detail">
                {t('goals.progressLine', {
                  done: fmt.money(goal.targetAmount - state.toCollect),
                  target: fmt.money(goal.targetAmount),
                  date: shortDate(goal.targetDate, locale, today),
                })}
              </span>
              <span className={`row-detail tone-text tone-${status.tone}`}>{status.text}</span>
            </span>
          )
        } else {
          body = (
            <span className="row-main">
              <span className="row-label">{goal.name}</span>
              <span className={`row-detail tone-text tone-${status.tone}`}>{status.text}</span>
            </span>
          )
        }
        return (
          <div key={goal.id} className={`row-with-trailing goal-row${detailed ? ' goal-row-detailed' : ''} tone-${status.tone}`}>
            <button type="button" className={`row${detailed ? ' bar-row' : ''}`} onClick={() => navigate(`plan/goal/${goal.id}`)}>
              <span className="tx-emoji">{goal.emoji || DEFAULT_GOAL_EMOJI}</span>
              {body}
            </button>
            {state.toCollect > 0 && (
              <div className="row-trailing">
                <button type="button" className="button button-small" onClick={() => setOpenId(goal.id)}>
                  {t('goals.action.add')}
                </button>
              </div>
            )}
          </div>
        )
      })}
      {active && <GoalEntryDialog state={active} mode="add" onClose={() => setOpenId(null)} />}
    </>
  )
}
