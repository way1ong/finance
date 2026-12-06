import { useMemo, type ReactNode } from 'react'
import { useAdvice } from '../app/advice'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { useFormat, useLedger, type Ledger } from '../app/queries'
import { navigate, withQuery, type Route } from '../app/router'
import { useToday } from '../app/today'
import { AdviceCard } from '../components/AdviceCard'
import { SHARED_EMOJI } from '../components/Avatar'
import { ChangesTable, type ChangeRow } from '../components/charts/ChangesTable'
import { Legend, type LegendItem } from '../components/charts/Legend'
import { MonthChart, type ChartSeries, type Paint } from '../components/charts/MonthChart'
import { SegmentBar } from '../components/charts/SegmentBar'
import { Chip } from '../components/Chip'
import { Icon } from '../components/Icon'
import { Page, Section } from '../components/Page'
import { Segmented } from '../components/Segmented'
import {
  AVERAGE_WINDOWS,
  MEASURES,
  NOBODY_KEY,
  OTHER_KEY,
  PERIODS,
  SHARED_KEY,
  TOTAL_KEY,
  UNRECORDED_KEY,
  analysisMonths,
  buildBalanceView,
  buildFlowView,
  buildNetView,
  type AnalysisMonth,
  type FlowView,
  type Lines,
  type Period,
  type Scope,
  type Unit,
  type ViewSeries,
} from '../lib/analysis'
import {
  analysisQuery,
  breakdownsFor,
  drillInto,
  hasParts,
  parseAnalysisState,
  type AnalysisState,
  type Form,
} from '../lib/analysisState'
import { UNRECORDED_EMOJI } from '../lib/balance'
import { assignSlots } from '../lib/chartScale'
import { monthTitle, shortMonth } from '../lib/format'
import { RHYTHMS, type Rhythm } from '../lib/model'
import { currencySymbol, formatMoneyCompact } from '../lib/money'
import { formatPoints } from '../lib/percent'
import { dataStart } from '../lib/periods'
import { TREND_MIN_MONTHS, type Trend } from '../lib/trend'

/**
 * Вкладка «Аналіз»: `analysis` — тренди, `analysis/advice` — поради.
 * Усі числа рахують `lib/analysis.ts` і `lib/advice.ts`; екран лише вибирає, що показати, і малює.
 */
export function analysisScreen({ rest, query }: Route): ReactNode {
  return rest[0] === 'advice' ? <AdviceScreen /> : <TrendsScreen query={query} />
}

/** Ключ підсумкового рядка таблиці: не збігається з ключем жодного ряду, зокрема ряду «усе разом». */
const SUM_ROW = '#sum'

/** Останній перегляд трендів: повернення з порад відкриває той самий графік. */
let lastTrends: Record<string, string | undefined> = {}

function AnalysisTabs({ active, count }: { active: 'trends' | 'advice'; count: number | undefined }) {
  const { t } = useI18n()
  const tabs = [
    { key: 'trends', path: withQuery('analysis', lastTrends), label: t('analysis.tab.trends') },
    { key: 'advice', path: 'analysis/advice', label: count ? t('analysis.tab.adviceCount', { n: count }) : t('analysis.tab.advice') },
  ] as const
  return (
    <div className="chips plan-tabs" role="tablist" aria-label={t('analysis.tabs')}>
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          role="tab"
          aria-selected={tab.key === active}
          className={`chip${tab.key === active ? ' selected' : ''}`}
          onClick={() => navigate(tab.path, { replace: true })}
        >
          <span className="chip-text">{tab.label}</span>
        </button>
      ))}
    </div>
  )
}

/* ---------- Поради ---------- */

function AdviceScreen() {
  const { t } = useI18n()
  const advice = useAdvice()

  if (!advice) return <Page title={t('tab.analysis')}>{null}</Page>

  return (
    <Page title={t('tab.analysis')}>
      <AnalysisTabs active="advice" count={advice.visible.length} />

      {advice.visible.length === 0 && (
        <div className="card empty">
          <p>{t(advice.hidden.length ? 'advice.allHidden' : 'advice.empty')}</p>
        </div>
      )}

      {advice.visible.map((item) => (
        <AdviceCard key={item.id} advice={item} onHide={() => advice.hide(item.id)} />
      ))}

      {advice.hidden.length > 0 && (
        <section className="section">
          <h2 className="section-title">{t('advice.hidden')}</h2>
          {advice.hidden.map((item) => (
            <AdviceCard key={item.id} advice={item} onShow={() => advice.show(item.id)} />
          ))}
        </section>
      )}

      <p className="section-hint">{t('advice.hint')}</p>
    </Page>
  )
}

