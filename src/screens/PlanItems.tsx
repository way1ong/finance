import { useMemo } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { usePlan } from '../app/plan'
import { usePlanText } from '../app/planText'
import { useFormat } from '../app/queries'
import { navigate } from '../app/router'
import { useToday } from '../app/today'
import { Fab } from '../components/Fab'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { PlanTabs } from '../components/PlanTabs'
import { latestAmount } from '../lib/amounts'
import { shortDate } from '../lib/format'
import { loanPlan } from '../lib/loanPlan'
import { groupItems, nextOpen, remainingOf } from '../lib/plan'
import { setAsideLines, setAsideTotal } from '../lib/setAside'

/** Усі планові платежі й надходження за групами та відкладене на періодичні платежі. */
export function PlanItemsScreen() {
  const { t, tn, locale } = useI18n()
  const plan = usePlan()
  const { categoryById } = useData()
  const fmt = useFormat()
  const today = useToday()
  const text = usePlanText()

  const view = useMemo(() => {
    if (!plan) return null
    const lines = setAsideLines(plan.index, plan.ctx, today)
    return {
      groups: groupItems(plan.items).map(({ group, items }) => ({
        group,
        rows: items.map((item) => ({
          item,
          next: nextOpen(item, plan.index, plan.ctx, today),
          remaining: remainingOf(item, plan.index, plan.ctx, today),
          loan: loanPlan(item, plan.index, plan.ctx, today),
        })),
      })),
      lines,
      total: setAsideTotal(lines),
    }
  }, [plan, today])

  if (!plan || !view) return <Page title={t('tab.plan')}>{null}</Page>

  return (
    <Page title={t('tab.plan')}>
      <PlanTabs active="items" />

      {view.groups.length === 0 && (
        <div className="card empty">
          <p>{t('plan.empty')}</p>
          <button type="button" className="button" onClick={() => navigate('plan/item/new')}>
            {t('plan.add')}
          </button>
        </div>
      )}

      {view.groups.map(({ group, rows }) => (
        <Section key={group} title={t(`plan.group.${group}`)}>
          {rows.map(({ item, next, remaining, loan }) => {
            // Другий рядок: для кредиту з графіком — борг на сьогодні, для платежу з останньою датою —
            // скільки ще лишилось сплатити, для решти — найближча дата.
            // Разовий платіж уже назвав свою дату в розкладі; вдруге вона потрібна, лише якщо її перенесли.
            let status: string | null = null
            if (item.active) {
              if (loan) status = loan.closed ? t('loan.closedTitle') : t('loan.listDebt', { amount: fmt.moneyIn(loan.debt, item.currency) })
              else if (remaining && remaining.count > 0) status = tn('plan.remaining', remaining.count, { amount: fmt.money(remaining.amount) })
              else if (!next) status = t('plan.noNext')
              else if (item.schedule.unit !== 'once' || next.moved) status = t('plan.next', { date: shortDate(next.date, locale, today) })
            }
            const amount = next?.amount ?? latestAmount(item.amounts)
            return (
              <ListRow
                key={item.id}
                leading={<span className="tx-emoji">{categoryById.get(item.categoryId)?.emoji || '•'}</span>}
                label={item.name}
                detail={
                  <>
                    {text.schedule(item.schedule)}
                    {status && (
                      <>
                        <br />
                        {status}
                      </>
                    )}
                  </>
                }
                value={
                  <span className={item.kind === 'income' ? 'pos' : ''}>
                    {fmt.moneyIn(amount, item.currency, item.kind === 'income' ? 'always' : 'auto')}
                  </span>
                }
                chevron
                onClick={() => navigate(loan ? `plan/item/${item.id}/loan` : `plan/item/${item.id}`)}
              />
            )
          })}
        </Section>
      ))}

      {view.lines.length > 0 && (
        <Section title={t('plan.setAside')} hint={t('plan.setAsideHint')}>
          {view.lines.map((line) => (
            <ListRow
              key={line.item.id}
              leading={<span className="tx-emoji">{categoryById.get(line.item.categoryId)?.emoji || '•'}</span>}
              label={line.item.name}
              detail={
                <>
                  {t('plan.setAsideShare', { amount: fmt.money(line.share) })}
                  {line.next && (
                    <>
                      <br />
                      {t('plan.setAsideDue', { date: shortDate(line.next.date, locale, today) })}
                    </>
                  )}
                </>
              }
              value={<strong className="row-strong">{fmt.money(line.amount)}</strong>}
              onClick={() => navigate(`plan/item/${line.item.id}`)}
            />
          ))}
          <ListRow label={t('common.total')} value={<strong className="row-strong">{fmt.money(view.total)}</strong>} />
        </Section>
      )}

      <Fab label={t('plan.add')} onClick={() => navigate('plan/item/new')} />
    </Page>
  )
}
