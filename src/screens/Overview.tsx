import { useMemo } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { useForecast, useMoneyNow, usePlan } from '../app/plan'
import { useFormat, useLedger, useLocal } from '../app/queries'
import { navigate, withQuery } from '../app/router'
import { useToday } from '../app/today'
import { useViewMonth } from '../app/viewMonth'
import { Avatar } from '../components/Avatar'
import { Fab } from '../components/Fab'
import { ForecastCallout } from '../components/ForecastCallout'
import { GoalRows } from '../components/GoalRows'
import { Icon } from '../components/Icon'
import { MonthNav } from '../components/MonthNav'
import { OccurrenceList } from '../components/OccurrenceList'
import { Page, Section } from '../components/Page'
import { TxRow } from '../components/TxRow'
import { UNRECORDED_CATEGORY_ID, UNRECORDED_EMOJI, isUnrecorded, lastCheck } from '../lib/balance'
import { clampDate, diffDays, isoOf } from '../lib/date'
import { shortDayLabel } from '../lib/format'
import { goalAttention, goalsToSave } from '../lib/goals'
import { sortMembers } from '../lib/members'
import { nextIncome, upcoming } from '../lib/plan'
import { inRange, totals, totalsByCategory, totalsByMember } from '../lib/transactions'

/** Через скільки днів без експорту Огляд нагадує про копію. */
const BACKUP_REMINDER_DAYS = 14
const TOP_TYPES = 6
const RECENT = 5
/** Скільки найближчих платежів видно на Огляді; решта — у Плані. */
const UPCOMING_ROWS = 5

