import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { usePlan, type Plan } from '../app/plan'
import { useBalanceChecks, useFormat, useTransaction, useTransactions } from '../app/queries'
import { goUp } from '../app/router'
import { useToday } from '../app/today'
import { useTyping } from '../app/typing'
import { useViewMonth } from '../app/viewMonth'
import { SHARED_EMOJI } from '../components/Avatar'
import { Chip, DateChip, SelectChip } from '../components/Chip'
import { ConfirmDialog } from '../components/Dialog'
import { Notice } from '../components/Fields'
import { Icon } from '../components/Icon'
import { Keypad } from '../components/Keypad'
import { Segmented } from '../components/Segmented'
import { displayInput, fitDecimals, inputToMinor, minorToInput, pressKey, type AmountKey } from '../lib/amountInput'
import { balanceEffect, balanceOn, coveringCheck } from '../lib/balance'
import { buildTree } from '../lib/categories'
import { addDays, isIsoDate, type IsoDate } from '../lib/date'
import { LIMITS } from '../lib/exchange'
import { dateTime, formatRate, shortDate } from '../lib/format'
import { DEFAULT_GOAL_EMOJI } from '../lib/goals'
import { selectableMembers } from '../lib/members'
import { KINDS, RHYTHMS, type Category, type Kind, type Rhythm, type Transaction } from '../lib/model'
import { currencySymbol, decimalsOf, normalizeRate } from '../lib/money'
import { describeOccurrence } from '../lib/plan'
import { toBaseAmount } from '../lib/rates'
import { reserveFor, reserveWarning } from '../lib/reserve'
import { shiftWeekend } from '../lib/schedule'
import { recentCategoryIds } from '../lib/transactions'
import { addRate, deleteTransaction, saveTransaction } from '../services/store'

interface RecordFormProps {
  /** Запис для редагування; без нього форма створює новий. */
  id?: string
  query: Record<string, string>
}

/** Плановий платіж і дата за розкладом, за які запис є оплатою. */
interface PlanLink {
  planItemId: string
  dueDate: IsoDate
}

/**
 * З чим форма відкривається: наявний запис, оплата планового платежу (`?plan=<id>&due=<дата>`,
 * усе підставлено з плану, дата — сьогодні), витрата зі збору (`?goal=<id>`: тип і персонаж збору)
 * або порожній новий запис.
 */
function startValues(existing: Transaction | null, query: Record<string, string>, plan: Plan, baseCurrency: string, today: IsoDate) {
  if (existing) {
    return {
      kind: existing.kind,
      currency: existing.currency,
      input: minorToInput(existing.amount, decimalsOf(existing.currency)),
      categoryId: existing.categoryId as string | null,
      date: existing.date,
      memberId: existing.memberId,
      rhythm: existing.rhythm,
      note: existing.note,
      link: existing.planItemId && existing.dueDate ? ({ planItemId: existing.planItemId, dueDate: existing.dueDate } as PlanLink) : null,
      goalId: existing.goalId,
    }
  }
  const item = plan.index.itemById.get(query.plan ?? '')
  if (item && isIsoDate(query.due)) {
    const occurrence = describeOccurrence(item, query.due, plan.index, plan.ctx, today)
    return {
      kind: item.kind,
      currency: item.currency,
      input: minorToInput(occurrence.amount, decimalsOf(item.currency)),
      categoryId: item.categoryId as string | null,
      date: today,
      memberId: item.memberId,
      rhythm: item.rhythm,
      note: item.name,
      link: { planItemId: item.id, dueDate: query.due } as PlanLink | null,
      goalId: null as string | null,
    }
  }
  const goal = plan.goalIndex.goalById.get(query.goal ?? '')
  if (goal && goal.closedDate === null) {
    return {
      kind: 'expense' as Kind,
      currency: baseCurrency,
      input: '',
      categoryId: goal.categoryId as string | null,
      date: today,
      memberId: goal.memberId,
      rhythm: 'oneoff' as Rhythm,
      note: '',
      link: null as PlanLink | null,
      goalId: goal.id as string | null,
    }
  }
  return {
    kind: (query.kind === 'income' ? 'income' : 'expense') as Kind,
    currency: baseCurrency,
    input: '',
    categoryId: null as string | null,
    date: isIsoDate(query.date) ? query.date : today,
    memberId: null as string | null,
    rhythm: 'variable' as Rhythm,
    note: '',
    link: null as PlanLink | null,
    goalId: null as string | null,
  }
}

