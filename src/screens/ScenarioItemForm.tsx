import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { usePlan, type Plan } from '../app/plan'
import { usePlanText } from '../app/planText'
import { useFormat } from '../app/queries'
import { goUp } from '../app/router'
import { usePlanItemsById, useScenarios } from '../app/scenarios'
import { useToday } from '../app/today'
import { typeOptions } from '../app/typeOptions'
import { useViewMonth } from '../app/viewMonth'
import { SHARED_EMOJI } from '../components/Avatar'
import { ConfirmDialog } from '../components/Dialog'
import { Field, FieldGroup, Notice, Select, TextInput } from '../components/Fields'
import { Icon } from '../components/Icon'
import { Page, Section } from '../components/Page'
import { Segmented } from '../components/Segmented'
import { amountToText } from '../lib/amountInput'
import { amountFor } from '../lib/amounts'
import { buildTree } from '../lib/categories'
import { isIsoDate } from '../lib/date'
import { LIMITS } from '../lib/exchange'
import { longDate, monthPhrase, monthTitle, shortDate } from '../lib/format'
import { selectableMembers } from '../lib/members'
import { KINDS, SCHEDULE_UNITS, type Kind, type Scenario, type ScenarioItem, type ScenarioItemType, type Schedule, type ScheduleUnit } from '../lib/model'
import { decimalsOf, parseAmount } from '../lib/money'
import type { MonthKey } from '../lib/month'
import { monthsFrom } from '../lib/periods'
import { groupItems } from '../lib/plan'
import { EVERY_MAX, EVERY_MIN, PAYMENTS_MAX, paymentDate, paymentsCount, upcomingDates } from '../lib/schedule'
import { removeScenarioItem, saveScenarioItem, type ScenarioItemInput } from '../services/store'

const TYPES: readonly ScenarioItemType[] = ['add', 'stop', 'amount']
/** На скільки місяців уперед можна вибрати місяць, з якого діє зміна. */
const MONTHS_AHEAD = 24
/** Скільки найближчих дат показує підказка під розкладом. */
const PREVIEW_DATES = 3

/** Ціле число в межах `min…max` з тексту поля; `null`, якщо це не воно. */
function parseWhole(text: string, min: number, max: number): number | null {
  if (!/^\d{1,4}$/.test(text.trim())) return null
  const value = Number(text.trim())
  return value >= min && value <= max ? value : null
}

interface ScreenProps {
  scenarioId: string
  itemId?: string
}

/** Одна зміна у сценарії: нова чи правка наявної. */
export function ScenarioItemFormScreen({ scenarioId, itemId }: ScreenProps) {
  const { t, locale } = useI18n()
  const scenarios = useScenarios()
  const plan = usePlan()
  const back = `plan/scenario/${scenarioId}`
  const title = t(itemId ? 'scenario.item.edit' : 'scenario.item.new')

  if (!scenarios || !plan) {
    return (
      <Page title="" back={back}>
        {null}
      </Page>
    )
  }
  const scenario = scenarios.find((item) => item.id === scenarioId)
  if (!scenario) {
    return (
      <Page title={title} back="plan/scenarios">
        <Notice kind="error">{t('scenario.notFound')}</Notice>
      </Page>
    )
  }
  const existing = itemId ? (scenario.items.find((item) => item.id === itemId) ?? null) : null
  if (itemId && !existing) {
    return (
      <Page title={title} back={back}>
        <Notice kind="error">{t('scenario.item.notFound')}</Notice>
      </Page>
    )
  }
  if (scenario.appliedDate !== null) {
    return (
      <Page title={title} back={back}>
        <Notice>{t('scenario.appliedNote', { date: longDate(scenario.appliedDate, locale) })}</Notice>
      </Page>
    )
  }
  return <ItemForm key={itemId ?? 'new'} scenario={scenario} existing={existing} plan={plan} back={back} />
}

interface FormProps {
  scenario: Scenario
  existing: ScenarioItem | null
  plan: Plan
  back: string
}