/* ---------- Тренди ---------- */

type Setter = (patch: Partial<AnalysisState>) => void

function TrendsScreen({ query }: { query: Record<string, string> }) {
  const { t } = useI18n()
  const { household, monthStarts } = useData()
  const today = useToday()
  const ledger = useLedger()
  const advice = useAdvice()
  const state = useMemo(() => parseAnalysisState(query), [query])
  lastTrends = analysisQuery(state)

  const months = useMemo(
    () => (ledger ? analysisMonths(dataStart(household, ledger.transactions), today, monthStarts) : null),
    [ledger, household, today, monthStarts],
  )

  // Перемикачі міняють той самий екран: крок у «Назад» вони не додають і сторінку не гортають.
  const set: Setter = (patch) => navigate(withQuery('analysis', analysisQuery({ ...state, ...patch })), { replace: true, keepScroll: true })

  if (!ledger || !months) return <Page title={t('tab.analysis')}>{null}</Page>

  const scopes = breakdownsFor(state.scope)

  return (
    <Page title={t('tab.analysis')}>
      <AnalysisTabs active="trends" count={advice?.visible.length} />

      {ledger.entries.length === 0 ? (
        <div className="card empty">
          <p>{t('analysis.empty')}</p>
          <button type="button" className="button" onClick={() => navigate('records/new')}>
            {t('overview.add')}
          </button>
        </div>
      ) : (
        <>
          <div className="chips chips-scroll" role="group" aria-label={t('analysis.measure')}>
            {MEASURES.map((measure) => (
              <Chip
                key={measure}
                selected={state.measure === measure}
                // Вибраний тип належить одному виду записів: з іншим видом він не має змісту.
                onClick={() => set({ measure, scope: state.scope?.by === 'category' ? null : state.scope })}
              >
                {t(`analysis.measure.${measure}`)}
              </Chip>
            ))}
          </div>

          <div className="analysis-period">
            <Segmented
              label={t('analysis.period')}
              value={String(state.period) as `${Period}`}
              options={PERIODS.map((period) => ({ value: String(period) as `${Period}`, label: t(`analysis.period.${period}`) }))}
              onChange={(value) => set({ period: value === 'all' ? 'all' : (Number(value) as Period) })}
            />
          </div>

          {hasParts(state.measure) && (
            <>
              {state.scope && <ScopeRow scope={state.scope} onClear={() => set({ scope: null, breakdown: state.scope!.by })} />}
              <div className="chips chips-scroll" role="group" aria-label={t('analysis.breakdown')}>
                {scopes.map((breakdown) => (
                  <Chip key={breakdown} selected={state.breakdown === breakdown} onClick={() => set({ breakdown })}>
                    {t(breakdown === 'category' && state.scope?.by === 'category' ? 'analysis.breakdown.subtypes' : `analysis.breakdown.${breakdown}`)}
                  </Chip>
                ))}
              </div>
            </>
          )}

          {state.measure === 'net' ? (
            <NetPanel state={state} ledger={ledger} months={months} set={set} />
          ) : state.measure === 'balance' ? (
            <BalancePanel state={state} ledger={ledger} months={months} set={set} />
          ) : (
            <FlowPanel state={state} kind={state.measure} ledger={ledger} months={months} set={set} />
          )}
        </>
      )}
    </Page>
  )
}

/* ---------- Назви й кольори рядів ---------- */

interface Named {
  label: string
  emoji?: string
}

const isRhythm = (key: string): key is Rhythm => (RHYTHMS as readonly string[]).includes(key)

/** Назва того, що вибрано або стоїть рядом у розрізі. */
function useNames() {
  const { t, categoryName } = useI18n()
  const { categoryById, memberById } = useData()
  return useMemo(() => {
    const member = (key: string): Named => {
      const found = memberById.get(key)
      return found ? { label: found.name, emoji: found.emoji } : { label: t('common.unknown') }
    }
    return (by: Scope['by'], key: string): Named => {
      switch (by) {
        case 'category': {
          const category = categoryById.get(key)
          return { label: categoryName(category), emoji: category?.emoji || undefined }
        }
        case 'rhythm':
          return { label: isRhythm(key) ? t(`rhythm.${key}`) : t('common.unknown') }
        case 'member':
          return key === SHARED_KEY ? { label: t('common.shared'), emoji: SHARED_EMOJI } : member(key)
        case 'author':
          return key === NOBODY_KEY ? { label: t('common.unknown') } : member(key)
      }
    }
  }, [t, categoryName, categoryById, memberById])
}

