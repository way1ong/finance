import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { usePlan } from '../app/plan'
import { usePlanText } from '../app/planText'
import { useFormat } from '../app/queries'
import { goUp, navigate } from '../app/router'
import { useToday } from '../app/today'
import { typeOptions } from '../app/typeOptions'
import { useViewMonth } from '../app/viewMonth'
import { SHARED_EMOJI } from '../components/Avatar'
import { ConfirmDialog } from '../components/Dialog'
import { Field, Notice, Select, TextInput } from '../components/Fields'
import { Icon } from '../components/Icon'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { Segmented } from '../components/Segmented'
import { SwitchRow } from '../components/SwitchRow'
import { amountToText } from '../lib/amountInput'
import { amountFor, normalizeAmounts } from '../lib/amounts'
import { buildTree } from '../lib/categories'
import { isIsoDate } from '../lib/date'
import { LIMITS } from '../lib/exchange'
import { formatRate, monthPhrase, monthTitle, shortDate } from '../lib/format'
import { normalizeLoanRate } from '../lib/loan'
import { canBeLoan, loanPlan } from '../lib/loanPlan'
import { selectableMembers } from '../lib/members'
import { KINDS, SCHEDULE_UNITS, WEEKEND_SHIFTS, type Kind, type PlanItem, type Schedule, type ScheduleUnit, type WeekendShift } from '../lib/model'
import { decimalsOf, parseAmount } from '../lib/money'
import { FIRST_MONTH, addMonths } from '../lib/month'
import { EVERY_MAX, EVERY_MIN, REMIND_DAYS_MAX, canSetAside, defaultRemindDays, rhythmOf, upcomingDates } from '../lib/schedule'
import { deletePlanItem, savePlanItem, setPlanItemActive } from '../services/store'

const BACK = 'plan/items'
/** Скільки найближчих дат показує підказка під розкладом. */
const PREVIEW_DATES = 3

type AmountFrom = 'this' | 'next' | 'always'

/** Ціле число в межах `min…max` з тексту поля; `null`, якщо це не воно. */
function parseWhole(text: string, min: number, max: number): number | null {
  if (!/^\d{1,4}$/.test(text.trim())) return null
  const value = Number(text.trim())
  return value >= min && value <= max ? value : null
}

/** Плановий платіж чи надходження: новий або правка наявного. */
export function PlanItemFormScreen({ id, query }: { id?: string; query: Record<string, string> }) {
  const { t } = useI18n()
  const plan = usePlan()
  const today = useToday()
  if (!plan) {
    return (
      <Page title="" back={BACK}>
        {null}
      </Page>
    )
  }
  const existing = id ? (plan.index.itemById.get(id) ?? null) : null
  if (id && !existing) {
    return (
      <Page title={t('plan.form.editExpense')} back={BACK}>
        <Notice kind="error">{t('plan.form.notFound')}</Notice>
      </Page>
    )
  }
  // Борг на сьогодні для рядка «Графік погашення»: рахується зі збереженого платежу, а не з полів форми.
  const debt = existing ? (loanPlan(existing, plan.index, plan.ctx, today)?.debt ?? null) : null
  return <ItemForm key={id ?? 'new'} existing={existing} query={query} debt={debt} />
}

