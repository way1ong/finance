import { useEffect, useMemo, useRef, useState } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { usePlan } from '../app/plan'
import { useBalanceChecks, useFormat, useTransactions } from '../app/queries'
import { goUp, navigate } from '../app/router'
import { finishStatement, setStatementChoices, useStatementSession, type SetupSource } from '../app/statementSession'
import { useToday } from '../app/today'
import { typeOptions } from '../app/typeOptions'
import { SHARED_EMOJI } from '../components/Avatar'
import { SelectChip } from '../components/Chip'
import { Field, Notice, Select, type Option } from '../components/Fields'
import { Icon } from '../components/Icon'
import type { MessageKey } from '../i18n/dictionaries'
import { buildTree } from '../lib/categories'
import { addDays } from '../lib/date'
import { dateRange, shortDate } from '../lib/format'
import { selectableMembers } from '../lib/members'
import type { Kind } from '../lib/model'
import { decimalsOf } from '../lib/money'
import { listOccurrences } from '../lib/plan'
import { readStatement, type SkipReason } from '../lib/statement'
import {
  PLAN_MATCH_DAYS,
  chooseCategory,
  fallbackCategory,
  flipStatement,
  includeAll,
  resolveStatement,
  reviewStatement,
  skippedByReason,
  statementDrafts,
  statementImpact,
  statementRange,
  statementTotals,
  type ResolvedLine,
  type ReviewLine,
  type StatementChoices,
} from '../lib/statementReview'
import { importStatement, rememberStatementSetup, type StatementFile, type StatementSetup } from '../services/statement'

const BACK = 'more/statement'
const COLUMNS = 'more/statement/columns'

/** Скільки рядків групи видно одразу й скільки додає «Показати ще». */
const PAGE = 20
const MORE = 50

type Group = 'new' | 'duplicate' | 'blocked'
const GROUPS: readonly Group[] = ['new', 'duplicate', 'blocked']
const HINTS: Partial<Record<Group, MessageKey>> = { duplicate: 'statement.hint.duplicate', blocked: 'statement.hint.blocked' }
const SKIP_REASONS: readonly SkipReason[] = ['date', 'amount', 'zero', 'short']

/** Перегляд вибраної виписки: які рядки стануть записами й якого типу. Бази не змінює до «Додати записи». */
export function StatementReviewScreen() {
  const { t } = useI18n()
  const { file, setup, source, choices } = useStatementSession()
  const leaving = useRef(false)

  // Файл живе лише в пам'яті: після перезавантаження сторінки тут нема чого показувати.
  useEffect(() => {
    if (leaving.current) return
    if (!file) navigate(BACK, { replace: true })
    else if (!setup) navigate(COLUMNS, { replace: true })
  }, [file, setup])

  const done = (ids: string[]) => {
    leaving.current = true
    finishStatement(ids)
    goUp(BACK)
  }

  return (
    <div className="form-screen">
      <header className="page-header">
        <button type="button" className="icon-button" onClick={() => goUp(BACK)} aria-label={t('common.back')}>
          <Icon name="back" />
        </button>
        <h1>{t('statement.review.title')}</h1>
      </header>
      {file && setup && <ReviewBody file={file} setup={setup} source={source} choices={choices} onDone={done} />}
    </div>
  )
}

interface ReviewBodyProps {
  file: StatementFile
  setup: StatementSetup
  source: SetupSource
  choices: StatementChoices
  onDone: (ids: string[]) => void
}

