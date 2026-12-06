import { useMemo, useState } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { useForecastInput } from '../app/plan'
import { useFormat } from '../app/queries'
import { goUp, navigate } from '../app/router'
import { useSettled } from '../app/settled'
import {
  horizonOf,
  horizonOptions,
  useForecastAxis,
  usePlanItemsById,
  useScenarioText,
  useScenarios,
  type HorizonKey,
  type ItemLookup,
} from '../app/scenarios'
import { Legend } from '../components/charts/Legend'
import { MonthChart, type ChartSeries } from '../components/charts/MonthChart'
import { ConfirmDialog } from '../components/Dialog'
import { Notice } from '../components/Fields'
import { Icon } from '../components/Icon'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { Segmented } from '../components/Segmented'
import type { ForecastInput } from '../lib/forecast'
import { longDate, monthPhrase, monthTitle } from '../lib/format'
import type { Scenario } from '../lib/model'
import { changesPlan, runScenario, scenarioWarnings, type Compared, type ScenarioWarning } from '../lib/scenario'
import { deleteScenario, saveScenario, transferScenario } from '../services/store'

const BACK = 'plan/scenarios'

const toneOf = (value: number) => (value < 0 ? 'neg' : value > 0 ? 'pos' : '')

/** Один сценарій: його зміни, результат на горизонті й перенесення в план. */
export function ScenarioScreen({ id }: { id: string }) {
  const { t } = useI18n()
  const scenarios = useScenarios()
  const input = useForecastInput()
  const settled = useSettled()

  if (!scenarios || !input) {
    return (
      <Page title="" back={BACK}>
        {null}
      </Page>
    )
  }
  const scenario = scenarios.find((item) => item.id === id)
  if (!scenario) {
    // Щойно створений сценарій доходить сюди на мить пізніше за перехід: до того часу екран порожній.
    return (
      <Page title={settled ? t('scenarios.list') : ''} back={BACK}>
        {settled && <Notice kind="error">{t('scenario.notFound')}</Notice>}
      </Page>
    )
  }
  return <ScenarioView key={scenario.id} scenario={scenario} input={input} />
}

interface CellsProps {
  value: Compared
  /** Чистий потік показується зі знаком і без сценарію; залишок — як звичайна сума. */
  signed?: boolean
}

/** Три клітинки в ряд: без сценарію, зі сценарієм, різниця у валюті й у відсотках. */
function ComparedCells({ value, signed }: CellsProps) {
  const { t } = useI18n()
  const fmt = useFormat()
  const sign = signed ? 'always' : 'auto'
  return (
    <div className="change-cells">
      <span className="change-cell">
        <small>{t('scenario.col.base')}</small>
        <b>{fmt.money(value.base, sign)}</b>
      </span>
      <span className="change-cell">
        <small>{t('scenario.col.scenario')}</small>
        <b>{fmt.money(value.scenario, sign)}</b>
      </span>
      <span className="change-cell">
        <small>{t('scenario.col.diff')}</small>
        <b className={toneOf(value.diff)}>{fmt.money(value.diff, 'always')}</b>
        <span>{fmt.percent(value.share, 'always')}</span>
      </span>
    </div>
  )
}