function ScopeRow({ scope, onClear }: { scope: Scope; onClear: () => void }) {
  const { t } = useI18n()
  const name = useNames()(scope.by, scope.key)
  return (
    <div className="scope-row">
      <span className="scope-label">{t('analysis.scope')}</span>
      <button type="button" className="chip scope-chip" onClick={onClear} aria-label={t('analysis.scope.clear', { name: name.label })}>
        {name.emoji && <span className="chip-emoji">{name.emoji}</span>}
        <span className="chip-text">{name.label}</span>
        <Icon name="close" size={16} />
      </button>
    </div>
  )
}

/* ---------- Спільні частини ---------- */

interface ToggleProps {
  on: boolean
  onChange: (on: boolean) => void
  /** Зразок лінії чи заливки: перемикач водночас підписує її на графіку. */
  sample: 'trend' | 'average' | 'unrecorded'
  children: ReactNode
}

function Toggle({ on, onChange, sample, children }: ToggleProps) {
  return (
    <button type="button" className={`chip chip-toggle${on ? ' selected' : ''}`} aria-pressed={on} onClick={() => onChange(!on)}>
      <i className={`sample sample-${sample}`} aria-hidden="true" />
      <span className="chip-text">{children}</span>
    </button>
  )
}

interface PanelProps {
  state: AnalysisState
  ledger: Ledger
  months: readonly AnalysisMonth[]
  set: Setter
}

/** Формати, спільні для всіх графіків: поділки осі, назви місяців, підпис нахилу. */
function useChartText(unit: Unit) {
  const { t, locale } = useI18n()
  const { household } = useData()
  const fmt = useFormat()
  return useMemo(() => {
    const symbol = currencySymbol(household.baseCurrency, locale)
    return {
      symbol,
      tick: (value: number) => (unit === 'percent' ? fmt.percent(value) : formatMoneyCompact(value, household.baseCurrency, locale)),
      month: (month: AnalysisMonth) => shortMonth(month.month, locale),
      /** Нахил лінії тренду словами: зміна за місяць у валюті й у відсотках або у відсоткових пунктах. */
      slope: (trend: Trend | null, fullCount: number): string => {
        if (!trend) return fullCount < TREND_MIN_MONTHS ? t('analysis.trend.needMonths', { n: fullCount }) : t('analysis.trend.noData')
        if (unit === 'percent') return t('analysis.trend.points', { points: formatPoints(trend.slope, locale) })
        const amount = fmt.money(Math.round(trend.slope), 'always')
        return trend.slopeShare === null
          ? t('analysis.trend.moneyOnly', { amount })
          : t('analysis.trend.money', { amount, percent: fmt.percent(trend.slopeShare, 'always') })
      },
    }
  }, [t, locale, household.baseCurrency, fmt, unit])
}

interface UnitSwitchProps {
  unit: Unit
  symbol: string
  onChange: (unit: Unit) => void
}

function UnitSwitch({ unit, symbol, onChange }: UnitSwitchProps) {
  const { t } = useI18n()
  return (
    <Segmented
      compact
      label={t('analysis.unit')}
      value={unit}
      options={[
        { value: 'money', label: symbol },
        { value: 'percent', label: '%' },
      ]}
      onChange={onChange}
    />
  )
}

interface MonthTableProps {
  months: readonly AnalysisMonth[]
  selected: number
  state: AnalysisState
  set: Setter
  rows: ChangeRow[]
  upIsGood: boolean
  /** Структура місяця над рядками. */
  children?: ReactNode
}

