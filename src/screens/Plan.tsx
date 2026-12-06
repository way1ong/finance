import { Fragment, useMemo, type ReactNode } from 'react'
import { useI18n } from '../app/i18n'
import { useForecast, usePlan } from '../app/plan'
import { useFormat } from '../app/queries'
import { navigate, type Route } from '../app/router'
import { useToday } from '../app/today'
import { useViewMonth } from '../app/viewMonth'
import { Fab } from '../components/Fab'
import { ForecastCallout } from '../components/ForecastCallout'
import { MonthNav } from '../components/MonthNav'
import { OccurrenceList } from '../components/OccurrenceList'
import { Page, Section } from '../components/Page'
import { PlanTabs } from '../components/PlanTabs'
import { shortDate, shortMonth } from '../lib/format'
import { DEFAULT_GOAL_EMOJI, goalMonthLines } from '../lib/goals'
import { parseMonthKey } from '../lib/month'
import { monthsFrom } from '../lib/periods'
import { monthOccurrences, planCalendar } from '../lib/plan'
import { ForecastScreen } from './Forecast'
import { GoalFormScreen, GoalScreen, GoalsScreen } from './Goals'
import { LimitFormScreen, LimitsScreen } from './Limits'
import { LoanScreen } from './Loan'
import { PlanItemFormScreen } from './PlanItemForm'
import { PlanItemsScreen } from './PlanItems'
import { ScenarioScreen } from './Scenario'
import { ScenarioItemFormScreen } from './ScenarioItemForm'
import { CompareScreen, ScenarioFormScreen, ScenariosScreen } from './Scenarios'

/** Скільки місяців показує календар платежів, разом із поточним. */
const CALENDAR_MONTHS = 12

/**
 * Екран вкладки «План» за рештою шляху: `plan/items`, `plan/item/<id>`, `plan/item/<id>/loan`, `plan/goals`,
 * `plan/goal/<id>`, `plan/goal/<id>/edit`, `plan/limits`, `plan/limit/<тип>`, `plan/forecast`, `plan/scenarios`,
 * `plan/scenario/<id>`, `plan/scenario/<id>/edit`, `plan/scenario/<id>/item/<пункт>`, `plan/compare`.
 */
export function planScreen({ rest, query }: Route): ReactNode {
  const [section, item, sub, part] = rest
  const id = item === 'new' ? undefined : item
  switch (section) {
    case 'scenarios':
      return <ScenariosScreen />
    case 'scenario':
      if (!id || sub === 'edit') return <ScenarioFormScreen id={id} />
      if (sub === 'item') return <ScenarioItemFormScreen scenarioId={id} itemId={part === 'new' ? undefined : part} />
      return <ScenarioScreen id={id} />
    case 'compare':
      return <CompareScreen />
    case 'items':
      return <PlanItemsScreen />
    case 'item':
      if (id && sub === 'loan') return <LoanScreen id={id} />
      return <PlanItemFormScreen id={id} query={query} />
    case 'goals':
      return <GoalsScreen />
    case 'goal':
      return id && sub !== 'edit' ? <GoalScreen id={id} /> : <GoalFormScreen id={id} />
    case 'limits':
      return <LimitsScreen />
    case 'limit':
      return <LimitFormScreen categoryId={id} />
    case 'forecast':
      return <ForecastScreen />
    default:
      return <PlanCalendarScreen />
  }
}