export function RecordForm({ id, query }: RecordFormProps) {
  const { t } = useI18n()
  const existing = useTransaction(id)
  const plan = usePlan()
  if (existing === undefined || !plan) return null
  if (id && (!existing || existing.deleted)) {
    return (
      <div className="form-screen">
        <FormHeader title={t('form.edit')} />
        <div className="page-body">
          <Notice kind="error">{t('form.notFound')}</Notice>
        </div>
      </div>
    )
  }
  return <Form key={id ?? 'new'} existing={existing} query={query} plan={plan} />
}

function FormHeader({ title, onDelete }: { title: string; onDelete?: () => void }) {
  const { t } = useI18n()
  return (
    <header className="page-header">
      <button type="button" className="icon-button" onClick={() => goUp('records')} aria-label={t('common.cancel')}>
        <Icon name="close" />
      </button>
      <h1>{title}</h1>
      {onDelete && (
        <div className="page-actions">
          <button type="button" className="icon-button danger" onClick={onDelete} aria-label={t('common.delete')}>
            <Icon name="trash" />
          </button>
        </div>
      )}
    </header>
  )
}

function Form({ existing, query, plan }: { existing: Transaction | null; query: Record<string, string>; plan: Plan }) {
  const { t, locale, categoryName } = useI18n()
  const { household, categories, members, rates, categoryById, memberById, reserveFund } = useData()
  const fmt = useFormat()
  const today = useToday()
  const { current } = useViewMonth()
  const all = useTransactions()
  const checks = useBalanceChecks()
  // Мить, з якою новий запис стає в один ряд зі звірками залишку; наявний запис має свою.
  const [openedAt] = useState(() => new Date().toISOString())

  const [start] = useState(() => startValues(existing, query, plan, household.baseCurrency, today))
  const [kind, setKind] = useState<Kind>(start.kind)
  const [currency, setCurrency] = useState(start.currency)
  const [input, setInput] = useState(start.input)
  const [categoryId, setCategoryId] = useState<string | null>(start.categoryId)
  const [date, setDate] = useState(start.date)
  const [memberId, setMemberId] = useState<string | null>(start.memberId)
  const [rhythm, setRhythm] = useState<Rhythm>(start.rhythm)
  const [note, setNote] = useState(start.note)
  // Зв'язок із плановим платежем: саме він робить раз «сплаченим».
  const [link, setLink] = useState<PlanLink | null>(start.link)
  // Збір, з якого зроблено витрату: вона зменшує відкладене в ньому.
  const [goalId, setGoalId] = useState<string | null>(start.goalId)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  // Доки пишеться примітка чи курс, клавіатура суми поступається місцем клавіатурі телефона.
  const { typing, start: startTyping, stop: stopTyping } = useTyping()
  const [rateEditing, setRateEditing] = useState(false)
  const [rateText, setRateText] = useState('')
  const [rateInvalid, setRateInvalid] = useState(false)
  // Явне прохання перерахувати вже збережену суму за чинним курсом.
  const [recalculate, setRecalculate] = useState(false)
  // Ритм і персонаж підставляються з типу, доки користувач не вибрав їх сам; в оплаті за планом вони вже взяті з платежу.
  const preset = Boolean(existing || start.link || start.goalId)
  const touched = useRef({ member: preset, rhythm: preset })

  const decimals = decimalsOf(currency)
  const amount = inputToMinor(input, decimals)
  const base = toBaseAmount(amount, currency, date, household.baseCurrency, rates)
  const foreign = currency !== household.baseCurrency
  // Сума в базовій валюті вже зафіксована й не зміниться, доки ті самі сума, валюта й дата.
  const keepsBase =
    existing !== null && !recalculate && existing.amount === amount && existing.currency === currency && existing.date === date
  const canSave = amount > 0 && categoryId !== null && (base !== null || keepsBase) && !saving

  /**
   * Що запис зробить із залишком: чи опустить його нижче резервного фонду і чи потрапляє
   * він у вже звірений період (тоді змінюється сума незареєстрованих, а не звірений залишок).
   */
  const impact = useMemo(() => {
    const baseAmount = keepsBase && existing ? existing.baseAmount : base?.baseAmount
    if (!all || !checks || amount <= 0 || baseAmount === undefined) return null
    const point = { date, createdAt: existing?.createdAt ?? openedAt }
    const before = existing ? balanceEffect(household, checks, existing, today) : 0
    const after = balanceEffect(household, checks, { ...point, kind, baseAmount }, today)
    const moneyChanged =
      !existing || existing.date !== date || existing.kind !== kind || existing.baseAmount !== baseAmount
    return {
      shortfall: reserveWarning(
        balanceOn(household, all, checks, today),
        after - before,
        reserveFor(current, reserveFund),
      ),
      covering: moneyChanged ? coveringCheck(household, checks, point) : null,
    }
  }, [all, checks, amount, base, keepsBase, existing, date, kind, openedAt, household, reserveFund, today, current])

  const tree = useMemo(() => buildTree(categories, kind), [categories, kind])
  const selected = categoryId ? categoryById.get(categoryId) : undefined
  // Вузол дерева з вибраним типом: сам тип верхнього рівня або батько вибраного підтипу.
  const selectedNode = tree.find((n) => n.category.id === categoryId || n.children.some((c) => c.id === categoryId))
  const selectedTop = selectedNode?.category
  const subtypes = selectedNode?.children ?? []

  /** Останні вживані типи зверху; архівний тип запису, що редагується, теж лишається видимим. */
  const quick = useMemo(() => {
    const ids = recentCategoryIds(all ?? [], kind, 4)
    const list = ids.map((cid) => categoryById.get(cid)).filter((c): c is Category => Boolean(c) && !c!.archived)
    const inTree = (c: Category) => tree.some((n) => n.category.id === c.id || n.children.some((s) => s.id === c.id))
    if (selected && selected.kind === kind && !inTree(selected) && !list.includes(selected)) list.unshift(selected)
    // Типи верхнього рівня й так стоять нижче: у швидких лишаються підтипи й архівні.
    return list.filter((c) => c.parentId || !inTree(c))
  }, [all, kind, categoryById, tree, selected])

  const pickCategory = (category: Category) => {
    setCategoryId(category.id)
    if (!touched.current.rhythm) setRhythm(category.defaultRhythm)
    if (!touched.current.member) {
      const parent = category.parentId ? categoryById.get(category.parentId) : undefined
      const candidate = memberById.get(category.defaultMemberId ?? parent?.defaultMemberId ?? '')
      setMemberId(candidate && !candidate.archived ? candidate.id : null)
    }
  }

  const changeKind = (next: Kind) => {
    if (next === kind) return
    setKind(next)
    setCategoryId(null)
  }

  const onKey = useCallback((key: AmountKey) => setInput((state) => pressKey(state, key, decimals)), [decimals])

  const save = useCallback(async () => {
    if (!canSave || !categoryId) return
    setSaving(true)
    setFailed(false)
    try {
      await saveTransaction(
        {
          date,
          kind,
          amount,
          currency,
          categoryId,
          rhythm,
          memberId,
          note,
          planItemId: link?.planItemId ?? null,
          dueDate: link?.dueDate ?? null,
          goalId: kind === 'expense' ? goalId : null,
        },
        existing?.id,
        { recalculate },
      )
      goUp('records')
    } catch {
      setFailed(true)
      setSaving(false)
    }
  }, [canSave, categoryId, date, kind, amount, currency, rhythm, memberId, note, link, goalId, existing?.id, recalculate])

  const closeRate = () => {
    setRateEditing(false)
    setRateText('')
    setRateInvalid(false)
    // Поле курсу зникає разом із фокусом, і події blur для нього може не бути.
    stopTyping()
  }

  /** Курс вводиться просто у формі: він діє з дати запису, і сума одразу перераховується. */
  const saveRate = async () => {
    if (!normalizeRate(rateText)) return setRateInvalid(true)
    try {
      await addRate(currency, date, rateText)
      closeRate()
    } catch {
      setRateInvalid(true)
    }
  }

  // Клавіатура комп'ютера: цифри, кома, Backspace, Enter.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (/^\d$/.test(e.key)) onKey(e.key as AmountKey)
      else if (e.key === ',' || e.key === '.') onKey('sep')
      else if (e.key === 'Backspace') onKey('back')
      else if (e.key === 'Enter') void save()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onKey, save])

  // Доки в списку лише базова валюта, перемикача валюти у формі немає: біля суми стоїть лише її позначка.
  const currencyOptions = [...new Set([...household.currencies, currency])].map((c) => ({ value: c, label: c }))
  const memberOptions = [
    { value: '', label: `${SHARED_EMOJI} ${t('common.shared')}` },
    ...selectableMembers(members, memberId).map((m) => ({ value: m.id, label: `${m.emoji} ${m.name}` })),
  ]
  const rhythmOptions = RHYTHMS.map((r) => ({ value: r, label: t(`rhythm.${r}`) }))
  const dateText =
    date === today ? t('common.today') : date === addDays(today, -1) ? t('common.yesterday') : shortDate(date, locale, today)

  // Платіж, за який це оплата; якщо його вже прибрали з плану, зв'язок лишається в записі, але рядка про нього немає.
  const linkedItem = link ? plan.index.itemById.get(link.planItemId) : undefined
  const linked = link && linkedItem ? describeOccurrence(linkedItem, link.dueDate, plan.index, plan.ctx, today) : null
  // Збори для вибору: чинні й той, що вже стоїть у записі, навіть якщо його завершили.
  const goalChoices = plan.goals.filter((state) => !state.closed || state.goal.id === goalId)
  const fromGoal = kind === 'expense' && goalId ? goalChoices.find((state) => state.goal.id === goalId) : undefined
  const goalOptions = [
    { value: '', label: t('form.noGoal') },
    ...goalChoices.map((state) => ({ value: state.goal.id, label: `${state.goal.emoji || DEFAULT_GOAL_EMOJI} ${state.goal.name}` })),
  ]
  // Скільки з цієї витрати покриє відкладене у зборі; у наявному записі це вже враховано.
  const goalBase = keepsBase && existing ? existing.baseAmount : (base?.baseAmount ?? 0)
  const goalNote =
    fromGoal && !existing && !fromGoal.closed
      ? goalBase > fromGoal.saved
        ? t('form.goalShort', { saved: fmt.money(fromGoal.saved), rest: fmt.money(goalBase - fromGoal.saved) })
        : t('form.goalSaved', { amount: fmt.money(fromGoal.saved) })
      : null
  const title = existing
    ? t('form.edit')
    : linked
      ? t(kind === 'income' ? 'form.planPayIncome' : 'form.planPayExpense')
      : kind === 'income'
        ? t('form.newIncome')
        : start.goalId && fromGoal
          ? t('form.fromGoal')
          : t('form.newExpense')
  const author = (memberId_: string | null) => (memberId_ && memberById.get(memberId_)?.name) || t('common.unknown')

  return (
    <div className="form-screen">
      <FormHeader title={title} onDelete={existing ? () => setConfirmDelete(true) : undefined} />

      <div className="form-body">
        {/* Вид оплати за планом задає сам платіж. */}
        {linked ? (
          <p className="plan-link" role="status">
            <span>
              {t('form.planLink', {
                name: linked.item.name,
                date: shortDate(shiftWeekend(linked.dueDate, linked.item.schedule.weekendShift), locale, today),
              })}
            </span>
            <button type="button" className="link" onClick={() => setLink(null)}>
              {t('form.planUnlink')}
            </button>
          </p>
        ) : (
          <Segmented<Kind>
            label={t('records.filterKind')}
            value={kind}
            onChange={changeKind}
            options={KINDS.map((k) => ({ value: k, label: t(`kind.${k}`) }))}
          />
        )}

        <div className={`amount-row${currencyOptions.length > 1 ? '' : ' plain'}`}>
          <output className={`amount-display ${kind}${amount === 0 ? ' empty' : ''}`} aria-label={t('form.amount')}>
            {displayInput(input, locale)}
          </output>
          {currencyOptions.length > 1 ? (
            <SelectChip
              label={t('form.currency')}
              value={currency}
              options={currencyOptions}
              onChange={(next) => {
                setCurrency(next)
                setInput((state) => fitDecimals(state, decimalsOf(next)))
                closeRate()
              }}
            />
          ) : (
            <span className="amount-unit">{currencySymbol(currency, locale)}</span>
          )}
        </div>
        {foreign && keepsBase && existing && (
          <p className="amount-note">
            {t('form.fixedInfo', { amount: fmt.money(existing.baseAmount) })}
            {base && base.baseAmount !== existing.baseAmount && (
              <>
                {' · '}
                <button type="button" className="link" onClick={() => setRecalculate(true)}>
                  {t('form.recalculate', { rate: formatRate(base.rate ?? '1', locale) })}
                </button>
              </>
            )}
          </p>
        )}
        {foreign && !keepsBase && base && amount > 0 && !rateEditing && (
          <p className="amount-note">
            {t('form.rateInfo', { amount: fmt.money(base.baseAmount), rate: formatRate(base.rate ?? '1', locale) })}
            {' · '}
            <button type="button" className="link" onClick={() => setRateEditing(true)}>
              {t('form.changeRate')}
            </button>
          </p>
        )}
        {foreign && !keepsBase && !base && <Notice kind="error">{t('form.noRate', { currency })}</Notice>}
        {foreign && !keepsBase && (!base || rateEditing) && (
          <div className="rate-inline">
            <div className="rate-inline-row">
              <span>1 {currency} =</span>
              <input
                className="input"
                inputMode="decimal"
                value={rateText}
                placeholder={base?.rate ? formatRate(base.rate, locale) : '0'}
                aria-label={t('currencies.rate')}
                enterKeyHint="done"
                onChange={(e) => setRateText(e.target.value)}
                onFocus={startTyping}
                onBlur={stopTyping}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void saveRate()
                }}
              />
              <span>{household.baseCurrency}</span>
            </div>
            {rateInvalid && (
              <span className="field-error" role="alert">
                {t('currencies.invalidRate')}
              </span>
            )}
            <span className="field-hint">{t('form.rateFrom', { date: shortDate(date, locale, today) })}</span>
            <div className="rate-inline-row">
              {base && (
                <button type="button" className="button button-small button-plain" onClick={closeRate}>
                  {t('common.cancel')}
                </button>
              )}
              <button type="button" className="button button-small" onClick={() => void saveRate()}>
                {t('form.saveRate')}
              </button>
            </div>
          </div>
        )}
        {/* Після рядка про курс: попередження рахується вже з перерахованої суми. */}
        {impact && impact.shortfall > 0 && (
          <p className="amount-note warn" role="status">
            {t('form.reserveWarning', { amount: fmt.money(impact.shortfall) })}
          </p>
        )}
        {impact?.covering && (
          <p className="amount-note" role="status">
            {t('form.beforeCheck', { date: shortDate(impact.covering.date, locale, today) })}
          </p>
        )}
        {goalNote && (
          <p className="amount-note" role="status">
            {goalNote}
          </p>
        )}

        <div className="chips" role="group" aria-label={t('form.type')}>
          {quick.map((c) => (
            <Chip key={`q-${c.id}`} emoji={c.emoji} selected={c.id === categoryId} onClick={() => pickCategory(c)} muted={c.archived}>
              {categoryName(c)}
            </Chip>
          ))}
          {quick.length > 0 && <span className="chips-break" />}
          {tree.map(({ category }) => (
            <Chip
              key={category.id}
              emoji={category.emoji}
              selected={category.id === selectedTop?.id}
              onClick={() => pickCategory(category)}
            >
              {categoryName(category)}
            </Chip>
          ))}
          {tree.length === 0 && <p className="empty-text">{t('form.noTypes')}</p>}
        </div>

        {subtypes.length > 0 && selectedTop && (
          <div className="chips chips-sub" role="group" aria-label={categoryName(selectedTop)}>
            <Chip selected={categoryId === selectedTop.id} onClick={() => pickCategory(selectedTop)}>
              {t('form.general')}
            </Chip>
            {subtypes.map((c) => (
              <Chip key={c.id} emoji={c.emoji} selected={c.id === categoryId} onClick={() => pickCategory(c)}>
                {categoryName(c)}
              </Chip>
            ))}
          </div>
        )}

        <div className="chips chips-details">
          <DateChip label={t('form.date')} value={date} text={dateText} onChange={setDate} />
          <SelectChip
            label={t('form.member')}
            value={memberId ?? ''}
            options={memberOptions}
            onChange={(next) => {
              touched.current.member = true
              setMemberId(next || null)
            }}
          />
          <SelectChip
            label={t('form.rhythm')}
            value={rhythm}
            options={rhythmOptions}
            text={t(`rhythmShort.${rhythm}`)}
            emoji="🔁"
            onChange={(next) => {
              touched.current.rhythm = true
              setRhythm(next)
            }}
          />
          {/* Збір вибирається лише для витрати й лише коли є з чого вибирати. */}
          {kind === 'expense' && goalChoices.length > 0 && (
            <SelectChip
              label={t('form.goal')}
              value={fromGoal?.goal.id ?? ''}
              options={goalOptions}
              text={fromGoal ? fromGoal.goal.name : t('form.goal')}
              emoji={fromGoal ? fromGoal.goal.emoji || DEFAULT_GOAL_EMOJI : DEFAULT_GOAL_EMOJI}
              active={Boolean(fromGoal)}
              onChange={(next) => setGoalId(next || null)}
            />
          )}
        </div>

        <input
          className="input"
          value={note}
          maxLength={LIMITS.note}
          placeholder={t('form.note')}
          aria-label={t('form.note')}
          enterKeyHint="done"
          onChange={(e) => setNote(e.target.value)}
          onFocus={startTyping}
          onBlur={stopTyping}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />

        {existing && (
          <p className="form-meta">
            {t('form.createdBy', { name: author(existing.createdBy), time: dateTime(existing.createdAt, locale) })}
            {existing.updatedAt !== existing.createdAt && (
              <>
                <br />
                {t('form.updatedBy', { name: author(existing.updatedBy), time: dateTime(existing.updatedAt, locale) })}
              </>
            )}
          </p>
        )}
        {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}
      </div>

      <div className="form-bottom">
        {!typing && <Keypad onKey={onKey} allowSeparator={decimals > 0} />}
        <button type="button" className="button button-large" disabled={!canSave} onClick={() => void save()}>
          {t('common.save')}
        </button>
      </div>

      {confirmDelete && existing && (
        <ConfirmDialog
          title={t('form.deleteTitle')}
          confirmLabel={t('common.delete')}
          danger
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            void deleteTransaction(existing.id).then(() => goUp('records'))
          }}
        >
          {t('form.deleteText')}
        </ConfirmDialog>
      )}
    </div>
  )
}