/** Таблиця вибраного місяця з перемикачем місяця й вікна середнього. */
function MonthTable({ months, selected, state, set, rows, upIsGood, children }: MonthTableProps) {
  const { t, locale } = useI18n()
  const month = months[selected]!
  const step = (index: number) => set({ month: months[index]!.month })
  return (
    <section className="section">
      <h2 className="section-title">{t('analysis.table')}</h2>
      <div className="card">
        <div className="month-stepper">
          <button type="button" className="icon-button" disabled={selected <= 0} onClick={() => step(selected - 1)} aria-label={t('overview.prevMonth')}>
            <Icon name="back" />
          </button>
          <strong>{monthTitle(month.month, locale)}</strong>
          <button
            type="button"
            className="icon-button"
            disabled={selected >= months.length - 1}
            onClick={() => step(selected + 1)}
            aria-label={t('overview.nextMonth')}
          >
            <Icon name="chevron" />
          </button>
        </div>
        {!month.full && <p className="chart-note table-note">{t(month.current ? 'analysis.table.current' : 'analysis.table.partial')}</p>}
        {children}
        <div className="table-window">
          <span>{t('analysis.window')}</span>
          <Segmented
            compact
            label={t('analysis.window')}
            value={String(state.window) as '3' | '6'}
            options={AVERAGE_WINDOWS.map((n) => ({ value: String(n) as '3' | '6', label: t('analysis.windowMonths', { n }) }))}
            onChange={(value) => set({ window: value === '6' ? 6 : 3 })}
          />
        </div>
        <ChangesTable
          rows={rows}
          upIsGood={upIsGood}
          labels={{
            previous: t('analysis.delta.previous'),
            average: t('analysis.delta.average', { n: state.window }),
            lastYear: t('analysis.delta.lastYear'),
          }}
        />
      </div>
      <p className="section-hint">{t('analysis.table.hint')}</p>
    </section>
  )
}

/** Чи є в періоді місяці, намальовані блідо. */
const hasPartial = (months: readonly AnalysisMonth[]) => months.some((month) => !month.full)

/** Лінії, які просили показати. */
function overlayOf(lines: Lines, state: AnalysisState) {
  return { line: state.trend ? lines.line : null, average: state.average ? lines.average : null }
}

/* ---------- Надходження й витрати ---------- */

