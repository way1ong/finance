import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { usePlan } from '../app/plan'
import { useFormat } from '../app/queries'
import { navigate } from '../app/router'
import { UNRECORDED_EMOJI, checkIdOf } from '../lib/balance'
import { DEFAULT_GOAL_EMOJI } from '../lib/goals'
import type { Transaction } from '../lib/model'
import { SHARED_EMOJI } from './Avatar'

/** Рядок запису в списку: тип, примітка, чий, сума; для витрати зі збору — ще й збір. Дотик відкриває форму. */
export function TxRow({ tx }: { tx: Transaction }) {
  const { t, categoryName } = useI18n()
  const { categoryById, memberById, household } = useData()
  const goals = usePlan()?.goalIndex.goalById
  const fmt = useFormat()
  const amount = (
    <span>{fmt.money(tx.kind === 'income' ? tx.baseAmount : -tx.baseAmount, tx.kind === 'income' ? 'always' : 'auto')}</span>
  )

  // Незареєстровані транзакції — не запис, а різниця, знайдена звіркою: дотик відкриває звірку.
  const checkId = checkIdOf(tx)
  if (checkId !== null) {
    return (
      <button type="button" className="tx-row" onClick={() => navigate(`more/household/check/${checkId}`)}>
        <span className="tx-emoji">{UNRECORDED_EMOJI}</span>
        <span className="tx-main">
          <span className="tx-title tx-title-full">{t(`unrecorded.${tx.kind}`)}</span>
          <span className="tx-sub">
            {t('unrecorded.fromCheck')}
            {tx.note ? ` · ${tx.note}` : ''}
          </span>
        </span>
        <span className={`tx-amount ${tx.kind}`}>{amount}</span>
      </button>
    )
  }

  const category = categoryById.get(tx.categoryId)
  const parent = category?.parentId ? categoryById.get(category.parentId) : undefined
  const member = tx.memberId ? memberById.get(tx.memberId) : null
  const who = tx.memberId ? (member ? `${member.emoji} ${member.name}` : t('common.unknown')) : `${SHARED_EMOJI} ${t('common.shared')}`
  const foreign = tx.currency !== household.baseCurrency
  const goal = tx.goalId ? goals?.get(tx.goalId) : undefined

  return (
    <button type="button" className="tx-row" onClick={() => navigate(`records/${tx.id}`)}>
      <span className="tx-emoji">{category?.emoji || '•'}</span>
      <span className="tx-main">
        <span className="tx-title">
          {parent ? `${categoryName(parent)} · ` : ''}
          {categoryName(category)}
        </span>
        <span className="tx-sub">
          {who}
          {goal ? ` · ${goal.emoji || DEFAULT_GOAL_EMOJI} ${goal.name}` : ''}
          {tx.note ? ` · ${tx.note}` : ''}
        </span>
      </span>
      <span className={`tx-amount ${tx.kind}`}>
        {amount}
        {foreign && <small>{fmt.moneyIn(tx.amount, tx.currency)}</small>}
      </span>
    </button>
  )
}
