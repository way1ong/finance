import { useMemo, useState } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { usePlan } from '../app/plan'
import { useFormat, useLedger } from '../app/queries'
import { goUp, navigate } from '../app/router'
import { useToday } from '../app/today'
import { typeOptions } from '../app/typeOptions'
import { useViewMonth } from '../app/viewMonth'
import { ConfirmDialog } from '../components/Dialog'
import { Field, Notice, Select, TextInput } from '../components/Fields'
import { MonthNav } from '../components/MonthNav'
import { Page, Section } from '../components/Page'
import { PlanTabs } from '../components/PlanTabs'
import { amountToText } from '../lib/amountInput'
import { averageSpent, budgetLines, hasLimit, limitFor, monthProgress } from '../lib/budgets'
import { buildTree } from '../lib/categories'
import { AVERAGE_MONTHS } from '../lib/forecast'
import { monthPhrase } from '../lib/format'
import { decimalsOf, parseAmount } from '../lib/money'
import { addMonths } from '../lib/month'
import { dataStart, fullMonths } from '../lib/periods'
import { saveBudget } from '../services/store'

const BACK = 'plan/limits'

/** Ліміти відкритого місяця: план і факт по змінних витратах типу, у валюті й у відсотках. */
export function LimitsScreen() {
  const { t, categoryName } = useI18n()
  const plan = usePlan()
  const ledger = useLedger()
  const { categories, categoryById } = useData()
  const { month, range, isCurrent } = useViewMonth()
  const fmt = useFormat()
  const today = useToday()

  const lines = useMemo(
    () => (plan && ledger ? budgetLines(plan.budgets, categories, ledger.entries, month, range) : null),
    [plan, ledger, categories, month, range],
  )
  if (!lines) return <Page header={<MonthNav />}>{null}</Page>

  const progress = monthProgress(today, range)

  return (
    <Page header={<MonthNav />}>
      <PlanTabs active="limits" />

      {lines.length === 0 ? (
        <div className="card empty">
          <p>{t('limits.empty')}</p>
          <p>{t('limits.hint')}</p>
          <button type="button" className="button" onClick={() => navigate('plan/limit/new')}>
            {t('limits.add')}
          </button>
        </div>
      ) : (
        <>
          <Section hint={isCurrent ? t('limits.monthPassed', { percent: fmt.percent(progress) }) : t('limits.hint')}>
            {lines.map((line) => {
              const category = categoryById.get(line.categoryId)
              const parent = category?.parentId ? categoryById.get(category.parentId) : undefined
              const over = line.left < 0
              return (
                <button key={line.categoryId} type="button" className="row bar-row" onClick={() => navigate(`plan/limit/${line.categoryId}`)}>
                  <span className="tx-emoji">{category?.emoji || '•'}</span>
                  <span className="row-main">
                    <span className="bar-head">
                      <span className="row-label">
                        {parent ? `${categoryName(parent)} · ` : ''}
                        {categoryName(category)}
                      </span>
                      <span className="bar-values">
                        <strong className={over ? 'neg' : ''}>{fmt.percent(line.used)}</strong>
                      </span>
                    </span>
                    <span className={`bar limit-bar${over ? ' over' : ''}`}>
                      <span style={{ width: `${Math.min(100, Math.max(line.spent > 0 ? 2 : 0, (line.used ?? 0) * 100))}%` }} />
                      {isCurrent && <i style={{ left: `${progress * 100}%` }} />}
                    </span>
                    <span className="row-detail">
                      {t('limits.spent', { spent: fmt.money(line.spent), limit: fmt.money(line.limit) })}
                      {' · '}
                      <span className={over ? 'neg' : ''}>
                        {over ? t('limits.over', { amount: fmt.money(-line.left) }) : t('limits.left', { amount: fmt.money(line.left) })}
                      </span>
                    </span>
                  </span>
                </button>
              )
            })}
          </Section>
          <button type="button" className="button button-plain button-large section-button" onClick={() => navigate('plan/limit/new')}>
            {t('limits.add')}
          </button>
        </>
      )}
    </Page>
  )
}

type LimitFrom = 'this' | 'next'