function FlowPanel({ state, kind, ledger, months, set }: PanelProps & { kind: 'expense' | 'income' }) {
  const { t, locale } = useI18n()
  const { categories, monthStarts, memberById } = useData()
  const fmt = useFormat()
  const names = useNames()

  const view: FlowView = useMemo(
    () =>
      buildFlowView(ledger.entries, categories, months, monthStarts, {
        kind,
        breakdown: state.breakdown,
        scope: state.scope,
        unrecorded: state.unrecorded,
        period: state.period,
        unit: state.unit,
        window: state.window,
        month: state.month,
      }),
    [ledger.entries, categories, months, monthStarts, kind, state.breakdown, state.scope, state.unrecorded, state.period, state.unit, state.window, state.month],
  )
  const text = useChartText(view.unit)

  // Ряди графіка знизу вгору: найбільші, далі «Інше», а незареєстровані — зверху.
  const drawn = useMemo(() => {
    const regular = view.shown.filter((item) => item.key !== UNRECORDED_KEY)
    const hidden = view.shown.filter((item) => item.key === UNRECORDED_KEY)
    return [...regular, ...(view.other ? [view.other] : []), ...hidden]
  }, [view])

  // Колір типу тримається за його місце в сім'ї за весь час, тож не міняється з періодом і вибраним.
  const slots = useMemo(
    () => assignSlots(view.shown.filter((item) => item.key !== UNRECORDED_KEY).map((item) => ({ key: item.key, rank: item.rank }))),
    [view],
  )

  const paintOf = (key: string): Paint => {
    if (key === UNRECORDED_KEY) return { type: 'unrecorded' }
    if (key === OTHER_KEY) return { type: 'other' }
    if (key === TOTAL_KEY) return { type: 'accent' }
    switch (state.breakdown) {
      case 'category': {
        const slot = slots.get(key)
        return slot === undefined || slot < 0 ? { type: 'other' } : { type: 'slot', slot }
      }
      case 'rhythm':
        return isRhythm(key) ? { type: 'slot', slot: RHYTHMS.indexOf(key) } : { type: 'other' }
      case 'member':
      case 'author': {
        const member = memberById.get(key)
        return member ? { type: 'own', color: member.color } : { type: 'shared' }
      }
      case 'total':
        return { type: 'accent' }
    }
  }

  const nameOf = (key: string): Named => {
    if (key === UNRECORDED_KEY) return { label: t('unrecorded.type'), emoji: UNRECORDED_EMOJI }
    if (key === OTHER_KEY) return { label: t('analysis.other') }
    if (key === TOTAL_KEY || state.breakdown === 'total') return { label: t('analysis.recorded') }
    // Записи на самому типі, без підтипу, стоять серед його підтипів окремим рядом.
    if (state.breakdown === 'category' && state.scope?.by === 'category' && key === state.scope.key) return { label: t('analysis.noSubtype') }
    return names(state.breakdown, key)
  }

  const several = drawn.length > 1
  // Єдиний ряд, що збігається з вибраним типом, — це сам тип без підтипів: окремо його не називають.
  const leaf =
    state.breakdown === 'category' && state.scope?.by === 'category' && view.series.length === 1 && view.series[0]!.key === state.scope.key
  // Ряди мають назви й кольори, коли їх кілька або коли розріз ділить суму на частини — хай поки що й одну.
  const named = several || (state.breakdown !== 'total' && !leaf)
  const form: Form = several && state.breakdown !== 'total' ? state.form : 'stack'
  const lines = form === 'lines'

  const series: ChartSeries[] = drawn.map((item) => ({
    key: item.key,
    label: nameOf(item.key).label,
    paint: named ? paintOf(item.key) : { type: 'accent' },
    values: item.values,
    line: lines && state.trend ? item.line : undefined,
    average: lines && state.average ? item.average : undefined,
  }))
  const legend: LegendItem[] = named ? series.map((item) => ({ key: item.key, label: item.label, paint: item.paint })) : []

  // У відсотках частини разом завжди дають 100%: лінії суми там немає.
  const totalLine = !lines && !view.wholeIsFlat
  const caption = lines ? t('analysis.trend.perSeries') : view.wholeIsFlat ? t('analysis.trend.flat') : text.slope(view.total.trend, view.fullCount)

  const open = (key: string) => {
    const next = drillInto(state, key)
    return next ? () => navigate(withQuery('analysis', analysisQuery(next))) : undefined
  }

  const shares = (item: ViewSeries, family: boolean): string => {
    const parts: string[] = []
    if (kind === 'expense') {
      if (family) parts.push(t('analysis.share.expense', { percent: fmt.percent(item.row.expenseShare) }))
      parts.push(t('analysis.share.income', { percent: fmt.percent(item.row.incomeShare) }))
    } else if (family) {
      parts.push(t('analysis.share.incomes', { percent: fmt.percent(item.row.incomeShare) }))
    }
    return parts.join(' · ')
  }
  const trendNote = (item: ViewSeries): string | null => {
    if (!item.moneyTrend) return null
    const amount = fmt.money(Math.round(item.moneyTrend.slope), 'always')
    return item.moneyTrend.slopeShare === null
      ? t('analysis.rowTrendOnly', { amount })
      : t('analysis.rowTrend', { amount, percent: fmt.percent(item.moneyTrend.slopeShare, 'always') })
  }
  const notes = (item: ViewSeries, family: boolean) => [shares(item, family), trendNote(item)].filter((note): note is string => Boolean(note))

  // Ряд без суми в цьому місяці й без чого порівнювати нічого не каже: у таблиці його немає.
  const quiet = (item: ViewSeries) =>
    item.row.amount === 0 && !item.row.changes.toPrevious.base && !item.row.changes.toAverage.base && !item.row.changes.toLastYear.base
  const listed = named ? view.series.filter((item) => !quiet(item)) : []
  const rows: ChangeRow[] = [
    ...listed.map((item) => ({
      key: item.key,
      ...nameOf(item.key),
      paint: paintOf(item.key),
      amount: item.row.amount,
      changes: item.row.changes,
      notes: notes(item, true),
      onOpen: open(item.key),
    })),
    {
      key: SUM_ROW,
      label: t('common.total'),
      amount: view.total.row.amount,
      changes: view.total.row.changes,
      // Усе разом — це завжди 100% своїх витрат чи надходжень: частку має лише вибране.
      notes: notes(view.total, state.scope !== null),
      strong: true,
    },
  ]

  const structure = drawn.map((item) => ({
    key: item.key,
    label: nameOf(item.key).label,
    paint: paintOf(item.key),
    value: item.row.amount,
    share: item.row.ofTotal,
  }))

  const title = state.scope
    ? t('analysis.chart.scoped', { measure: t(`analysis.measure.${kind}`), name: names(state.scope.by, state.scope.key).label })
    : t(`analysis.chart.${kind}`)

  return (
    <>
      <Section title={title}>
        <div className="chart-card">
          {(view.percentOf || (several && state.breakdown !== 'total')) && (
            <div className="chart-top">
              {view.percentOf ? <UnitSwitch unit={view.unit} symbol={text.symbol} onChange={(unit) => set({ unit })} /> : <span />}
              {several && state.breakdown !== 'total' && (
                <Segmented
                  compact
                  label={t('analysis.form')}
                  value={form}
                  options={[
                    { value: 'stack', label: t('analysis.form.stack') },
                    { value: 'lines', label: t('analysis.form.lines') },
                  ]}
                  onChange={(value) => set({ form: value })}
                />
              )}
            </div>
          )}
          <MonthChart
            months={view.months}
            form={form}
            series={series}
            partialLine="dot"
            overlay={totalLine ? overlayOf(view.total, state) : undefined}
            selected={view.selected}
            onSelect={(index) => set({ month: view.months[index]!.month })}
            tick={text.tick}
            monthLabel={text.month}
            describe={(index) => `${monthTitle(view.months[index]!.month, locale)}: ${fmt.money(view.total.amounts[index]!)}`}
            label={title}
          />
          {legend.length > 0 && <Legend items={legend} />}
          <div className="chips chart-toggles">
            <Toggle on={state.trend} onChange={(trend) => set({ trend })} sample="trend">
              {t('analysis.toggle.trend')}
            </Toggle>
            <Toggle on={state.average} onChange={(average) => set({ average })} sample="average">
              {t('analysis.toggle.average')}
            </Toggle>
            {view.hasUnrecorded && (
              <Toggle on={state.unrecorded} onChange={(unrecorded) => set({ unrecorded })} sample="unrecorded">
                {t('analysis.toggle.unrecorded')}
              </Toggle>
            )}
          </div>
          <p className="chart-caption">{caption}</p>
          {view.unit === 'percent' && view.percentOf && (
            <p className="chart-note">
              {t(view.percentOf === 'expenses' ? 'analysis.percentOf.expenses' : kind === 'expense' ? 'analysis.percentOf.income' : 'analysis.percentOf.incomes')}
            </p>
          )}
          {hasPartial(view.months) && <p className="chart-note">{t('analysis.partial')}</p>}
        </div>
      </Section>

      <MonthTable months={view.months} selected={view.selected} state={state} set={set} rows={rows} upIsGood={kind === 'income'}>
        {structure.filter((part) => part.value > 0).length > 1 && (
          <div className="structure">
            <span className="structure-title">{t('analysis.structure')}</span>
            <SegmentBar parts={structure} percent={fmt.percent} label={t('analysis.structure')} />
          </div>
        )}
      </MonthTable>
    </>
  )
}