export function Overview() {
  const { t, locale, categoryName } = useI18n()
  const { household, categories, categoryById, memberById, members, monthStarts } = useData()
  const { range, isCurrent } = useViewMonth()
  const fmt = useFormat()
  const today = useToday()
  const ledger = useLedger()
  const plan = usePlan()
  const money = useMoneyNow()
  const forecast = useForecast()
  const lastExportAt = useLocal<string>('lastExportAt')
  const firstRunAt = useLocal<string>('firstRunAt')

  const view = useMemo(() => {
    if (!ledger) return null
    // Разом із незареєстрованими: так рух за місяць сходиться зі зміною залишку.
    const list = inRange(ledger.entries, range.from, range.to)
    const order = new Map(sortMembers(members).map((m, i) => [m.id, i]))
    return {
      list,
      sum: totals(list),
      hidden: totals(list.filter(isUnrecorded)),
      checked: lastCheck(household, ledger.checks, today),
      byType: totalsByCategory(list, categories, 'expense'),
      // «Спільне» першим, далі персонажі у звичному порядку.
      byMember: totalsByMember(list).sort(
        (a, b) => (a.memberId ? (order.get(a.memberId) ?? 99) + 1 : 0) - (b.memberId ? (order.get(b.memberId) ?? 99) + 1 : 0),
      ),
      recent: [...list]
        .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, RECENT),
    }
  }, [ledger, range.from, range.to, household, today, categories, members])

  const planView = useMemo(() => {
    if (!plan) return null
    const income = nextIncome(plan.index, plan.ctx, today)
    const attention = plan.attention.map((item) => item.occurrence)
    const toSave = goalsToSave(plan.goals)
    return {
      attention,
      // Надходження, що вже стоїть у «Потребують уваги», вдруге не показується.
      income: income && !attention.some((occurrence) => occurrence.key === income.key) ? income : null,
      upcoming: upcoming(plan.index, plan.ctx, today).filter((occurrence) => occurrence.key !== income?.key),
      // Збори, у які цього місяця ще треба відкласти. В іншому відкритому місяці видно лише ті, що вже горять.
      goals: isCurrent ? toSave : toSave.filter((state) => goalAttention(state, monthStarts, today) !== null),
    }
  }, [plan, today, isCurrent, monthStarts])

  if (!ledger || !view || !planView || !money || lastExportAt === undefined || firstRunAt === undefined) {
    return <Page header={<MonthNav />}>{null}</Page>
  }

  const { list, sum, hidden, checked, byType, byMember, recent } = view
  // Фонд, відкладене й вільний залишок — про сьогодні, який би місяць не був відкритий, як і сам залишок.
  const { balance, fund, setAside, goalsSaved, reserve } = money
  const dayWords = { today: t('common.today'), yesterday: t('common.yesterday') }
  // Вільний залишок стоїть на всю ширину, коли плиток перед ним парна кількість: інакше він займає вільне місце поруч.
  const reserveTiles = Number(fund > 0) + Number(setAside > 0) + Number(goalsSaved > 0)
  // Новий запис із відкритого минулого чи майбутнього місяця отримує дату з цього місяця.
  const newDate = clampDate(today, range.from, range.to)
  const backupFrom = lastExportAt ?? firstRunAt
  const backupDue =
    ledger.transactions.length > 0 && backupFrom !== null && diffDays(isoOf(new Date(backupFrom)), today) > BACKUP_REMINDER_DAYS
  const openingMissing = household.openingDate === null && household.openingBalance === 0
  const maxType = byType[0]?.amount ?? 0

  return (
    <Page header={<MonthNav />}>
      {planView.attention.length > 0 && (
        <Section title={t('overview.attention')}>
          <OccurrenceList occurrences={planView.attention} />
        </Section>
      )}

      <div className="summary">
        <div className="card metric">
          <span className="metric-label">{t('overview.income')}</span>
          <strong className="metric-value pos">{fmt.money(sum.income)}</strong>
        </div>
        <div className="card metric">
          <span className="metric-label">{t('overview.expense')}</span>
          <strong className="metric-value">{fmt.money(sum.expense)}</strong>
        </div>
        <div className="card metric">
          <span className="metric-label">{t('overview.net')}</span>
          <strong className={`metric-value ${sum.net < 0 ? 'neg' : sum.net > 0 ? 'pos' : ''}`}>
            {fmt.money(sum.net, 'always')}
          </strong>
        </div>
        <button type="button" className="card metric metric-button" onClick={() => navigate('more/household/check')}>
          <span className="metric-label">{t('overview.balance')}</span>
          <strong className={`metric-value ${balance < 0 ? 'neg' : ''}`}>{fmt.money(balance)}</strong>
          <span className="metric-action">
            {checked
              ? t('overview.balanceChecked', { date: shortDayLabel(checked.date, today, locale, dayWords) })
              : t('overview.balanceCheck')}
            <Icon name="chevron" size={14} />
          </span>
        </button>
        {reserve.kind !== 'none' && (
          <>
            {fund > 0 && (
              <button type="button" className="card metric metric-button" onClick={() => navigate('more/household')}>
                <span className="metric-label">{t('overview.reserve')}</span>
                <strong className="metric-value">{fmt.money(fund)}</strong>
              </button>
            )}
            {setAside > 0 && (
              <button type="button" className="card metric metric-button" onClick={() => navigate('plan/items')}>
                <span className="metric-label">{t('overview.setAside')}</span>
                <strong className="metric-value">{fmt.money(setAside)}</strong>
              </button>
            )}
            {goalsSaved > 0 && (
              <button type="button" className="card metric metric-button" onClick={() => navigate('plan/goals')}>
                <span className="metric-label">{t('overview.goalsSaved')}</span>
                <strong className="metric-value">{fmt.money(goalsSaved)}</strong>
              </button>
            )}
            <div className={`card metric${reserveTiles % 2 === 0 ? ' metric-wide' : ''}`}>
              <span className="metric-label">{t('overview.free')}</span>
              <strong className={`metric-value ${reserve.free < 0 ? 'neg' : ''}`}>{fmt.money(reserve.free)}</strong>
            </div>
          </>
        )}
      </div>

      {reserve.kind === 'breached' && (
        <div className="card callout callout-danger" role="status">
          <span className="callout-icon">
            <Icon name="warning" />
          </span>
          <div className="callout-main">
            <strong>{t('overview.reserveBreachedTitle')}</strong>
            <p>{t('overview.reserveBreachedText', { amount: fmt.money(reserve.shortfall) })}</p>
          </div>
        </div>
      )}

      {reserve.kind === 'setAsideShort' && (
        <div className="card callout" role="status">
          <span className="callout-icon">
            <Icon name="warning" />
          </span>
          <div className="callout-main">
            <strong>{t('overview.setAsideShortTitle')}</strong>
            <p>{t('overview.setAsideShortText', { amount: fmt.money(reserve.shortfall) })}</p>
          </div>
        </div>
      )}

      {forecast && <ForecastCallout result={forecast} link />}

      {backupDue && (
        <div className="card callout">
          <span className="callout-icon">
            <Icon name="warning" />
          </span>
          <div className="callout-main">
            <strong>{t('overview.backupTitle')}</strong>
            <p>{lastExportAt ? t('overview.backupText') : t('overview.backupNever')}</p>
          </div>
          <button type="button" className="button button-small" onClick={() => navigate('more/exchange')}>
            {t('overview.backupAction')}
          </button>
        </div>
      )}

      {openingMissing && (
        <div className="card callout">
          <div className="callout-main">
            <p>{t('overview.openingText')}</p>
          </div>
          <button type="button" className="button button-small" onClick={() => navigate('more/household')}>
            {t('overview.openingAction')}
          </button>
        </div>
      )}

      {(hidden.expense > 0 || hidden.income > 0) && (
        <button
          type="button"
          className="card callout callout-button"
          onClick={() => navigate(withQuery('records', { type: UNRECORDED_CATEGORY_ID }))}
        >
          <span className="tx-emoji">{UNRECORDED_EMOJI}</span>
          <span className="callout-main">
            <strong>{t('overview.unrecorded')}</strong>
            <span className="callout-text">
              {[
                hidden.expense > 0 && t('overview.unrecordedExpense', { amount: fmt.money(hidden.expense) }),
                hidden.income > 0 && t('overview.unrecordedIncome', { amount: fmt.money(hidden.income) }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </span>
          <span className="row-chevron">
            <Icon name="chevron" size={18} />
          </span>
        </button>
      )}

      {planView.goals.length > 0 && (
        <Section
          title={t('overview.goals')}
          action={
            <button type="button" className="link" onClick={() => navigate('plan/goals')}>
              {t('overview.allGoals')}
            </button>
          }
        >
          <GoalRows states={planView.goals} />
        </Section>
      )}

      {isCurrent && planView.income && (
        <Section title={t('overview.nextIncome')}>
          <OccurrenceList occurrences={[planView.income]} />
        </Section>
      )}

      {isCurrent && planView.upcoming.length > 0 && (
        <Section
          title={t('overview.upcoming')}
          action={
            <button type="button" className="link" onClick={() => navigate('plan')}>
              {t('overview.allPlan')}
            </button>
          }
        >
          <OccurrenceList occurrences={planView.upcoming.slice(0, UPCOMING_ROWS)} />
        </Section>
      )}

      {list.length === 0 && (
        <div className="card empty">
          <p>{t('overview.empty')}</p>
        </div>
      )}

      {byType.length > 0 && (
        <Section title={t('overview.byType')}>
          {byType.slice(0, TOP_TYPES).map((row) => {
            const category = categoryById.get(row.categoryId)
            const hiddenRow = row.categoryId === UNRECORDED_CATEGORY_ID
            return (
              <button
                key={row.categoryId}
                type="button"
                className="row bar-row"
                onClick={() => navigate(withQuery('records', { type: row.categoryId, kind: 'expense' }))}
              >
                <span className="tx-emoji">{hiddenRow ? UNRECORDED_EMOJI : category?.emoji || '•'}</span>
                <span className="row-main">
                  <span className="bar-head">
                    <span className="row-label">{hiddenRow ? t('unrecorded.type') : categoryName(category)}</span>
                    <span className="bar-values">
                      <strong>{fmt.money(row.amount)}</strong>
                      <small>{fmt.percent(row.share)}</small>
                    </span>
                  </span>
                  <span className="bar">
                    <span style={{ width: `${maxType ? Math.max(2, (row.amount / maxType) * 100) : 0}%` }} />
                  </span>
                </span>
              </button>
            )
          })}
        </Section>
      )}

      {byMember.length > 0 && (byMember.length > 1 || byMember[0]!.memberId !== null) && (
        <Section title={t('overview.byMember')}>
          {byMember.map((row) => {
            const member = row.memberId ? memberById.get(row.memberId) : null
            return (
              <button
                key={row.memberId ?? 'shared'}
                type="button"
                className="row"
                onClick={() => navigate(withQuery('records', { member: row.memberId ?? 'shared' }))}
              >
                <Avatar member={member} />
                <span className="row-main">
                  <span className="row-label">{row.memberId ? (member?.name ?? t('common.unknown')) : t('common.shared')}</span>
                  {row.income > 0 && <span className="row-detail pos">{fmt.money(row.income, 'always')}</span>}
                </span>
                <span className="bar-values">
                  <strong>{fmt.money(row.expense)}</strong>
                  <small>{fmt.percent(row.expenseShare)}</small>
                </span>
              </button>
            )
          })}
        </Section>
      )}

      {recent.length > 0 && (
        <Section
          title={t('overview.recent')}
          action={
            <button type="button" className="link" onClick={() => navigate('records')}>
              {t('overview.allRecords')}
            </button>
          }
        >
          {recent.map((tx) => (
            <TxRow key={tx.id} tx={tx} />
          ))}
        </Section>
      )}

      <Fab
        label={t('overview.add')}
        onClick={() => navigate(withQuery('records/new', { date: newDate === today ? undefined : newDate }))}
      />
    </Page>
  )
}