/** Календар на 12 місяців і платежі відкритого місяця з їхніми статусами. */
function PlanCalendarScreen() {
  const { t, locale } = useI18n()
  const plan = usePlan()
  const result = useForecast()
  const { month, current, setMonth } = useViewMonth()
  const fmt = useFormat()
  const today = useToday()

  const view = useMemo(() => {
    if (!plan) return null
    return {
      calendar: planCalendar(plan.index, plan.ctx, monthsFrom(current, CALENDAR_MONTHS), today, plan.goals),
      sums: planCalendar(plan.index, plan.ctx, [month], today, plan.goals)[0]!,
      list: monthOccurrences(plan.index, plan.ctx, month, today),
      goals: goalMonthLines(plan.goals, current, month),
    }
  }, [plan, current, month, today])

  if (!plan || !view) return <Page header={<MonthNav />}>{null}</Page>

  const incomes = view.list.filter((occurrence) => occurrence.item.kind === 'income')
  const payments = view.list.filter((occurrence) => occurrence.item.kind === 'expense')
  const baseYear = parseMonthKey(current).year

  return (
    <Page header={<MonthNav />}>
      <PlanTabs active="calendar" />

      {plan.items.length === 0 && plan.goals.every((state) => state.closed) ? (
        <div className="card empty">
          <p>{t('plan.empty')}</p>
          <button type="button" className="button" onClick={() => navigate('plan/item/new')}>
            {t('plan.add')}
          </button>
        </div>
      ) : (
        <>
          {result && <ForecastCallout result={result} link />}

          <Section title={t('plan.calendar')} hint={t('plan.calendarHint')}>
            <div className="plan-calendar">
              {view.calendar.map((cell) => (
                <button
                  key={cell.month}
                  type="button"
                  className={`plan-month${cell.heavy ? ' heavy' : ''}${cell.month === month ? ' selected' : ''}`}
                  aria-pressed={cell.month === month}
                  onClick={() => setMonth(cell.month)}
                >
                  <span className="plan-month-name">{shortMonth(cell.month, locale, baseYear)}</span>
                  <strong>{fmt.money(cell.total)}</strong>
                </button>
              ))}
            </div>
          </Section>

          {view.list.length === 0 && view.goals.length === 0 && (
            <div className="card empty">
              <p>{t('plan.monthEmpty')}</p>
            </div>
          )}

          {incomes.length > 0 && (
            <Section title={t('plan.incomes')} action={<span className="section-sum pos">{fmt.money(view.sums.income, 'always')}</span>}>
              <OccurrenceList occurrences={incomes} />
            </Section>
          )}

          {payments.length > 0 && (
            <Section title={t('plan.payments')} action={<span className="section-sum">{fmt.money(view.sums.expense)}</span>}>
              <OccurrenceList occurrences={payments} />
            </Section>
          )}

          {view.goals.length > 0 && (
            <Section
              title={t('plan.goals')}
              action={view.sums.saving > 0 ? <span className="section-sum">{fmt.money(view.sums.saving)}</span> : undefined}
              hint={t('plan.goalsHint')}
            >
              {view.goals.map((line) => {
                const { goal } = line.state
                const open = () => navigate(`plan/goal/${goal.id}`)
                return (
                  <Fragment key={goal.id}>
                    {line.saving && (
                      <button type="button" className="tx-row plan-row" onClick={open}>
                        <span className="tx-emoji">{goal.emoji || DEFAULT_GOAL_EMOJI}</span>
                        <span className="tx-main">
                          <span className="tx-title">{goal.name}</span>
                          <span className="tx-sub">
                            {line.state.late
                              ? t('plan.goalSaveLate')
                              : !line.collected
                                ? t('plan.goalSaveMin')
                                : line.toSave > 0
                                  ? t('plan.goalSaveOf', { saved: fmt.money(line.collected), minimum: fmt.money(line.collected + line.toSave) })
                                  : t('plan.goalSaveDone', { saved: fmt.money(line.collected) })}
                          </span>
                        </span>
                        <span className="tx-amount">
                          <span>{fmt.money(line.toSave)}</span>
                        </span>
                      </button>
                    )}
                    {line.purchase > 0 && (
                      <button type="button" className="tx-row plan-row" onClick={open}>
                        <span className="tx-emoji">{goal.emoji || DEFAULT_GOAL_EMOJI}</span>
                        <span className="tx-main">
                          <span className="tx-title">{goal.name}</span>
                          <span className="tx-sub">{t('plan.goalPurchase', { date: shortDate(goal.targetDate, locale, today) })}</span>
                        </span>
                        <span className="tx-amount expense">
                          <span>{fmt.money(-line.purchase)}</span>
                        </span>
                      </button>
                    )}
                  </Fragment>
                )
              })}
            </Section>
          )}
        </>
      )}

      <Fab label={t('plan.add')} onClick={() => navigate('plan/item/new')} />
    </Page>
  )
}