/* ---------- Чистий потік ---------- */

function NetPanel({ state, ledger, months, set }: PanelProps) {
  const { t, locale } = useI18n()
  const { categories, monthStarts } = useData()
  const fmt = useFormat()

  const view = useMemo(
    () =>
      buildNetView(ledger.entries, categories, months, monthStarts, {
        period: state.period,
        window: state.window,
        month: state.month,
        unit: state.unit,
        unrecorded: state.unrecorded,
      }),
    [ledger.entries, categories, months, monthStarts, state.period, state.window, state.month, state.unit, state.unrecorded],
  )
  const text = useChartText(view.unit)
  const title = t('analysis.chart.net')
  const series: ChartSeries[] = [{ key: 'net', label: t('analysis.measure.net'), paint: { type: 'accent' }, values: view.values }]
  const at = view.selected

  const rows: ChangeRow[] = [
    {
      key: 'net',
      label: t('analysis.measure.net'),
      amount: view.row.amount,
      changes: view.row.changes,
      notes: [
        t('analysis.net.parts', { income: fmt.money(view.incomes[at]!), expense: fmt.money(view.expenses[at]!) }),
        t('analysis.net.rate', { percent: fmt.percent(view.row.rate) }),
      ],
      strong: true,
    },
  ]

  return (
    <>
      <Section title={title}>
        <div className="chart-card">
          <div className="chart-top">
            <UnitSwitch unit={view.unit} symbol={text.symbol} onChange={(unit) => set({ unit })} />
          </div>
          <MonthChart
            months={view.months}
            form="signed"
            series={series}
            overlay={overlayOf(view, state)}
            selected={view.selected}
            onSelect={(index) => set({ month: view.months[index]!.month })}
            tick={text.tick}
            monthLabel={text.month}
            describe={(index) => `${monthTitle(view.months[index]!.month, locale)}: ${fmt.money(view.amounts[index]!, 'always')}`}
            label={title}
          />
          <div className="chips chart-toggles">
            <Toggle on={state.trend} onChange={(trend) => set({ trend })} sample="trend">
              {t('analysis.toggle.trend')}
            </Toggle>
            <Toggle on={state.average} onChange={(average) => set({ average })} sample="average">
              {t('analysis.toggle.average')}
            </Toggle>
            {view.hasUnrecorded && (
              <Toggle on={state.unrecorded} onChange={(unrecorded) => set({ unrecorded })} sample="unrecorded">
                {t('analysis.toggle.unrecorded')}
              </Toggle>
            )}
          </div>
          <p className="chart-caption">{text.slope(view.trend, view.fullCount)}</p>
          {view.unit === 'percent' && <p className="chart-note">{t('analysis.percentOf.rate')}</p>}
          {hasPartial(view.months) && <p className="chart-note">{t('analysis.partial')}</p>}
        </div>
      </Section>

      <MonthTable months={view.months} selected={view.selected} state={state} set={set} rows={rows} upIsGood />
    </>
  )
}

