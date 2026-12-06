import { useMemo, useState } from 'react'
import { useData } from '../app/data'
import { useGoalText } from '../app/goalText'
import { useI18n } from '../app/i18n'
import { usePlan } from '../app/plan'
import { useFormat } from '../app/queries'
import { goUp, navigate, withQuery } from '../app/router'
import { useToday } from '../app/today'
import { typeOptions } from '../app/typeOptions'
import { SHARED_EMOJI } from '../components/Avatar'
import { ConfirmDialog } from '../components/Dialog'
import { EmojiPicker } from '../components/EmojiPicker'
import { Fab } from '../components/Fab'
import { Field, FieldGroup, Notice, Select, TextInput } from '../components/Fields'
import { GoalEntryDialog, type GoalEntryMode } from '../components/GoalEntryDialog'
import { GoalRows } from '../components/GoalRows'
import { Icon } from '../components/Icon'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { PlanTabs } from '../components/PlanTabs'
import { amountToText } from '../lib/amountInput'
import { buildTree } from '../lib/categories'
import { isIsoDate } from '../lib/date'
import { LIMITS } from '../lib/exchange'
import { longDate, monthTitle, shortDate } from '../lib/format'
import {
  DEFAULT_GOAL_EMOJI,
  GOAL_EMOJI,
  goalMoves,
  goalPurchaseMonth,
  goalState,
  goalsSaved,
  type GoalState,
} from '../lib/goals'
import { selectableMembers } from '../lib/members'
import type { Goal, GoalEntry } from '../lib/model'
import { decimalsOf, parseAmount } from '../lib/money'
import { budgetMonthOf } from '../lib/month'
import { deleteGoal, saveGoal, setGoalClosed } from '../services/store'

const BACK = 'plan/goals'

/** Усі збори: чинні з поступом і кнопкою «Відкласти», завершені окремо. */
export function GoalsScreen() {
  const { t, locale } = useI18n()
  const plan = usePlan()
  const fmt = useFormat()
  const today = useToday()

  if (!plan) return <Page title={t('tab.plan')}>{null}</Page>

  const active = plan.goals.filter((state) => !state.closed)
  const closed = plan.goals.filter((state) => state.closed)
  const saved = goalsSaved(plan.goals)

  return (
    <Page title={t('tab.plan')}>
      <PlanTabs active="goals" />

      {plan.goals.length === 0 && (
        <div className="card empty">
          <p>{t('goals.empty')}</p>
          <button type="button" className="button" onClick={() => navigate('plan/goal/new')}>
            {t('goals.add')}
          </button>
        </div>
      )}

      {active.length > 0 && (
        <Section
          title={t('goals.active')}
          action={saved > 0 ? <span className="section-sum">{t('goals.savedTotal', { amount: fmt.money(saved) })}</span> : undefined}
          hint={t('goals.hint')}
        >
          <GoalRows states={active} detailed />
        </Section>
      )}

      {closed.length > 0 && (
        <Section title={t('goals.closed')}>
          {closed.map((state) => (
            <ListRow
              key={state.goal.id}
              leading={<span className="tx-emoji">{state.goal.emoji || DEFAULT_GOAL_EMOJI}</span>}
              label={state.goal.name}
              detail={t('goals.closedLine', {
                date: shortDate(state.goal.closedDate ?? state.goal.targetDate, locale, today),
                amount: fmt.money(state.spent),
              })}
              chevron
              onClick={() => navigate(`plan/goal/${state.goal.id}`)}
            />
          ))}
        </Section>
      )}

      <Fab label={t('goals.add')} onClick={() => navigate('plan/goal/new')} />
    </Page>
  )
}

/** Вікно внеску, відкрите на екрані збору. */
type EntryWindow = { mode: GoalEntryMode; entry?: GoalEntry }

