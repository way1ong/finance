import { useMemo } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { useFormat, useLocal, useTransactions } from '../app/queries'
import { navigate, withQuery } from '../app/router'
import { useToday } from '../app/today'
import { useViewMonth } from '../app/viewMonth'
import { Avatar } from '../components/Avatar'
import { Fab } from '../components/Fab'
import { Icon } from '../components/Icon'
import { MonthNav } from '../components/MonthNav'
import { Page, Section } from '../components/Page'
import { TxRow } from '../components/TxRow'
import { clampDate, diffDays, isoOf } from '../lib/date'
import { sortMembers } from '../lib/members'
import { balanceOn, inRange, totals, totalsByCategory, totalsByMember } from '../lib/transactions'

/** Через скільки днів без експорту Огляд нагадує про копію. */
const BACKUP_REMINDER_DAYS = 14
const TOP_TYPES = 6
const RECENT = 5

export function Overview() {
  const { t, categoryName } = useI18n()
  const { household, categories, categoryById, memberById, members } = useData()
  const { range } = useViewMonth()
  const fmt = useFormat()
  const today = useToday()
  const all = useTransactions()
  const lastExportAt = useLocal<string>('lastExportAt')
  const firstRunAt = useLocal<string>('firstRunAt')

  const view = useMemo(() => {
    if (!all) return null
    const list = inRange(all, range.from, range.to)
    const order = new Map(sortMembers(members).map((m, i) => [m.id, i]))
    return {
      list,
      sum: totals(list),
      balance: balanceOn(household, all, today),
      byType: totalsByCategory(list, categories, 'expense'),
      // «Спільне» першим, далі персонажі у звичному порядку.
      byMember: totalsByMember(list).sort(
        (a, b) => (a.memberId ? (order.get(a.memberId) ?? 99) + 1 : 0) - (b.memberId ? (order.get(b.memberId) ?? 99) + 1 : 0),
      ),
      recent: [...list]
        .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, RECENT),
    }
  }, [all, range.from, range.to, household, today, categories, members])

  if (!view || lastExportAt === undefined || firstRunAt === undefined) return <Page header={<MonthNav />}>{null}</Page>

  const { list, sum, balance, byType, byMember, recent } = view
  // Новий запис із відкритого минулого чи майбутнього місяця отримує дату з цього місяця.
  const newDate = clampDate(today, range.from, range.to)
  const backupFrom = lastExportAt ?? firstRunAt
  const backupDue =
    all!.length > 0 && backupFrom !== null && diffDays(isoOf(new Date(backupFrom)), today) > BACKUP_REMINDER_DAYS
  const openingMissing = household.openingDate === null && household.openingBalance === 0
  const maxType = byType[0]?.amount ?? 0

  return (
    <Page header={<MonthNav />}>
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
        <div className="card metric">
          <span className="metric-label">{t('overview.balance')}</span>
          <strong className={`metric-value ${balance < 0 ? 'neg' : ''}`}>{fmt.money(balance)}</strong>
        </div>
      </div>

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

      {list.length === 0 && (
        <div className="card empty">
          <p>{t('overview.empty')}</p>
        </div>
      )}

      {byType.length > 0 && (
        <Section title={t('overview.byType')}>
          {byType.slice(0, TOP_TYPES).map((row) => {
            const category = categoryById.get(row.categoryId)
            return (
              <button
                key={row.categoryId}
                type="button"
                className="row bar-row"
                onClick={() => navigate(withQuery('records', { type: row.categoryId, kind: 'expense' }))}
              >
                <span className="tx-emoji">{category?.emoji || '•'}</span>
                <span className="row-main">
                  <span className="bar-head">
                    <span className="row-label">{categoryName(category)}</span>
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