/* ---------- Залишок ---------- */

function BalancePanel({ state, ledger, months, set }: PanelProps) {
  const { t, locale } = useI18n()
  const { household, reserveFund } = useData()
  const today = useToday()
  const fmt = useFormat()

  const view = useMemo(
    () =>
      buildBalanceView(household, ledger.transactions, ledger.checks, reserveFund, months, today, {
        period: state.period,
        window: state.window,
        month: state.month,
      }),
    [household, ledger.transactions, ledger.checks, reserveFund, months, today, state.period, state.window, state.month],
  )
  const text = useChartText('money')
  const title = t('analysis.chart.balance')
  const series: ChartSeries[] = [{ key: 'balance', label: t('analysis.measure.balance'), paint: { type: 'accent' }, values: view.values }]
  const hasReserve = view.reserve.some((value) => value > 0)
  const reserve = view.reserve[view.selected]!
  const month = view.months[view.selected]!

  const rows: ChangeRow[] = [
    {
      key: 'balance',
      label: t(month.current ? 'analysis.balance.today' : 'analysis.balance.end'),
      amount: view.row.amount,
      changes: view.row.changes,
      notes: reserve > 0 ? [t('analysis.balance.reserve', { amount: fmt.money(reserve), free: fmt.money(view.row.amount - reserve, 'always') })] : [],
      strong: true,
    },
  ]

  return (
    <>
      <Section title={title}>
        <div className="chart-card">
          <MonthChart
            months={view.months}
            form="lines"
            series={series}
            overlay={overlayOf(view, state)}
            level={hasReserve ? view.reserve : undefined}
            zero={false}
            selected={view.selected}
            onSelect={(index) => set({ month: view.months[index]!.month })}
            tick={text.tick}
            monthLabel={text.month}
            describe={(index) => `${monthTitle(view.months[index]!.month, locale)}: ${fmt.money(view.amounts[index]!)}`}
            label={title}
          />
          <div className="chips chart-toggles">
            <Toggle on={state.trend} onChange={(trend) => set({ trend })} sample="trend">
              {t('analysis.toggle.trend')}
            </Toggle>
            <Toggle on={state.average} onChange={(average) => set({ average })} sample="average">
              {t('analysis.toggle.average')}
            </Toggle>
          </div>
          {hasReserve && (
            <p className="chart-key">
              <i className="sample sample-level" aria-hidden="true" />
              {t('analysis.legend.reserve')}
            </p>
          )}
          <p className="chart-caption">{text.slope(view.trend, view.fullCount)}</p>
          {hasPartial(view.months) && <p className="chart-note">{t('analysis.partial')}</p>}
        </div>
      </Section>

      <MonthTable months={view.months} selected={view.selected} state={state} set={set} rows={rows} upIsGood />
    </>
  )
}