/** Один збір: числа, дії, план відкладувань по місяцях та історія внесків і витрат. */
export function GoalScreen({ id }: { id: string }) {
  const { t, tn, locale, categoryName } = useI18n()
  const plan = usePlan()
  const { categoryById, monthStarts } = useData()
  const fmt = useFormat()
  const today = useToday()
  const text = useGoalText()
  const [entryWindow, setEntryWindow] = useState<EntryWindow | null>(null)
  const [confirmClose, setConfirmClose] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [failed, setFailed] = useState(false)

  const state = plan?.goals.find((item) => item.goal.id === id)
  const moves = useMemo(() => (plan && state ? goalMoves(id, plan.goalIndex).reverse() : []), [plan, state, id])

  if (!plan) {
    return (
      <Page title="" back={BACK}>
        {null}
      </Page>
    )
  }
  if (!state) {
    return (
      <Page title={t('goals.title')} back={BACK}>
        <Notice kind="error">{t('goals.notFound')}</Notice>
      </Page>
    )
  }

  const { goal } = state
  const status = text.status(state)
  const current = budgetMonthOf(today, monthStarts)
  const purchaseMonth = goalPurchaseMonth(state, current)
  const showMinimum = !state.closed && state.toCollect > 0 && state.monthsLeft > 0
  // Плитки стоять по дві: коли їх непарна кількість, дата збору займає весь рядок.
  const tiles = (state.closed ? 1 : 3) + Number(showMinimum) + Number(state.spent > 0) + Number(!state.closed && state.spent > 0)

  const setClosed = async (closed: boolean) => {
    setConfirmClose(false)
    setFailed(false)
    try {
      await setGoalClosed(goal.id, closed)
    } catch {
      setFailed(true)
    }
  }

  const remove = async () => {
    setConfirmDelete(false)
    setFailed(false)
    try {
      await deleteGoal(goal.id)
      goUp(BACK)
    } catch {
      setFailed(true)
    }
  }

  return (
    <Page
      title={goal.name}
      back={BACK}
      actions={
        <button type="button" className="icon-button" onClick={() => navigate(`plan/goal/${goal.id}/edit`)} aria-label={t('goals.action.edit')}>
          <Icon name="edit" />
        </button>
      }
    >
      <div className="card goal-head">
        <span className="goal-emoji">{goal.emoji || DEFAULT_GOAL_EMOJI}</span>
        <div className="goal-head-main">
          <div className="bar-head">
            <span>
              {state.closed
                ? t('goals.spentOf', { spent: fmt.money(state.spent), target: fmt.money(goal.targetAmount) })
                : t('goals.progressOf', { done: fmt.money(goal.targetAmount - state.toCollect), target: fmt.money(goal.targetAmount) })}
            </span>
            <span className="bar-values">
              <strong>{fmt.percent(state.progress)}</strong>
            </span>
          </div>
          <span className="bar">
            <span style={{ width: `${Math.max(state.progress > 0 ? 2 : 0, state.progress * 100)}%` }} />
          </span>
          <span className={`row-detail tone-text tone-${status.tone}`}>{status.text}</span>
        </div>
      </div>

      <div className="summary">
        {!state.closed && (
          <>
            <div className="card metric">
              <span className="metric-label">{t('goals.metric.saved')}</span>
              <strong className="metric-value">{fmt.money(state.saved)}</strong>
            </div>
            <div className="card metric">
              <span className="metric-label">{t('goals.metric.toCollect')}</span>
              <strong className="metric-value">{fmt.money(state.toCollect)}</strong>
            </div>
          </>
        )}
        <div className={`card metric${tiles % 2 === 1 ? ' metric-wide' : ''}`}>
          <span className="metric-label">{t('goals.metric.date')}</span>
          <strong className="metric-value">{shortDate(goal.targetDate, locale, today)}</strong>
          {!state.closed && (
            <span className={`metric-note${state.pastDate ? ' neg' : ''}`}>
              {state.monthsLeft > 0 ? tn('goals.monthsLeft', state.monthsLeft) : t('goals.datePassed')}
            </span>
          )}
        </div>
        {showMinimum && (
          <div className="card metric">
            <span className="metric-label">{t('goals.metric.minimum')}</span>
            <strong className="metric-value">{fmt.money(state.minimum)}</strong>
          </div>
        )}
        {state.spent > 0 && (
          <div className="card metric">
            <span className="metric-label">{t('goals.metric.spent')}</span>
            <strong className="metric-value">{fmt.money(state.spent)}</strong>
          </div>
        )}
        {!state.closed && state.spent > 0 && (
          <div className="card metric">
            <span className="metric-label">{t('goals.metric.toSpend')}</span>
            <strong className="metric-value">{fmt.money(state.toSpend)}</strong>
          </div>
        )}
      </div>

      {state.late && (
        <div className="card callout callout-danger callout-long" role="status">
          <span className="callout-icon">
            <Icon name="warning" />
          </span>
          <div className="callout-main">
            <strong>{t('goals.lateTitle')}</strong>
            <p>{t('goals.lateText', { amount: fmt.money(state.toCollect) })}</p>
            <button type="button" className="button button-small" onClick={() => navigate(`plan/goal/${goal.id}/edit`)}>
              {t('goals.action.moveDate')}
            </button>
          </div>
        </div>
      )}

      {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}

      <div className="form-actions">
        {state.closed ? (
          <button type="button" className="button button-large" onClick={() => void setClosed(false)}>
            {t('goals.action.reopen')}
          </button>
        ) : (
          <>
            <button type="button" className="button button-large" onClick={() => setEntryWindow({ mode: 'add' })}>
              {t('goals.action.add')}
            </button>
            <div className="form-actions row-actions goal-actions">
              <button type="button" className="button button-plain" disabled={state.saved <= 0} onClick={() => setEntryWindow({ mode: 'take' })}>
                {t('goals.action.take')}
              </button>
              <button type="button" className="button button-plain" onClick={() => navigate(withQuery('records/new', { goal: goal.id }))}>
                {t('goals.action.spend')}
              </button>
            </div>
            <button type="button" className="button button-plain button-large" onClick={() => setConfirmClose(true)}>
              {t('goals.action.close')}
            </button>
          </>
        )}
      </div>

      {!state.closed && (state.schedule.length > 0 || purchaseMonth !== null) && (
        <Section title={t('goals.schedule')} hint={state.schedule.length > 0 ? t('goals.scheduleHint') : undefined}>
          {state.schedule.map((step, index) => (
            <ListRow
              key={step.month}
              label={monthTitle(step.month, locale)}
              detail={index === 0 ? t(step.amount > 0 ? 'goals.scheduleNow' : 'goals.scheduleDone') : undefined}
              value={<strong className="row-strong">{fmt.money(step.amount)}</strong>}
            />
          ))}
          {purchaseMonth !== null && (
            <ListRow
              leading={<span className="tx-emoji">{categoryById.get(goal.categoryId)?.emoji || '•'}</span>}
              label={t('goals.purchase')}
              detail={`${longDate(goal.targetDate, locale)} · ${categoryName(categoryById.get(goal.categoryId))}`}
              value={<span className="row-strong">{fmt.money(-state.toSpend)}</span>}
            />
          )}
        </Section>
      )}

      <Section title={t('goals.history')}>
        {moves.length === 0 && (
          <div className="row">
            <span className="row-main">
              <span className="row-detail">{t('goals.historyEmpty')}</span>
            </span>
          </div>
        )}
        {moves.map((move) => {
          if (move.expense) {
            const expense = move.expense
            const category = categoryById.get(expense.categoryId)
            return (
              <button key={expense.id} type="button" className="tx-row" onClick={() => navigate(`records/${expense.id}`)}>
                <span className="tx-emoji">{category?.emoji || '•'}</span>
                <span className="tx-main">
                  <span className="tx-title">{t('goals.move.expense')}</span>
                  <span className="tx-sub">
                    {[shortDate(expense.date, locale, today), categoryName(category), expense.note].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="tx-amount expense">
                  <span>{fmt.money(-expense.baseAmount)}</span>
                </span>
              </button>
            )
          }
          const entry = move.entry!
          const adding = entry.amount > 0
          return (
            <button
              key={entry.id}
              type="button"
              className="tx-row"
              onClick={() => setEntryWindow({ mode: adding ? 'add' : 'take', entry })}
            >
              <span className="tx-emoji">{adding ? '📥' : '📤'}</span>
              <span className="tx-main">
                <span className="tx-title">{t(adding ? 'goals.move.add' : 'goals.move.take')}</span>
                <span className="tx-sub">{[shortDate(entry.date, locale, today), entry.note].filter(Boolean).join(' · ')}</span>
              </span>
              <span className={`tx-amount${adding ? ' income' : ''}`}>
                <span>{fmt.money(entry.amount, 'always')}</span>
              </span>
            </button>
          )
        })}
      </Section>

      <button type="button" className="button button-plain button-danger button-large section-button" onClick={() => setConfirmDelete(true)}>
        {t('goals.action.delete')}
      </button>

      {entryWindow && (
        <GoalEntryDialog state={state} mode={entryWindow.mode} entry={entryWindow.entry} onClose={() => setEntryWindow(null)} />
      )}

      {confirmDelete && (
        <ConfirmDialog
          title={t('goals.deleteTitle')}
          confirmLabel={t('common.remove')}
          danger
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => void remove()}
        >
          {t('goals.deleteText')}
        </ConfirmDialog>
      )}

      {confirmClose && (
        <ConfirmDialog
          title={t('goals.closeTitle')}
          confirmLabel={t('goals.action.close')}
          onCancel={() => setConfirmClose(false)}
          onConfirm={() => void setClosed(true)}
        >
          {state.saved > 0 ? t('goals.closeText', { amount: fmt.money(state.saved) }) : t('goals.closeTextEmpty')}
        </ConfirmDialog>
      )}
    </Page>
  )
}

