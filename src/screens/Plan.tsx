import { useMemo, type ReactNode } from 'react'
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
import { shortMonth } from '../lib/format'
import { parseMonthKey } from '../lib/month'
import { monthsFrom } from '../lib/periods'
import { monthOccurrences, planCalendar } from '../lib/plan'
import { ForecastScreen } from './Forecast'
import { LimitFormScreen, LimitsScreen } from './Limits'
import { PlanItemFormScreen } from './PlanItemForm'
import { PlanItemsScreen } from './PlanItems'

/** Скільки місяців показує календар платежів, разом із поточним. */
const CALENDAR_MONTHS = 12

/** Екран вкладки «План» за рештою шляху: `plan/items`, `plan/item/<id>`, `plan/limits`, `plan/limit/<тип>`, `plan/forecast`. */
export function planScreen({ rest, query }: Route): ReactNode {
  const [section, item] = rest
  const id = item === 'new' ? undefined : item
  switch (section) {
    case 'items':
      return <PlanItemsScreen />
    case 'item':
      return <PlanItemFormScreen id={id} query={query} />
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
      calendar: planCalendar(plan.index, plan.ctx, monthsFrom(current, CALENDAR_MONTHS), today),
      sums: planCalendar(plan.index, plan.ctx, [month], today)[0]!,
      list: monthOccurrences(plan.index, plan.ctx, month, today),
    }
  }, [plan, current, month, today])

  if (!plan || !view) return <Page header={<MonthNav />}>{null}</Page>

  const incomes = view.list.filter((occurrence) => occurrence.item.kind === 'income')
  const payments = view.list.filter((occurrence) => occurrence.item.kind === 'expense')
  const baseYear = parseMonthKey(current).year

  return (
    <Page header={<MonthNav />}>
      <PlanTabs active="calendar" />

      {plan.items.length === 0 ? (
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
                  <strong>{fmt.money(cell.expense)}</strong>
                </button>
              ))}
            </div>
          </Section>

          {view.list.length === 0 && (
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
        </>
      )}

      <Fab label={t('plan.add')} onClick={() => navigate('plan/item/new')} />
    </Page>
  )
}
