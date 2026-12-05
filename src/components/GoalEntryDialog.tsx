import { useEffect, useState } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { useMoneyNow } from '../app/plan'
import { useFormat } from '../app/queries'
import { useToday } from '../app/today'
import { amountToText } from '../lib/amountInput'
import { isIsoDate } from '../lib/date'
import { LIMITS } from '../lib/exchange'
import type { GoalState } from '../lib/goals'
import type { GoalEntry } from '../lib/model'
import { decimalsOf, parseAmount } from '../lib/money'
import { deleteGoalEntry, saveGoalEntry } from '../services/store'
import { Field, TextInput } from './Fields'

/** `add` — відкласти у збір, `take` — забрати частину відкладеного назад у вільний залишок. */
export type GoalEntryMode = 'add' | 'take'

interface GoalEntryDialogProps {
  state: GoalState
  mode: GoalEntryMode
  /** Внесок, що редагується; без нього вікно створює новий. */
  entry?: GoalEntry
  onClose: () => void
}

/**
 * Внесок до збору або повернення з нього. Сума «відкласти» вже підставлена: це те, що лишилось
 * відкласти цього місяця. Скільки це й чи вистачить вільного залишку, рахують `lib/goals.ts` і `lib/reserve.ts`.
 */
export function GoalEntryDialog({ state, mode, entry, onClose }: GoalEntryDialogProps) {
  const { t, locale } = useI18n()
  const { household } = useData()
  const fmt = useFormat()
  const today = useToday()
  const money = useMoneyNow()
  const decimals = decimalsOf(household.baseCurrency)
  const { goal } = state
  const adding = mode === 'add'

  const [text, setText] = useState(() => {
    if (entry) return amountToText(Math.abs(entry.amount), decimals, locale)
    return adding && state.toSaveNow > 0 ? amountToText(state.toSaveNow, decimals, locale) : ''
  })
  const [date, setDate] = useState(entry?.date ?? today)
  const [note, setNote] = useState(entry?.note ?? '')
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const amount = parseAmount(text, decimals)
  // Внесок, що редагується, уже врахований у відкладеному: порівнюється лише різниця.
  const before = entry?.amount ?? 0
  const available = state.saved + (before < 0 ? -before : 0)
  const invalid = amount === null || amount <= 0
  const tooMuch = !adding && !invalid && amount > available
  const dateInvalid = !isIsoDate(date) || date > today
  const delta = invalid ? 0 : (adding ? amount : -amount) - before
  const freeAfter = money ? money.reserve.free - delta : null

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setFailed(false)
    try {
      await action()
      onClose()
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  const save = () => {
    setSubmitted(true)
    if (invalid || tooMuch || dateInvalid || amount === null) return
    void run(() => saveGoalEntry({ goalId: goal.id, date, amount: adding ? amount : -amount, note }, entry?.id))
  }

  const title = entry ? t(adding ? 'goals.entry.editAdd' : 'goals.entry.editTake') : t(adding ? 'goals.entry.add' : 'goals.entry.take')
  const hint = adding
    ? state.toSaveNow > 0
      ? t('goals.entry.hintToSave', { amount: fmt.money(state.toSaveNow) })
      : state.toCollect > 0
        ? t('goals.entry.hintMonthDone', { amount: fmt.money(state.toCollect) })
        : t('goals.entry.hintCollected')
    : t('goals.entry.hintSaved', { amount: fmt.money(available) })

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        <div className="dialog-text">
          <p>
            {goal.emoji} {goal.name}
          </p>
        </div>

        <div className="form-fields dialog-fields">
          <Field
            label={t('plan.form.amount', { currency: household.baseCurrency })}
            hint={entry ? undefined : hint}
            error={
              submitted && invalid
                ? t('plan.form.amountInvalid')
                : submitted && tooMuch
                  ? t('goals.entry.tooMuch', { amount: fmt.money(available) })
                  : undefined
            }
          >
            <TextInput
              value={text}
              inputMode="decimal"
              placeholder="0"
              autoFocus
              enterKeyHint="done"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') save()
              }}
            />
          </Field>

          <Field label={t('form.date')} error={submitted && dateInvalid ? t('goals.entry.dateInvalid') : undefined}>
            <input className="input" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
          </Field>

          <Field label={t('form.note')}>
            <TextInput
              value={note}
              maxLength={LIMITS.note}
              enterKeyHint="done"
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
            />
          </Field>
        </div>

        {adding && delta > 0 && freeAfter !== null && freeAfter < 0 && (
          <p className="amount-note warn" role="status">
            {t('goals.entry.freeWarning', { amount: fmt.money(freeAfter) })}
          </p>
        )}
        {failed && (
          <p className="field-error" role="alert">
            {t('common.saveFailed')}
          </p>
        )}

        <div className="dialog-actions">
          <button type="button" className="button button-plain" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="button" disabled={busy} onClick={save}>
            {entry ? t('common.save') : t(adding ? 'goals.action.add' : 'goals.action.take')}
          </button>
        </div>
        {entry && (
          <button
            type="button"
            className="button button-plain button-danger dialog-delete"
            disabled={busy}
            onClick={() => (confirmDelete ? void run(() => deleteGoalEntry(entry.id)) : setConfirmDelete(true))}
          >
            {t(confirmDelete ? 'goals.entry.deleteConfirm' : 'common.delete')}
          </button>
        )}
      </div>
    </div>
  )
}