/** Збір: новий або правка наявного. */
export function GoalFormScreen({ id }: { id?: string }) {
  const { t } = useI18n()
  const plan = usePlan()
  const back = id ? `plan/goal/${id}` : BACK
  if (!plan) {
    return (
      <Page title="" back={back}>
        {null}
      </Page>
    )
  }
  const existing = id ? (plan.goalIndex.goalById.get(id) ?? null) : null
  if (id && !existing) {
    return (
      <Page title={t('goals.title')} back={BACK}>
        <Notice kind="error">{t('goals.notFound')}</Notice>
      </Page>
    )
  }
  return <GoalForm key={id ?? 'new'} existing={existing} back={back} />
}

function GoalForm({ existing, back }: { existing: Goal | null; back: string }) {
  const { t, tn, locale, categoryName } = useI18n()
  const plan = usePlan()!
  const { household, categories, members, monthStarts } = useData()
  const fmt = useFormat()
  const today = useToday()
  const decimals = decimalsOf(household.baseCurrency)

  const [name, setName] = useState(existing?.name ?? '')
  const [emoji, setEmoji] = useState<string>(existing?.emoji ?? DEFAULT_GOAL_EMOJI)
  const [amountText, setAmountText] = useState(() => (existing ? amountToText(existing.targetAmount, decimals, locale) : ''))
  const [targetDate, setTargetDate] = useState(existing?.targetDate ?? '')
  const [categoryId, setCategoryId] = useState(existing?.categoryId ?? '')
  const [memberId, setMemberId] = useState(existing?.memberId ?? '')
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const typeChoices = useMemo(() => {
    const options = typeOptions(buildTree(categories, 'expense'), categoryName)
    // Архівний тип наявного збору лишається у списку, доки його не змінили.
    const kept = existing ? categories.find((category) => category.id === existing.categoryId) : undefined
    if (kept && !options.some((option) => option.value === kept.id)) {
      options.unshift({ value: kept.id, label: `${kept.emoji ? `${kept.emoji} ` : ''}${categoryName(kept)}` })
    }
    return options
  }, [categories, categoryName, existing])

  const amount = parseAmount(amountText, decimals)
  // Дата, що вже минула, лишається лише там, де вона вже стояла: новій меті потрібна майбутня.
  const dateValid = isIsoDate(targetDate) && (targetDate >= today || targetDate === existing?.targetDate)
  const errors = {
    name: !name.trim(),
    amount: amount === null || amount <= 0,
    date: !dateValid,
    type: !categoryId,
  }
  const invalid = Object.values(errors).some(Boolean)

  /** Скільки доведеться відкладати щомісяця з цими сумою й датою. */
  const preview: GoalState | null = useMemo(() => {
    if (amount === null || amount <= 0 || !isIsoDate(targetDate) || targetDate < today) return null
    const draft: Goal = {
      ...(existing ?? {
        id: 'draft',
        rev: 'draft',
        baseRev: null,
        createdAt: '',
        updatedAt: '',
        createdBy: null,
        updatedBy: null,
        deleted: false,
        name: '',
        emoji: '',
        categoryId: '',
        memberId: null,
      }),
      targetAmount: amount,
      targetDate,
      closedDate: null,
    }
    return goalState(draft, plan.goalIndex, monthStarts, today)
  }, [amount, targetDate, today, existing, plan.goalIndex, monthStarts])

  const save = async () => {
    setSubmitted(true)
    if (invalid || amount === null) return
    setBusy(true)
    setFailed(false)
    try {
      await saveGoal({ name, emoji, targetAmount: amount, targetDate, categoryId, memberId: memberId || null }, existing?.id)
      goUp(back)
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  const memberOptions = [
    { value: '', label: `${SHARED_EMOJI} ${t('common.shared')}` },
    ...selectableMembers(members, existing?.memberId).map((member) => ({ value: member.id, label: `${member.emoji} ${member.name}` })),
  ]

  return (
    <Page title={existing ? t('goals.form.edit') : t('goals.form.new')} back={back}>
      <div className="form-fields">
        <Field label={t('plan.form.name')} error={submitted && errors.name ? t('plan.form.nameRequired') : undefined}>
          <TextInput
            value={name}
            maxLength={LIMITS.name}
            placeholder={t('goals.form.namePlaceholder')}
            autoFocus={!existing}
            autoCapitalize="sentences"
            enterKeyHint="done"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
          />
        </Field>

        <FieldGroup label={t('members.emoji')}>
          <EmojiPicker value={emoji} options={GOAL_EMOJI} onChange={setEmoji} />
        </FieldGroup>

        <Field
          label={t('goals.form.amount', { currency: household.baseCurrency })}
          error={submitted && errors.amount ? t('plan.form.amountInvalid') : undefined}
        >
          <TextInput
            value={amountText}
            inputMode="decimal"
            placeholder="0"
            enterKeyHint="done"
            onChange={(e) => setAmountText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
          />
        </Field>

        <Field
          label={t('goals.form.date')}
          hint={t('goals.form.dateHint')}
          error={submitted && errors.date ? t('goals.form.dateInvalid') : undefined}
        >
          <input className="input" type="date" value={targetDate} min={today} onChange={(e) => setTargetDate(e.target.value)} />
        </Field>

        {preview && preview.toCollect > 0 && (
          <div className="preview" role="status">
            <strong>{t('goals.form.preview', { amount: fmt.money(preview.minimum) })}</strong>
            <span>
              {tn('goals.monthsLeft', preview.monthsLeft)}
              {preview.toCollect < preview.goal.targetAmount && ` · ${t('goals.form.previewLeft', { amount: fmt.money(preview.toCollect) })}`}
            </span>
          </div>
        )}

        <Field
          label={t('goals.form.type')}
          hint={t('goals.form.typeHint')}
          error={submitted && errors.type ? t('plan.form.typeRequired') : undefined}
        >
          <Select
            value={categoryId}
            options={categoryId ? typeChoices : [{ value: '', label: t('plan.form.chooseType') }, ...typeChoices]}
            onChange={setCategoryId}
          />
        </Field>

        <Field label={t('goals.form.member')}>
          <Select value={memberId} options={memberOptions} onChange={setMemberId} />
        </Field>
      </div>

      {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}

      <div className="form-actions">
        <button type="button" className="button button-large" disabled={busy} onClick={() => void save()}>
          {t('common.save')}
        </button>
      </div>
    </Page>
  )
}