function ScenarioView({ scenario, input }: { scenario: Scenario; input: ForecastInput }) {
  const { t, tn, locale } = useI18n()
  const { categoryById } = useData()
  const fmt = useFormat()
  const text = useScenarioText()
  const axis = useForecastAxis()
  const planItems = usePlanItemsById()
  const [confirm, setConfirm] = useState<'transfer' | 'delete' | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [chosenMonth, setChosenMonth] = useState<number | null>(null)

  const applied = scenario.appliedDate !== null
  const result = useMemo(() => runScenario(input, scenario), [input, scenario])
  const warnings = useMemo(() => scenarioWarnings(result.base, result.scenario), [result])
  const months = useMemo(() => axis.months(result.months), [axis, result.months])
  const lookup = useMemo<ItemLookup>(
    () => ({ category: (id) => categoryById.get(id), planItem: (id) => input.index.itemById.get(id) ?? planItems?.get(id) }),
    [categoryById, input.index, planItems],
  )
  const skipped = new Map(result.plan.skipped.map((skip) => [skip.itemId, skip.reason]))
  const selected = Math.min(chosenMonth ?? months.length - 1, months.length - 1)
  const last = result.months[result.months.length - 1]
  const reserve = result.months.map((row) => row.reserve)
  const hasReserve = reserve.some((value) => value > 0)
  const canTransfer = changesPlan(result.plan)

  const series: ChartSeries[] = [
    { key: 'base', label: t('scenario.col.base'), paint: { type: 'shared' }, values: result.months.map((row) => row.endBalance.base) },
    { key: 'scenario', label: t('scenario.col.scenario'), paint: { type: 'slot', slot: 0 }, values: result.months.map((row) => row.endBalance.scenario) },
  ]
  const describe = (index: number) => {
    const row = result.months[index]!
    return t('scenario.chartMonth', {
      month: monthTitle(row.month, locale),
      base: fmt.money(row.endBalance.base),
      scenario: fmt.money(row.endBalance.scenario),
    })
  }

  const run = async (action: () => Promise<unknown>, leave = false) => {
    setConfirm(null)
    setBusy(true)
    setFailed(false)
    try {
      await action()
      if (leave) goUp(BACK)
      else setBusy(false)
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  const warningCard = (warning: ScenarioWarning) => {
    const key = `${warning.kind}-${warning.state}`
    if (warning.state === 'gone') {
      return (
        <div key={key} className="card callout" role="status">
          <span className="callout-icon ok">
            <Icon name="check" />
          </span>
          <span className="callout-main">
            <strong>{t(`scenario.${warning.kind}.goneTitle`)}</strong>
            <span className="callout-text">
              {t(`scenario.${warning.kind}.goneText`, { baseMonth: monthPhrase(warning.baseMonth, locale), baseAmount: fmt.money(warning.baseAmount) })}
            </span>
          </span>
        </div>
      )
    }
    const month = monthTitle(warning.month, locale)
    const amount = fmt.money(warning.amount)
    const title =
      warning.state === 'new'
        ? t(`scenario.${warning.kind}.newTitle`)
        : t(warning.kind === 'short' ? 'forecast.shortTitle' : 'forecast.negativeTitle')
    const body =
      warning.state === 'new'
        ? t(`scenario.${warning.kind}.newText`, { month, amount })
        : t(`scenario.${warning.kind}.bothText`, {
            month,
            amount,
            baseMonth: monthPhrase(warning.baseMonth, locale),
            baseAmount: fmt.money(warning.baseAmount),
          })
    return (
      <div key={key} className={`card callout${warning.kind === 'negative' ? ' callout-danger' : ''}`} role="status">
        <span className="callout-icon">
          <Icon name="warning" />
        </span>
        <span className="callout-main">
          <strong>{title}</strong>
          <span className="callout-text">{body}</span>
        </span>
      </div>
    )
  }

  return (
    <Page
      title={scenario.name}
      back={BACK}
      actions={
        <button type="button" className="icon-button" onClick={() => navigate(`plan/scenario/${scenario.id}/edit`)} aria-label={t('scenario.editTitle')}>
          <Icon name="edit" />
        </button>
      }
    >
      {applied && <Notice kind="success">{t('scenario.appliedNote', { date: longDate(scenario.appliedDate!, locale) })}</Notice>}

      <Section title={t('scenario.changes')}>
        {scenario.items.length === 0 && (
          <div className="row">
            <span className="row-main">
              <span className="row-detail">{t('scenario.noChanges')}</span>
            </span>
          </div>
        )}
        {scenario.items.map((item) => {
          const line = text.line(item, lookup)
          const skip = applied ? undefined : skipped.get(item.id)
          return (
            <ListRow
              key={item.id}
              leading={<span className="tx-emoji">{line.emoji}</span>}
              label={line.title}
              detail={
                <>
                  {/* Про прибраний платіж каже сама позначка: двічі те саме не пишемо. */}
                  {skip !== 'missing' && line.detail}
                  {skip && <span className="row-line warn">{t(`scenario.skip.${skip}`)}</span>}
                </>
              }
              value={line.amount ? <span className={`row-strong${line.amount.income ? ' pos' : ''}`}>{text.amount(line.amount)}</span> : undefined}
              chevron={!applied}
              onClick={applied ? undefined : () => navigate(`plan/scenario/${scenario.id}/item/${item.id}`)}
            />
          )
        })}
        {!applied && <ListRow icon="plus" label={t('scenario.addChange')} onClick={() => navigate(`plan/scenario/${scenario.id}/item/new`)} />}
      </Section>

      {applied ? (
        <div className="form-actions">
          <button type="button" className="button button-large" onClick={() => navigate('plan/items')}>
            {t('scenario.openItems')}
          </button>
        </div>
      ) : scenario.items.length === 0 ? (
        <Notice>{t('scenario.resultEmpty')}</Notice>
      ) : (
        <>
          <Section title={t('scenario.result')}>
            <div className="scenario-result">
              <Segmented<HorizonKey>
                label={t('scenario.horizon')}
                value={`${scenario.horizonMonths}`}
                options={horizonOptions(tn)}
                onChange={(key) => void run(() => saveScenario({ name: scenario.name, horizonMonths: horizonOf(key) }, scenario.id))}
              />
              {last && (
                <div className="scenario-total">
                  <span className="scenario-total-title">{t('scenario.endOf', { month: monthPhrase(last.month, locale) })}</span>
                  <ComparedCells value={result.total.endBalance} />
                </div>
              )}
            </div>
          </Section>

          {warnings.map(warningCard)}
          {warnings.length === 0 && (
            <div className="card callout" role="status">
              <span className="callout-icon ok">
                <Icon name="check" />
              </span>
              <span className="callout-main">
                <span>{t(hasReserve ? 'scenario.ok' : 'scenario.okNoReserve')}</span>
              </span>
            </div>
          )}

          <Section>
            <div className="chart-card">
              <MonthChart
                months={months}
                form="lines"
                series={series}
                level={hasReserve ? reserve : undefined}
                zero={false}
                dimPartial={false}
                selected={selected}
                onSelect={setChosenMonth}
                tick={axis.tick}
                monthLabel={axis.monthLabel}
                describe={describe}
                label={t('scenario.chart')}
              />
              <Legend items={series} />
              {hasReserve && (
                <p className="chart-key">
                  <i className="sample sample-level" aria-hidden="true" />
                  {t('analysis.legend.reserve')}
                </p>
              )}
              <p className="chart-caption">{describe(selected)}</p>
            </div>
          </Section>

          <Section title={t('scenario.byMonth')} hint={t('scenario.byMonthHint')}>
            {result.months.map((row, index) => (
              <div
                key={row.month}
                className={`row forecast-row scenario-month${
                  row.endBalance.scenario < 0 ? ' negative' : row.endBalance.scenario < row.reserve ? ' short' : ''
                }${index === selected ? ' selected' : ''}`}
              >
                <div className="forecast-head">
                  <span className="row-main">
                    <span className="row-label">{monthTitle(row.month, locale)}</span>
                    {row.isCurrent && <span className="row-detail">{t('forecast.thisMonth')}</span>}
                  </span>
                </div>
                <div className="scenario-measure">
                  <span className="scenario-measure-title">{t('scenario.net')}</span>
                  <ComparedCells value={row.net} signed />
                </div>
                <div className="scenario-measure">
                  <span className="scenario-measure-title">{t('scenario.endBalance')}</span>
                  <ComparedCells value={row.endBalance} />
                </div>
              </div>
            ))}
          </Section>
        </>
      )}

      {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}

      {!applied && scenario.items.length > 0 && (
        <div className="form-actions">
          <button type="button" className="button button-large" disabled={busy || !canTransfer} onClick={() => setConfirm('transfer')}>
            {t('scenario.transfer')}
          </button>
          {!canTransfer && <p className="form-note">{t('scenario.transferNothing')}</p>}
        </div>
      )}

      <button
        type="button"
        className="button button-plain button-danger button-large section-button"
        disabled={busy}
        onClick={() => setConfirm('delete')}
      >
        {t('scenario.delete')}
      </button>

      {confirm === 'transfer' && (
        <ConfirmDialog
          title={t('scenario.transferTitle')}
          confirmLabel={t('scenario.transfer')}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void run(() => transferScenario(scenario.id))}
        >
          <p>{t('scenario.transferText', { created: result.plan.created.length, updated: result.plan.updated.length })}</p>
          {result.plan.skipped.length > 0 && <p>{t('scenario.transferSkipped')}</p>}
        </ConfirmDialog>
      )}

      {confirm === 'delete' && (
        <ConfirmDialog
          title={t('scenario.deleteTitle')}
          confirmLabel={t('common.remove')}
          danger
          onCancel={() => setConfirm(null)}
          onConfirm={() => void run(() => deleteScenario(scenario.id), true)}
        >
          {t(applied ? 'scenario.deleteAppliedText' : 'scenario.deleteText')}
        </ConfirmDialog>
      )}
    </Page>
  )
}