/** Ліміт типу: новий або зміна наявного. Нова сума діє з вибраного місяця, минулі місяці лишаються як були. */
export function LimitFormScreen({ categoryId }: { categoryId?: string }) {
  const { t, locale, categoryName } = useI18n()
  const plan = usePlan()
  const ledger = useLedger()
  const { household, categories, categoryById, monthStarts } = useData()
  const { current } = useViewMonth()
  const fmt = useFormat()
  const today = useToday()
  const decimals = decimalsOf(household.baseCurrency)

  const [chosen, setChosen] = useState('')
  // `null` — поле ще не чіпали: у ньому стоїть чинний ліміт.
  const [text, setText] = useState<string | null>(null)
  const [from, setFrom] = useState<LimitFrom>('this')
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)

  const id = categoryId ?? chosen
  const category = categoryById.get(id)
  const budget = plan?.budgets.find((item) => item.categoryId === id)
  const saved = budget ? limitFor(budget, current) : 0
  const typeChoices = useMemo(() => {
    if (!plan) return []
    const taken = new Set(plan.budgets.filter((item) => hasLimit(item, current)).map((item) => item.categoryId))
    return typeOptions(buildTree(categories, 'expense'), categoryName).filter((option) => !taken.has(option.value))
  }, [plan, categories, categoryName, current])

  const average = useMemo(() => {
    if (!ledger || !id) return null
    const months = fullMonths(dataStart(household, ledger.transactions), today, monthStarts).slice(-AVERAGE_MONTHS)
    return averageSpent(ledger.entries, categories, id, months, monthStarts)
  }, [ledger, id, household, today, monthStarts, categories])

  const title = categoryId ? t('limits.form.edit', { name: categoryName(category) }) : t('limits.form.new')
  if (!plan || !ledger) {
    return (
      <Page title={title} back={BACK}>
        {null}
      </Page>
    )
  }
  if (categoryId && (!category || category.kind !== 'expense')) {
    return (
      <Page title={t('limits.form.new')} back={BACK}>
        <Notice kind="error">{t('common.notFound')}</Notice>
      </Page>
    )
  }

  const value = text ?? (saved > 0 ? amountToText(saved, decimals, locale) : '')
  const amount = parseAmount(value, decimals)
  const invalid = amount === null || amount <= 0
  const canRemove = budget !== undefined && hasLimit(budget, current)

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setFailed(false)
    try {
      await action()
      goUp(BACK)
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  const save = () => {
    setSubmitted(true)
    if (!id || invalid || amount === null) return
    void run(() => saveBudget(id, amount, from === 'next' ? addMonths(current, 1) : current))
  }

  const fromOptions: { value: LimitFrom; label: string }[] = [
    { value: 'this', label: t('plan.form.fromThisMonth', { month: monthPhrase(current, locale) }) },
    { value: 'next', label: t('plan.form.fromNextMonth', { month: monthPhrase(addMonths(current, 1), locale) }) },
  ]

  return (
    <Page title={title} back={BACK}>
      {!categoryId && typeChoices.length === 0 ? (
        <Notice>{t('limits.form.noTypes')}</Notice>
      ) : (
        <>
          <Section hint={t('limits.hint')}>
            <div className="form-fields in-card">
              {!categoryId && (
                <Field label={t('form.type')} error={submitted && !id ? t('plan.form.typeRequired') : undefined}>
                  <Select
                    value={chosen}
                    options={chosen ? typeChoices : [{ value: '', label: t('plan.form.chooseType') }, ...typeChoices]}
                    onChange={setChosen}
                  />
                </Field>
              )}

              <Field
                label={t('limits.form.amount', { currency: household.baseCurrency })}
                hint={average !== null && average > 0 ? t('limits.form.average', { amount: fmt.money(average) }) : undefined}
                error={submitted && invalid ? t('plan.form.amountInvalid') : undefined}
              >
                <TextInput
                  value={value}
                  inputMode="decimal"
                  placeholder="0"
                  enterKeyHint="done"
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                  }}
                />
              </Field>

              <Field label={t('limits.form.from')} hint={t('limits.form.hint')}>
                <Select<LimitFrom> value={from} options={fromOptions} onChange={setFrom} />
              </Field>
            </div>
          </Section>

          {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}

          <div className="form-actions">
            <button type="button" className="button button-large" disabled={busy} onClick={save}>
              {t('common.save')}
            </button>
            {canRemove && (
              <button type="button" className="button button-plain button-danger button-large" disabled={busy} onClick={() => setConfirmRemove(true)}>
                {t('limits.form.remove')}
              </button>
            )}
          </div>
        </>
      )}

      {confirmRemove && id && (
        <ConfirmDialog
          title={t('limits.form.removeTitle')}
          confirmLabel={t('common.remove')}
          danger
          onCancel={() => setConfirmRemove(false)}
          onConfirm={() => {
            setConfirmRemove(false)
            void run(() => saveBudget(id, 0, current))
          }}
        >
          {t('limits.form.removeText')}
        </ConfirmDialog>
      )}
    </Page>
  )
}