function ReviewBody({ file, setup, source, choices, onDone }: ReviewBodyProps) {
  const { t, tn, locale, categoryName } = useI18n()
  const { household, categories, categoryById, members, memberById, rates } = useData()
  const transactions = useTransactions()
  const checks = useBalanceChecks()
  const plan = usePlan()
  const today = useToday()
  const fmt = useFormat()
  // Мить, з якою записи стануть на вісь часу: пізніше за кожну вже зроблену звірку.
  const [openedAt] = useState(() => new Date().toISOString())
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [limits, setLimits] = useState<Record<Group, number>>({ new: PAGE, duplicate: PAGE, blocked: PAGE })

  const base = household.baseCurrency
  const currency = setup.currency ?? base

  const read = useMemo(() => {
    const result = readStatement(file.rows, setup.mapping, (code) => decimalsOf(code ?? currency))
    return setup.flip ? { ...result, lines: flipStatement(result.lines) } : result
  }, [file, setup, currency])
  const range = useMemo(() => statementRange(read.lines), [read])

  const live = useMemo<ReviewLine[] | undefined>(() => {
    if (!transactions || !plan) return undefined
    const occurrences = range
      ? listOccurrences(plan.index, plan.ctx, addDays(range.from, -PLAN_MATCH_DAYS), addDays(range.to, PLAN_MATCH_DAYS), today)
      : []
    return reviewStatement({
      lines: read.lines,
      currency,
      baseCurrency: base,
      currencies: household.currencies,
      rates,
      transactions,
      occurrences,
      categories: categoryById,
    })
  }, [transactions, plan, range, today, read, currency, base, household.currencies, rates, categoryById])

  // Доки рядки записуються, на екрані лишається те, що користувач підтвердив: щойно додані записи не стають «дублями».
  const shown = useRef<ReviewLine[] | undefined>(undefined)
  if (!busy && live) shown.current = live
  const review = shown.current

  const fallback = useMemo<Record<Kind, string | null>>(
    () => ({ expense: fallbackCategory(categories, 'expense'), income: fallbackCategory(categories, 'income') }),
    [categories],
  )
  const resolved = useMemo(() => (review ? resolveStatement(review, choices, categoryById, fallback) : undefined), [review, choices, categoryById, fallback])
  const totals = useMemo(() => (resolved ? statementTotals(resolved) : undefined), [resolved])
  const impact = useMemo(
    () => (resolved && checks ? statementImpact(resolved, household, checks, today, openedAt) : undefined),
    [resolved, checks, household, today, openedAt],
  )
  const options = useMemo<Record<Kind, Option[]>>(
    () => ({
      expense: typeOptions(buildTree(categories, 'expense'), categoryName),
      income: typeOptions(buildTree(categories, 'income'), categoryName),
    }),
    [categories, categoryName],
  )
  const groups = useMemo(() => {
    const out: Record<Group, ResolvedLine[]> = { new: [], duplicate: [], blocked: [] }
    for (const entry of resolved ?? []) out[entry.state === 'new' || entry.state === 'duplicate' ? entry.state : 'blocked'].push(entry)
    return out
  }, [resolved])

  if (!resolved || !totals) return <div className="page-body import-body" />

  const add = async () => {
    setFailed(false)
    setBusy(true)
    try {
      const ids = await importStatement(statementDrafts(resolved, categoryById, memberById, choices.memberId))
      // Пам'ять про колонки — зручність на наступний раз, а не умова: записи вже додано.
      await rememberStatementSetup(file.rows, setup).catch(() => undefined)
      onDone(ids)
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  const skipCounts = skippedByReason(read.skipped)
  const skipText = SKIP_REASONS.filter((reason) => skipCounts[reason] > 0)
    .map((reason) => t(`statement.skip.${reason}`, { n: skipCounts[reason] }))
    .join(' · ')
  const memberOptions: Option[] = [
    { value: '', label: `${SHARED_EMOJI} ${t('common.shared')}` },
    ...selectableMembers(members, choices.memberId).map((m) => ({ value: m.id, label: `${m.emoji} ${m.name}` })),
  ]
  const fallbackName = categoryName(categoryById.get(fallback.expense ?? fallback.income ?? ''))
  const will = [
    t('statement.will', { n: totals.count }),
    totals.expense > 0 && t('statement.will.expense', { amount: fmt.money(totals.expense) }),
    totals.income > 0 && t('statement.will.income', { amount: fmt.money(totals.income) }),
  ].filter(Boolean)

  return (
    <>
      <div className="page-body import-body">
        <div className="card import-file">
          <p className="import-file-title">
            <strong className="statement-name">{file.name || t('statement.unnamed')}</strong>
          </p>
          <p>
            {tn('statement.lines', read.lines.length)}
            {range && ` · ${dateRange(range.from, range.to, locale)}`}
          </p>
          {read.skipped.length > 0 && <p>{t('statement.skipped', { n: read.skipped.length, reasons: skipText })}</p>}
          <p>{t(`statement.source.${source}`)}</p>
          <button type="button" className="button button-plain button-small statement-columns" disabled={busy} onClick={() => navigate(COLUMNS)}>
            {t('statement.columns.change')}
          </button>
        </div>

        {read.lines.length === 0 ? (
          <Notice kind="error">{t('statement.empty')}</Notice>
        ) : (
          <>
            {read.skipped.length > read.lines.length && <Notice kind="info">{t('statement.skippedMany')}</Notice>}

            <div className="card merge-summary statement-summary">
              <Stat count={totals.fresh} label={t('statement.short.new')} />
              <Stat count={totals.planned} label={t('statement.short.planned')} />
              <Stat count={totals.duplicates} label={t('statement.short.duplicate')} />
              <Stat count={totals.blocked} label={t('statement.short.blocked')} />
            </div>

            <section className="section">
              <div className="card">
                <div className="form-fields in-card">
                  <Field label={t('statement.member')} hint={t('statement.memberHint')}>
                    <Select
                      value={choices.memberId ?? ''}
                      options={memberOptions}
                      disabled={busy}
                      onChange={(next) => setStatementChoices({ ...choices, memberId: next || null })}
                    />
                  </Field>
                </div>
              </div>
            </section>

            {totals.untyped > 0 && (
              <div className="card callout callout-long" role="status">
                <span className="callout-icon">
                  <Icon name="info" />
                </span>
                <div className="callout-main">
                  <strong>{t('statement.untypedTitle', { n: totals.untyped })}</strong>
                  <p>{t('statement.untypedText', { name: fallbackName })}</p>
                </div>
              </div>
            )}

            {/* Виписка сягає раніше, ніж облік чи остання звірка: такі рядки стають записами, але залишку не змінюють. */}
            {impact && impact.beforeOpening + impact.beforeCheck > 0 && (
              <div className="card callout callout-long" role="status">
                <span className="callout-icon">
                  <Icon name="info" />
                </span>
                <div className="callout-main">
                  <strong>
                    {impact.change === 0 ? t('statement.balance.same') : t('statement.balance.change', { amount: fmt.money(impact.change, 'always') })}
                  </strong>
                  {impact.beforeOpening > 0 && household.openingDate && (
                    <p>{t('statement.balance.beforeOpening', { n: impact.beforeOpening, date: shortDate(household.openingDate, locale, today) })}</p>
                  )}
                  {impact.beforeCheck > 0 && impact.checkDate && (
                    <p>{t('statement.balance.beforeCheck', { n: impact.beforeCheck, date: shortDate(impact.checkDate, locale, today) })}</p>
                  )}
                </div>
              </div>
            )}

            {GROUPS.map((group) => {
              const items = groups[group]
              if (items.length === 0) return null
              const limit = limits[group]
              const hint = HINTS[group]
              const allOn = items.every((entry) => entry.included)
              return (
                <section className="section" key={group}>
                  <div className="section-title-row">
                    <h2 className="section-title">
                      {t(`statement.group.${group}`)} · {items.length}
                    </h2>
                    {group !== 'blocked' && (
                      <button
                        type="button"
                        className="link"
                        disabled={busy}
                        onClick={() =>
                          setStatementChoices(
                            includeAll(
                              choices,
                              items.map((entry) => entry.line),
                              !allOn,
                            ),
                          )
                        }
                      >
                        {t(allOn ? 'statement.none' : 'statement.all')}
                      </button>
                    )}
                  </div>
                  {hint && <p className="section-hint merge-hint">{t(hint)}</p>}
                  <div className="card">
                    {items.slice(0, limit).map((entry) => (
                      <Row key={entry.line.line} entry={entry} options={options[entry.line.kind]} choices={choices} disabled={busy} />
                    ))}
                  </div>
                  {items.length > limit && (
                    <button
                      type="button"
                      className="button button-plain button-large merge-more"
                      onClick={() => setLimits({ ...limits, [group]: limit + MORE })}
                    >
                      {t('common.showMore')}
                    </button>
                  )}
                </section>
              )
            })}
          </>
        )}

        {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}
      </div>

      <div className="form-bottom">
        <p className="import-status">{totals.count > 0 ? will.join(' · ') : t('statement.will.none')}</p>
        <button type="button" className="button button-large" disabled={busy || totals.count === 0} onClick={() => void add()}>
          {t('statement.add')}
        </button>
      </div>
    </>
  )
}

function Stat({ count, label }: { count: number; label: string }) {
  return (
    <div className={`merge-stat${count === 0 ? ' zero' : ''}`}>
      <strong>{count}</strong>
      <span>{label}</span>
    </div>
  )
}

interface RowProps {
  entry: ResolvedLine
  /** Типи того самого виду, що й рядок. */
  options: readonly Option[]
  choices: StatementChoices
  disabled: boolean
}

/** Рядок виписки: позначка «додати», опис, сума, а нижче — тип або плановий платіж, який цей рядок оплачує. */
function Row({ entry, options, choices, disabled }: RowProps) {
  const { t, locale } = useI18n()
  const { household } = useData()
  const fmt = useFormat()
  const today = useToday()
  const { line, linked, occurrence } = entry
  const no = line.line
  const income = line.kind === 'income'
  const sign = income ? 'always' : 'auto'
  const signed = (amount: number) => (income ? amount : -amount)
  const foreign = entry.currency !== household.baseCurrency

  const link = (on: boolean) => setStatementChoices({ ...choices, unlinked: { ...choices.unlinked, [no]: !on } })

  return (
    <div className={`statement-row${entry.included ? '' : ' off'}`}>
      {entry.addable && (
        <button
          type="button"
          role="checkbox"
          aria-checked={entry.included}
          aria-label={t('statement.row.include')}
          className="statement-check"
          disabled={disabled || entry.categoryId === null}
          onClick={() => setStatementChoices({ ...choices, include: { ...choices.include, [no]: !entry.included } })}
        >
          <span className="merge-check">{entry.included && <Icon name="check" size={20} />}</span>
        </button>
      )}
      <div className="statement-main">
        <div className="statement-head">
          <span className="statement-text">{line.description || t('statement.row.noDescription')}</span>
          <span className={`tx-amount ${line.kind}`}>
            <span>{entry.baseAmount === null ? fmt.moneyIn(signed(line.amount), entry.currency, sign) : fmt.money(signed(entry.baseAmount), sign)}</span>
            {foreign && entry.baseAmount !== null && <small>{fmt.moneyIn(line.amount, entry.currency)}</small>}
          </span>
        </div>
        <span className="statement-sub">
          {shortDate(line.date, locale, today)}
          {entry.duplicateOf && ` · ${t('statement.row.duplicateOf', { date: shortDate(entry.duplicateOf, locale, today) })}`}
          {entry.state === 'currency' && ` · ${t('statement.row.currency', { currency: entry.currency })}`}
          {entry.state === 'rate' && ` · ${t('statement.row.rate', { currency: entry.currency })}`}
        </span>
        {entry.addable &&
          (linked ? (
            <div className="statement-type">
              <span className="statement-plan">{t('statement.row.plan', { name: linked.item.name, date: shortDate(linked.date, locale, today) })}</span>
              <button type="button" className="link" disabled={disabled} onClick={() => link(false)}>
                {t('statement.row.unlink')}
              </button>
            </div>
          ) : (
            <div className="statement-type">
              <SelectChip
                label={t('statement.row.type')}
                value={entry.categoryId ?? ''}
                options={options}
                onChange={(next) => setStatementChoices(chooseCategory(choices, line, next))}
              />
              {entry.categoryFrom === 'fallback' && <span className="statement-unsure">{t('statement.row.untyped')}</span>}
              {occurrence && (
                <button type="button" className="link" disabled={disabled} onClick={() => link(true)}>
                  {t('statement.row.relink', { name: occurrence.item.name })}
                </button>
              )}
            </div>
          ))}
      </div>
    </div>
  )
}