function ItemForm({ existing, query, debt }: { existing: PlanItem | null; query: Record<string, string>; debt: number | null }) {
  const { t, locale, categoryName } = useI18n()
  const { household, categories, members, categoryById, memberById } = useData()
  const fmt = useFormat()
  const today = useToday()
  const { current } = useViewMonth()
  const planText = usePlanText()

  const [kind, setKind] = useState<Kind>(existing?.kind ?? (query.kind === 'income' ? 'income' : 'expense'))
  const [categoryId, setCategoryId] = useState(existing?.categoryId ?? '')
  const [name, setName] = useState(existing?.name ?? '')
  const [currency, setCurrency] = useState(existing?.currency ?? household.baseCurrency)
  // Сума, що діє цього місяця: саме її бачить і змінює користувач.
  const savedAmount = existing ? amountFor(existing.amounts, current) : null
  const [amountText, setAmountText] = useState(() =>
    existing && savedAmount !== null ? amountToText(savedAmount, decimalsOf(existing.currency), locale) : '',
  )
  const [amountFrom, setAmountFrom] = useState<AmountFrom>('this')
  const [memberId, setMemberId] = useState<string | null>(existing?.memberId ?? null)
  const [unit, setUnit] = useState<ScheduleUnit>(existing?.schedule.unit ?? 'month')
  const [everyText, setEveryText] = useState(String(existing?.schedule.every ?? EVERY_MIN))
  const [anchorDate, setAnchorDate] = useState(existing?.schedule.anchorDate ?? today)
  const [weekendShift, setWeekendShift] = useState<WeekendShift>(existing?.schedule.weekendShift ?? 'none')
  const [endDate, setEndDate] = useState(existing?.endDate ?? '')
  // `null` — користувач іще не вибирав: діє звичне значення для такого платежу.
  const [remindText, setRemindText] = useState<string | null>(existing ? String(existing.remindDays) : null)
  const [setAside, setSetAside] = useState(existing?.setAside ?? true)
  const [isLoan, setIsLoan] = useState(Boolean(existing?.loan))
  const [loanBalanceText, setLoanBalanceText] = useState(() =>
    existing?.loan ? amountToText(existing.loan.balance, decimalsOf(existing.currency), locale) : '',
  )
  const [loanDate, setLoanDate] = useState(existing?.loan?.date ?? today)
  const [loanRateText, setLoanRateText] = useState(() => (existing?.loan ? formatRate(existing.loan.rate, locale) : ''))
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // Назва й персонаж підставляються з типу, доки користувач не ввів своє.
  const touched = useRef({ name: Boolean(existing), member: Boolean(existing) })

  const decimals = decimalsOf(currency)
  const amount = parseAmount(amountText, decimals)
  const every = unit === 'once' ? EVERY_MIN : parseWhole(everyText, EVERY_MIN, EVERY_MAX)
  const schedule: Schedule = { unit, every: every ?? EVERY_MIN, anchorDate, weekendShift }
  const rhythm = rhythmOf(schedule)
  const remindDefault = defaultRemindDays(kind, rhythm)
  const remindDays = remindText === null ? remindDefault : parseWhole(remindText, 0, REMIND_DAYS_MAX)
  const canAside = canSetAside(kind, schedule)
  const repeats = unit !== 'once'
  // Кредит — витрата, що повторюється; графік рахується не для кожного розкладу.
  const loanOffered = kind === 'expense' && repeats
  const loanFits = canBeLoan(kind, schedule)
  const loanOn = isLoan && loanOffered && loanFits
  const loanBalance = parseAmount(loanBalanceText, decimals)
  const loanRate = normalizeLoanRate(loanRateText)

  const currencyChanged = existing !== null && currency !== existing.currency
  const amountChanged = existing !== null && (amount !== savedAmount || currencyChanged)
  const datesChanged =
    !existing || existing.schedule.unit !== unit || existing.schedule.every !== schedule.every || existing.schedule.anchorDate !== anchorDate

  const errors = {
    name: !name.trim(),
    type: !categoryId,
    amount: amount === null || amount <= 0,
    every: every === null,
    date: !isIsoDate(anchorDate),
    end: repeats && endDate !== '' && (!isIsoDate(endDate) || endDate < anchorDate),
    remind: remindDays === null,
    loanBalance: loanOn && (loanBalance === null || loanBalance <= 0),
    loanDate: loanOn && !isIsoDate(loanDate),
    loanRate: loanOn && loanRate === null,
  }
  const valid = !Object.values(errors).some(Boolean)

  const tree = useMemo(() => buildTree(categories, kind), [categories, kind])
  const typeChoices = useMemo(() => {
    const options = typeOptions(tree, categoryName)
    const chosen = categoryById.get(categoryId)
    // Архівний тип наявного платежу лишається у списку, щоб правка не змушувала його міняти.
    if (chosen && !options.some((option) => option.value === chosen.id)) {
      options.unshift({ value: chosen.id, label: `${chosen.emoji} ${categoryName(chosen)}`.trim() })
    }
    return categoryId ? options : [{ value: '', label: t('plan.form.chooseType') }, ...options]
  }, [tree, categoryName, categoryById, categoryId, t])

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

  const run = async <T,>(action: () => Promise<T>, then: (result: T) => void = () => goUp(BACK)) => {
    setBusy(true)
    setFailed(false)
    try {
      then(await action())
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  const save = () => {
    setSubmitted(true)
    if (!valid || amount === null || remindDays === null) return
    const from = amountFrom === 'always' || currencyChanged ? null : amountFrom === 'next' ? addMonths(current, 1) : current
    const loan = loanOn && loanBalance !== null && loanRate !== null ? { balance: loanBalance, date: loanDate, rate: loanRate } : null
    const before = existing?.loan
    const loanChanged = loan !== null && (!before || before.balance !== loan.balance || before.date !== loan.date || before.rate !== loan.rate)
    void run(
      () =>
        savePlanItem(
          {
            name,
            kind,
            categoryId,
            memberId,
            currency,
            amount: existing && !amountChanged ? null : amount,
            amountFrom: from,
            schedule,
            endDate: repeats && endDate ? endDate : null,
            setAside: canAside && setAside,
            remindDays,
            loan,
          },
          existing?.id,
        ),
      // Новий чи змінений кредит одразу показує свій графік: там видно, чи сходяться борг, ставка й платежі.
      (id) => {
        if (loanChanged && !fromLoan) navigate(`plan/item/${id}/loan`, { replace: true })
        else if (fromLoan && !loan) leaveLoan()
        else goUp(BACK)
      },
    )
  }

  const currencyOptions = [...new Set([...household.currencies, currency])].map((code) => ({ value: code, label: code }))
  const memberOptions = [
    { value: '', label: `${SHARED_EMOJI} ${t('common.shared')}` },
    ...selectableMembers(members, memberId).map((m) => ({ value: m.id, label: `${m.emoji} ${m.name}` })),
  ]
  const fromOptions: { value: AmountFrom; label: string }[] = [
    { value: 'this', label: t('plan.form.fromThisMonth', { month: monthPhrase(current, locale) }) },
    { value: 'next', label: t('plan.form.fromNextMonth', { month: monthPhrase(addMonths(current, 1), locale) }) },
    { value: 'always', label: t('plan.form.fromAlways') },
  ]
  const history = existing ? normalizeAmounts(existing.amounts) : []
  const scheduleValid = !errors.every && !errors.date && !errors.end
  const nextDates = scheduleValid ? upcomingDates(schedule, repeats && endDate ? endDate : null, today, PREVIEW_DATES) : null
  const blur = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur()
  }
  const show = (failedField: boolean) => submitted && failedField

  // Форму відкрито з графіка погашення: «Назад» і збереження повертають до нього.
  const fromLoan = query.from === 'loan'
  // Платіж прибрали або він перестав бути кредитом: графіка вже немає, тож повертатися нікуди — відкривається список.
  const leaveLoan = () => navigate(BACK, { replace: true })

  const title = existing
    ? t(kind === 'income' ? 'plan.form.editIncome' : 'plan.form.editExpense')
    : t(kind === 'income' ? 'plan.form.newIncome' : 'plan.form.newExpense')

  return (
    <Page
      title={title}
      back={BACK}
      actions={
        existing && (
          <button type="button" className="icon-button danger" onClick={() => setConfirmDelete(true)} aria-label={t('common.remove')}>
            <Icon name="trash" />
          </button>
        )
      }
    >
      {existing && !existing.active && <Notice>{t('plan.form.pausedHint')}</Notice>}

      {existing?.loan && existing.active && !fromLoan && (
        <Section>
          <ListRow
            icon="plan"
            label={t('loan.open')}
            detail={debt === null ? undefined : t('loan.listDebt', { amount: fmt.moneyIn(debt, existing.currency) })}
            chevron
            onClick={() => navigate(`plan/item/${existing.id}/loan`)}
          />
        </Section>
      )}

      <Section>
        <div className="form-fields in-card">
          {!existing && (
            <Segmented<Kind>
              label={t('records.filterKind')}
              value={kind}
              onChange={changeKind}
              options={KINDS.map((k) => ({ value: k, label: t(`kind.${k}`) }))}
            />
          )}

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

          <Field label={t('plan.form.amount', { currency })} error={show(errors.amount) ? t('plan.form.amountInvalid') : undefined}>
            <span className="input-row">
              <TextInput
                value={amountText}
                inputMode="decimal"
                placeholder="0"
                enterKeyHint="done"
                onChange={(e) => setAmountText(e.target.value)}
                onKeyDown={blur}
              />
              {currencyOptions.length > 1 && (
                <Select value={currency} options={currencyOptions} aria-label={t('form.currency')} onChange={setCurrency} />
              )}
            </span>
          </Field>

          {amountChanged && !currencyChanged && !errors.amount && (
            <Field label={t('plan.form.amountFrom')} hint={amountFrom === 'always' ? undefined : t('plan.form.amountFromHint')}>
              <Select<AmountFrom> value={amountFrom} options={fromOptions} onChange={setAmountFrom} />
            </Field>
          )}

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

      {history.length > 1 && existing && (
        <Section title={t('plan.form.amountHistory')}>
          {history.map((rule, i) => (
            <ListRow
              key={rule.fromMonth}
              label={
                i === 0 || rule.fromMonth === FIRST_MONTH
                  ? t('plan.form.amountFirst', { amount: fmt.moneyIn(rule.amount, existing.currency) })
                  : t('plan.form.amountSince', {
                      month: monthTitle(rule.fromMonth, locale),
                      amount: fmt.moneyIn(rule.amount, existing.currency),
                    })
              }
            />
          ))}
        </Section>
      )}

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
            hint={
              anchorDate < today && datesChanged
                ? t(repeats ? 'plan.form.pastHint' : 'plan.form.oncePastHint')
                : repeats
                  ? t('plan.form.firstDateHint')
                  : undefined
            }
          >
            <input className="input" type="date" value={anchorDate} onChange={(e) => setAnchorDate(e.target.value)} />
          </Field>

          <Field label={t('plan.form.weekend')}>
            <Select<WeekendShift>
              value={weekendShift}
              options={WEEKEND_SHIFTS.map((shift) => ({ value: shift, label: t(`plan.form.weekend.${shift}`) }))}
              onChange={setWeekendShift}
            />
          </Field>

          {repeats && (
            <Field
              label={t('plan.form.endDate')}
              hint={t('plan.form.endDateHint')}
              error={show(errors.end) ? t('plan.form.endInvalid') : undefined}
            >
              <span className="input-row">
                <input className="input" type="date" value={endDate} min={anchorDate} onChange={(e) => setEndDate(e.target.value)} />
                {endDate && (
                  <button type="button" className="button button-plain" onClick={() => setEndDate('')}>
                    {t('plan.form.clearDate')}
                  </button>
                )}
              </span>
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

      {loanOffered && (
        <Section title={t('loan.title')}>
          <div className="form-fields in-card">
            {loanFits ? (
              <SwitchRow label={t('loan.switch')} hint={t('loan.switchHint')} checked={isLoan} onChange={setIsLoan} />
            ) : (
              <span className="field-hint">{t('loan.unsupported')}</span>
            )}

            {loanOn && (
              <>
                <Field
                  label={t('loan.balance', { currency })}
                  hint={t('loan.balanceHint')}
                  error={show(errors.loanBalance) ? t('loan.balanceInvalid') : undefined}
                >
                  <TextInput
                    value={loanBalanceText}
                    inputMode="decimal"
                    placeholder="0"
                    enterKeyHint="done"
                    onChange={(e) => setLoanBalanceText(e.target.value)}
                    onKeyDown={blur}
                  />
                </Field>

                <Field label={t('loan.date')} hint={t('loan.dateHint')} error={show(errors.loanDate) ? t('loan.dateInvalid') : undefined}>
                  <input className="input" type="date" value={loanDate} onChange={(e) => setLoanDate(e.target.value)} />
                </Field>

                <Field label={t('loan.rate')} hint={t('loan.rateHint')} error={show(errors.loanRate) ? t('loan.rateInvalid') : undefined}>
                  <TextInput
                    value={loanRateText}
                    inputMode="decimal"
                    placeholder="0"
                    enterKeyHint="done"
                    onChange={(e) => setLoanRateText(e.target.value)}
                    onKeyDown={blur}
                  />
                </Field>
              </>
            )}
          </div>
        </Section>
      )}

      <Section>
        <div className="form-fields in-card">
          <Field
            label={t('plan.form.remind')}
            hint={t('plan.form.remindHint')}
            error={show(errors.remind) ? t('plan.form.numberInvalid', { min: 0, max: REMIND_DAYS_MAX }) : undefined}
          >
            <TextInput
              value={remindText ?? String(remindDefault)}
              inputMode="numeric"
              enterKeyHint="done"
              onChange={(e) => setRemindText(e.target.value)}
              onKeyDown={blur}
            />
          </Field>

          {canAside && <SwitchRow label={t('plan.form.setAside')} hint={t('plan.form.setAsideHint')} checked={setAside} onChange={setSetAside} />}
        </div>
      </Section>

      {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}

      <div className="form-actions">
        <button type="button" className="button button-large" disabled={busy} onClick={save}>
          {t('common.save')}
        </button>
        {existing && (
          <button
            type="button"
            className="button button-plain button-large"
            disabled={busy}
            onClick={() => void run(() => setPlanItemActive(existing.id, !existing.active))}
          >
            {t(existing.active ? 'plan.form.pause' : 'plan.form.resume')}
          </button>
        )}
      </div>

      {confirmDelete && existing && (
        <ConfirmDialog
          title={t('plan.form.deleteTitle')}
          confirmLabel={t('common.remove')}
          danger
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false)
            void run(() => deletePlanItem(existing.id), fromLoan ? leaveLoan : undefined)
          }}
        >
          {t('plan.form.deleteText')}
        </ConfirmDialog>
      )}
    </Page>
  )
}