function ItemForm({ scenario, existing, plan, back }: FormProps) {
  const { t, locale, categoryName } = useI18n()
  const { household, categories, members, categoryById, memberById } = useData()
  const fmt = useFormat()
  const today = useToday()
  const { current } = useViewMonth()
  const planText = usePlanText()
  const allPlanItems = usePlanItemsById()
  const base = household.baseCurrency

  const added = existing?.type === 'add' ? existing : null
  const changed = existing && existing.type !== 'add' ? existing : null

  const [type, setType] = useState<ScenarioItemType>(existing?.type ?? 'add')
  // «Додати»: нова витрата чи надходження.
  const [kind, setKind] = useState<Kind>(added?.kind ?? 'expense')
  const [categoryId, setCategoryId] = useState(added?.categoryId ?? '')
  const [name, setName] = useState(added?.name ?? '')
  const [amountText, setAmountText] = useState(() => (added ? amountToText(added.amount, decimalsOf(base), locale) : ''))
  const [memberId, setMemberId] = useState<string | null>(added?.memberId ?? null)
  const [unit, setUnit] = useState<ScheduleUnit>(added?.schedule.unit ?? 'month')
  const [everyText, setEveryText] = useState(String(added?.schedule.every ?? EVERY_MIN))
  const [anchorDate, setAnchorDate] = useState(added?.schedule.anchorDate ?? today)
  const [countText, setCountText] = useState(() => {
    const count = added ? paymentsCount(added.schedule, added.endDate) : null
    return count === null ? '' : String(count)
  })
  // «Вимкнути» й «Інша сума»: наявний платіж із плану.
  const [planItemId, setPlanItemId] = useState(changed?.planItemId ?? '')
  const [fromMonth, setFromMonth] = useState<MonthKey>(changed?.fromMonth ?? current)
  const target = plan.index.itemById.get(planItemId)
  const [newAmountText, setNewAmountText] = useState(() =>
    changed?.type === 'amount' ? amountToText(changed.amount, decimalsOf(plan.index.itemById.get(changed.planItemId)?.currency ?? base), locale) : '',
  )

  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // Назва й персонаж підставляються з типу, доки користувач не ввів своє.
  const touched = useRef({ name: Boolean(added), member: Boolean(added) })

  const repeats = unit !== 'once'
  const amount = parseAmount(amountText, decimalsOf(base))
  const every = repeats ? parseWhole(everyText, EVERY_MIN, EVERY_MAX) : EVERY_MIN
  const dateValid = isIsoDate(anchorDate)
  const schedule: Schedule = { unit, every: every ?? EVERY_MIN, anchorDate, weekendShift: added?.schedule.weekendShift ?? 'none' }
  const countGiven = repeats && countText.trim() !== ''
  const count = countGiven ? parseWhole(countText, 1, PAYMENTS_MAX) : null
  // Остання дата — це дата платежу з таким номером: кредит на 24 платежі закінчується на 24-й даті.
  const endDate = count !== null && dateValid && every !== null ? paymentDate(schedule, count) : null
  const newAmount = parseAmount(newAmountText, decimalsOf(target?.currency ?? base))

  const errors =
    type === 'add'
      ? {
          type: !categoryId,
          name: !name.trim(),
          amount: amount === null || amount <= 0,
          every: every === null,
          date: !dateValid,
          past: dateValid && !repeats && anchorDate < today,
          count: countGiven && count === null,
        }
      : {
          planItem: !planItemId,
          newAmount: type === 'amount' && (newAmount === null || newAmount <= 0),
        }
  const valid = !Object.values(errors).some(Boolean)
  const show = (failedField: boolean | undefined) => submitted && Boolean(failedField)

  const tree = useMemo(() => buildTree(categories, kind), [categories, kind])
  const typeChoices = useMemo(() => {
    const options = typeOptions(tree, categoryName)
    const chosen = categoryById.get(categoryId)
    // Архівний тип наявного пункту лишається у списку, щоб правка не змушувала його міняти.
    if (chosen && !options.some((option) => option.value === chosen.id)) {
      options.unshift({ value: chosen.id, label: `${chosen.emoji} ${categoryName(chosen)}`.trim() })
    }
    return categoryId ? options : [{ value: '', label: t('plan.form.chooseType') }, ...options]
  }, [tree, categoryName, categoryById, categoryId, t])

  /** Чинні платежі з плану за групами, як у розділі «Платежі»; призупинені вимикати нема чого. */
  const planChoices = useMemo(() => {
    const options = groupItems(plan.items)
      .filter((entry) => entry.group !== 'paused')
      .flatMap((entry) => entry.items)
      .map((item) => ({
        value: item.id,
        label: `${categoryById.get(item.categoryId)?.emoji ?? ''} ${item.name} · ${fmt.moneyIn(amountFor(item.amounts, current), item.currency)}`.trim(),
      }))
    // Платіж наявного пункту лишається у списку, навіть якщо його вже призупинено чи прибрано.
    if (planItemId && !options.some((option) => option.value === planItemId)) {
      options.unshift({ value: planItemId, label: (plan.index.itemById.get(planItemId) ?? allPlanItems?.get(planItemId))?.name ?? t('common.unknown') })
    }
    return planItemId ? options : [{ value: '', label: t('scenario.item.choosePlanItem') }, ...options]
  }, [plan.items, plan.index, allPlanItems, categoryById, fmt, current, planItemId, t])

  const monthChoices = useMemo(() => {
    const months = monthsFrom(current, MONTHS_AHEAD)
    // Давно складений пункт може починатися з місяця, що вже минув: він лишається вибраним.
    const all = months.includes(fromMonth) ? months : [fromMonth, ...months]
    return all.map((month) => ({ value: month, label: monthTitle(month, locale) }))
  }, [current, fromMonth, locale])

  const pickType = (id: string) => {
    setCategoryId(id)
    const category = categoryById.get(id)
    if (!category) return
    if (!touched.current.name) setName(categoryName(category))
    if (!touched.current.member) {
      const parent = category.parentId ? categoryById.get(category.parentId) : undefined
      const candidate = memberById.get(category.defaultMemberId ?? parent?.defaultMemberId ?? '')
      setMemberId(candidate && !candidate.archived ? candidate.id : null)
    }
  }

  const changeKind = (next: Kind) => {
    if (next === kind) return
    setKind(next)
    setCategoryId('')
    if (!touched.current.name) setName('')
  }

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setFailed(false)
    try {
      await action()
      goUp(back)
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  const save = () => {
    setSubmitted(true)
    if (!valid) return
    let input: ScenarioItemInput
    if (type === 'add') {
      if (amount === null) return
      input = { type, name, kind, categoryId, memberId, amount, schedule, endDate: repeats ? endDate : null }
    } else if (type === 'stop') {
      input = { type, planItemId, fromMonth }
    } else {
      if (newAmount === null) return
      input = { type, planItemId, fromMonth, amount: newAmount }
    }
    void run(() => saveScenarioItem(scenario.id, input, existing?.id))
  }

  const memberOptions = [
    { value: '', label: `${SHARED_EMOJI} ${t('common.shared')}` },
    ...selectableMembers(members, memberId).map((m) => ({ value: m.id, label: `${m.emoji} ${m.name}` })),
  ]
  const blur = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur()
  }
  const scheduleValid = every !== null && dateValid && !(countGiven && count === null)
  const nextDates = type === 'add' && scheduleValid ? upcomingDates(schedule, repeats ? endDate : null, today, PREVIEW_DATES) : null
  const noPlanItems = type !== 'add' && planChoices.every((option) => option.value === '')

  return (
    <Page
      title={t(existing ? 'scenario.item.edit' : 'scenario.item.new')}
      back={back}
      actions={
        existing && (
          <button type="button" className="icon-button danger" onClick={() => setConfirmDelete(true)} aria-label={t('common.remove')}>
            <Icon name="trash" />
          </button>
        )
      }
    >
      {!existing && (
        <Section>
          <div className="form-fields in-card">
            <FieldGroup label={t('scenario.item.type')} hint={t(`scenario.item.${type}Hint`)}>
              <Segmented<ScenarioItemType>
                label={t('scenario.item.type')}
                value={type}
                onChange={setType}
                options={TYPES.map((value) => ({ value, label: t(`scenario.item.type.${value}`) }))}
              />
            </FieldGroup>
          </div>
        </Section>
      )}
      {existing && <Notice>{t(`scenario.item.${type}Hint`)}</Notice>}

      {type === 'add' ? (
        <>
          <Section>
            <div className="form-fields in-card">
              <Segmented<Kind>
                label={t('records.filterKind')}
                value={kind}
                onChange={changeKind}
                options={KINDS.map((k) => ({ value: k, label: t(`kind.${k}`) }))}
              />

              <Field label={t('form.type')} error={show(errors.type) ? t('plan.form.typeRequired') : undefined}>
                {typeChoices.length > (categoryId ? 0 : 1) ? (
                  <Select value={categoryId} options={typeChoices} onChange={pickType} />
                ) : (
                  <span className="field-hint">{t('form.noTypes')}</span>
                )}
              </Field>

              <Field label={t('plan.form.name')} error={show(errors.name) ? t('plan.form.nameRequired') : undefined}>
                <TextInput
                  value={name}
                  maxLength={LIMITS.name}
                  placeholder={t('plan.form.namePlaceholder')}
                  autoCapitalize="sentences"
                  enterKeyHint="done"
                  onChange={(e) => {
                    touched.current.name = e.target.value !== ''
                    setName(e.target.value)
                  }}
                  onKeyDown={blur}
                />
              </Field>

              <Field label={t('plan.form.amount', { currency: base })} error={show(errors.amount) ? t('plan.form.amountInvalid') : undefined}>
                <TextInput
                  value={amountText}
                  inputMode="decimal"
                  placeholder="0"
                  enterKeyHint="done"
                  onChange={(e) => setAmountText(e.target.value)}
                  onKeyDown={blur}
                />
              </Field>

              <Field label={t('form.member')}>
                <Select
                  value={memberId ?? ''}
                  options={memberOptions}
                  onChange={(next) => {
                    touched.current.member = true
                    setMemberId(next || null)
                  }}
                />
              </Field>
            </div>
          </Section>

          <Section>
            <div className="form-fields in-card">
              <Field label={t('plan.form.repeat')}>
                <Select<ScheduleUnit>
                  value={unit}
                  options={SCHEDULE_UNITS.map((u) => ({ value: u, label: t(`plan.form.unit.${u}`) }))}
                  onChange={setUnit}
                />
              </Field>

              {unit !== 'once' && (
                <Field
                  label={t(`plan.form.every.${unit}`)}
                  error={show(errors.every) ? t('plan.form.numberInvalid', { min: EVERY_MIN, max: EVERY_MAX }) : undefined}
                >
                  <TextInput value={everyText} inputMode="numeric" enterKeyHint="done" onChange={(e) => setEveryText(e.target.value)} onKeyDown={blur} />
                </Field>
              )}

              <Field
                label={t(repeats ? 'plan.form.firstDate' : 'form.date')}
                hint={repeats && dateValid && anchorDate < today ? t('scenario.item.pastStartHint') : undefined}
                error={show(errors.past) ? t('scenario.item.pastDate') : undefined}
              >
                <input className="input" type="date" value={anchorDate} min={repeats ? undefined : today} onChange={(e) => setAnchorDate(e.target.value)} />
              </Field>

              {repeats && (
                <Field
                  label={t('scenario.item.count')}
                  hint={endDate ? t('scenario.item.lastDate', { date: longDate(endDate, locale) }) : t('scenario.item.countHint')}
                  error={show(errors.count) ? t('plan.form.numberInvalid', { min: 1, max: PAYMENTS_MAX }) : undefined}
                >
                  <TextInput
                    value={countText}
                    inputMode="numeric"
                    placeholder="∞"
                    enterKeyHint="done"
                    onChange={(e) => setCountText(e.target.value)}
                    onKeyDown={blur}
                  />
                </Field>
              )}

              {nextDates && (
                <div className="preview" role="status">
                  <strong>{planText.schedule(schedule)}</strong>
                  {nextDates.length > 0 ? (
                    <span>
                      {t('plan.form.preview')}: {nextDates.map((date) => shortDate(date, locale, today)).join(' · ')}
                    </span>
                  ) : (
                    <span>{t('plan.form.noDates')}</span>
                  )}
                </div>
              )}
            </div>
          </Section>
        </>
      ) : noPlanItems ? (
        <Notice>{t('scenario.item.noPlanItems')}</Notice>
      ) : (
        <Section>
          <div className="form-fields in-card">
            <Field label={t('scenario.item.planItem')} error={show(errors.planItem) ? t('scenario.item.planItemRequired') : undefined}>
              <Select value={planItemId} options={planChoices} onChange={setPlanItemId} />
            </Field>

            <Field label={t('scenario.item.fromMonth')} hint={t('scenario.item.fromMonthHint')}>
              <Select<MonthKey> value={fromMonth} options={monthChoices} onChange={setFromMonth} />
            </Field>

            {type === 'amount' && (
              <Field
                label={t('scenario.item.newAmount', { currency: target?.currency ?? base })}
                hint={
                  target
                    ? t('scenario.item.nowAmount', {
                        amount: `${fmt.moneyIn(amountFor(target.amounts, fromMonth), target.currency)} (${monthPhrase(fromMonth, locale)})`,
                      })
                    : undefined
                }
                error={show(errors.newAmount) ? t('plan.form.amountInvalid') : undefined}
              >
                <TextInput
                  value={newAmountText}
                  inputMode="decimal"
                  placeholder="0"
                  enterKeyHint="done"
                  onChange={(e) => setNewAmountText(e.target.value)}
                  onKeyDown={blur}
                />
              </Field>
            )}
          </div>
        </Section>
      )}

      {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}

      {!noPlanItems && (
        <div className="form-actions">
          <button type="button" className="button button-large" disabled={busy} onClick={save}>
            {t('common.save')}
          </button>
        </div>
      )}

      {confirmDelete && existing && (
        <ConfirmDialog
          title={t('scenario.item.deleteTitle')}
          confirmLabel={t('common.remove')}
          danger
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false)
            void run(() => removeScenarioItem(scenario.id, existing.id))
          }}
        />
      )}
    </Page>
  )
}
