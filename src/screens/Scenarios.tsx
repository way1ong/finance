import { useMemo, useState, type KeyboardEvent } from 'react'
import { useI18n } from '../app/i18n'
import { useForecastInput } from '../app/plan'
import { useFormat } from '../app/queries'
import { goUp, navigate } from '../app/router'
import { horizonOf, horizonOptions, useForecastAxis, useScenarios, type HorizonKey } from '../app/scenarios'
import { useToday } from '../app/today'
import { Legend, Swatch } from '../components/charts/Legend'
import { MonthChart, type ChartSeries, type Paint } from '../components/charts/MonthChart'
import { Fab } from '../components/Fab'
import { Field, FieldGroup, Notice, TextInput } from '../components/Fields'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { PlanTabs } from '../components/PlanTabs'
import { Segmented } from '../components/Segmented'
import { LIMITS } from '../lib/exchange'
import type { ForecastInput } from '../lib/forecast'
import { monthPhrase, monthTitle, shortDate } from '../lib/format'
import type { Scenario, ScenarioHorizon } from '../lib/model'
import { changesPlan, compareScenarios, compared, runScenario, type ScenarioLine } from '../lib/scenario'
import { saveScenario } from '../services/store'

const BACK = 'plan/scenarios'
/** Скільки сценаріїв уміщається на графіку порівняння: стільки кольорів має палітра. */
const COMPARE_MAX = 8

const toneOf = (value: number) => (value < 0 ? 'neg' : value > 0 ? 'pos' : '')

/** Усі сценарії «Що якби»: чинні з різницею залишку й перенесені в план окремо. */
export function ScenariosScreen() {
  const { t, tn, locale } = useI18n()
  const scenarios = useScenarios()
  const input = useForecastInput()
  const fmt = useFormat()
  const today = useToday()

  // Різниця залишку на кінець горизонту для кожного чинного сценарію.
  const effects = useMemo(() => {
    const out = new Map<string, { diff: number; changes: boolean }>()
    if (!scenarios || !input) return out
    for (const scenario of scenarios) {
      if (scenario.appliedDate !== null) continue
      const result = runScenario(input, scenario)
      out.set(scenario.id, { diff: result.total.endBalance.diff, changes: changesPlan(result.plan) })
    }
    return out
  }, [scenarios, input])

  if (!scenarios || !input) return <Page title={t('tab.plan')}>{null}</Page>

  const open = scenarios.filter((scenario) => scenario.appliedDate === null)
  const applied = scenarios.filter((scenario) => scenario.appliedDate !== null)
  const sizeOf = (scenario: Scenario) => `${tn('scenarios.changes', scenario.items.length)} · ${tn('scenarios.months', scenario.horizonMonths)}`

  return (
    <Page title={t('tab.plan')}>
      <PlanTabs active="scenarios" />

      {scenarios.length === 0 ? (
        <div className="card empty">
          <p>{t('scenarios.intro')}</p>
          <button type="button" className="button" onClick={() => navigate('plan/scenario/new')}>
            {t('scenarios.new')}
          </button>
        </div>
      ) : (
        <Notice>{t('scenarios.intro')}</Notice>
      )}

      {open.length > 0 && (
        <Section title={t('scenarios.list')} hint={t('scenarios.listHint')}>
          {open.map((scenario) => {
            const effect = effects.get(scenario.id)
            return (
              <ListRow
                key={scenario.id}
                leading={<span className="tx-emoji">🔮</span>}
                label={scenario.name}
                detail={sizeOf(scenario)}
                value={
                  !effect ? undefined : effect.changes ? (
                    <strong className={`row-strong ${toneOf(effect.diff)}`}>{fmt.money(effect.diff, 'always')}</strong>
                  ) : (
                    <span className="row-quiet">{t('scenarios.noEffect')}</span>
                  )
                }
                chevron
                onClick={() => navigate(`plan/scenario/${scenario.id}`)}
              />
            )
          })}
        </Section>
      )}

      {open.length > 1 && (
        <button type="button" className="button button-plain button-large section-button" onClick={() => navigate('plan/compare')}>
          {t('scenarios.compare')}
        </button>
      )}

      {applied.length > 0 && (
        <Section title={t('scenarios.applied')}>
          {applied.map((scenario) => (
            <ListRow
              key={scenario.id}
              leading={<span className="tx-emoji">✅</span>}
              label={scenario.name}
              detail={`${tn('scenarios.changes', scenario.items.length)} · ${t('scenarios.appliedOn', { date: shortDate(scenario.appliedDate!, locale, today) })}`}
              chevron
              onClick={() => navigate(`plan/scenario/${scenario.id}`)}
            />
          ))}
        </Section>
      )}

      <Fab label={t('scenarios.new')} onClick={() => navigate('plan/scenario/new')} />
    </Page>
  )
}

/** Сценарій: новий або правка назви й горизонту наявного. */
export function ScenarioFormScreen({ id }: { id?: string }) {
  const { t } = useI18n()
  const scenarios = useScenarios()
  const back = id ? `plan/scenario/${id}` : BACK
  if (!scenarios) {
    return (
      <Page title="" back={back}>
        {null}
      </Page>
    )
  }
  const existing = id ? (scenarios.find((scenario) => scenario.id === id) ?? null) : null
  if (id && !existing) {
    return (
      <Page title={t('scenario.editTitle')} back={BACK}>
        <Notice kind="error">{t('scenario.notFound')}</Notice>
      </Page>
    )
  }
  return <ScenarioForm key={id ?? 'new'} existing={existing} back={back} />
}

function ScenarioForm({ existing, back }: { existing: Scenario | null; back: string }) {
  const { t, tn } = useI18n()
  const [name, setName] = useState(existing?.name ?? '')
  const [horizon, setHorizon] = useState<ScenarioHorizon>(existing?.horizonMonths ?? 12)
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const save = async () => {
    setSubmitted(true)
    if (!name.trim()) return
    setBusy(true)
    setFailed(false)
    try {
      const id = await saveScenario({ name, horizonMonths: horizon }, existing?.id)
      // Новий сценарій відкривається одразу: «Назад» із нього веде до списку, а не до порожньої форми.
      if (existing) goUp(back)
      else navigate(`plan/scenario/${id}`, { replace: true })
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }
  const blur = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur()
  }

  return (
    <Page title={t(existing ? 'scenario.editTitle' : 'scenario.newTitle')} back={back}>
      {!existing && <Notice>{t('scenarios.intro')}</Notice>}

      <Section>
        <div className="form-fields in-card">
          <Field label={t('plan.form.name')} error={submitted && !name.trim() ? t('plan.form.nameRequired') : undefined}>
            <TextInput
              value={name}
              maxLength={LIMITS.name}
              placeholder={t('scenario.namePlaceholder')}
              autoCapitalize="sentences"
              enterKeyHint="done"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={blur}
            />
          </Field>

          <FieldGroup label={t('scenario.horizon')} hint={t('scenario.horizonHint')}>
            <Segmented<HorizonKey>
              label={t('scenario.horizon')}
              value={`${horizon}`}
              options={horizonOptions(tn)}
              onChange={(key) => setHorizon(horizonOf(key))}
            />
          </FieldGroup>
        </div>
      </Section>

      {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}

      <div className="form-actions">
        <button type="button" className="button button-large" disabled={busy} onClick={() => void save()}>
          {t(existing ? 'common.save' : 'scenario.create')}
        </button>
      </div>
    </Page>
  )
}

/** Кілька сценаріїв поруч: лінії залишку на одному графіку й підсумок кожного. */
export function CompareScreen() {
  const { t } = useI18n()
  const scenarios = useScenarios()
  const input = useForecastInput()
  const open = useMemo(() => (scenarios ?? []).filter((scenario) => scenario.appliedDate === null), [scenarios])

  if (!scenarios || !input) {
    return (
      <Page title={t('compare.title')} back={BACK}>
        {null}
      </Page>
    )
  }
  if (open.length < 2) {
    return (
      <Page title={t('compare.title')} back={BACK}>
        <Notice>{t('compare.tooFew')}</Notice>
      </Page>
    )
  }
  return <CompareView scenarios={open} input={input} />
}

function CompareView({ scenarios, input }: { scenarios: Scenario[]; input: ForecastInput }) {
  const { t, tn, locale } = useI18n()
  const fmt = useFormat()
  const axis = useForecastAxis()
  const [horizon, setHorizon] = useState<ScenarioHorizon>(12)
  // Колір закріплюється за сценарієм, доки той на графіку: вимкнення сусіда інших не перефарбовує.
  const [slots, setSlots] = useState<Record<string, number>>(() =>
    Object.fromEntries(scenarios.slice(0, COMPARE_MAX).map((scenario, i) => [scenario.id, i])),
  )
  const [chosenMonth, setChosenMonth] = useState<number | null>(null)
  const [full, setFull] = useState(false)

  const picked = useMemo(() => scenarios.filter((scenario) => slots[scenario.id] !== undefined), [scenarios, slots])
  const view = useMemo(() => compareScenarios(input, picked, horizon), [input, picked, horizon])
  const months = useMemo(() => axis.months(view.months), [axis, view.months])
  const selected = Math.min(chosenMonth ?? months.length - 1, months.length - 1)

  const toggle = (id: string) => {
    if (slots[id] !== undefined) {
      const { [id]: _removed, ...rest } = slots
      setSlots(rest)
      setFull(false)
      return
    }
    const taken = new Set(picked.map((scenario) => slots[scenario.id]))
    const free = [...Array(COMPARE_MAX).keys()].find((slot) => !taken.has(slot))
    if (free === undefined) {
      setFull(true)
      return
    }
    setSlots({ ...Object.fromEntries(picked.map((scenario) => [scenario.id, slots[scenario.id]!])), [id]: free })
  }

  const basePaint: Paint = { type: 'shared' }
  const paintOf = (id: string): Paint => ({ type: 'slot', slot: slots[id] ?? 0 })
  const series: ChartSeries[] = [
    { key: 'base', label: t('scenario.col.base'), paint: basePaint, values: view.base.balances },
    ...view.scenarios.map((line) => ({ key: line.id, label: line.name, paint: paintOf(line.id), values: line.balances })),
  ]
  const reserve = view.months.map((row) => row.reserve)
  const hasReserve = reserve.some((value) => value > 0)
  const month = view.months[selected]
  const baseAt = view.base.balances[selected] ?? 0

  /** Найменший залишок і перше попередження однієї лінії. */
  const facts = (line: ScenarioLine) => {
    const out: { key: string; text: string; tone?: 'neg' | 'warn' }[] = []
    if (line.lowest) {
      out.push({ key: 'lowest', text: t('compare.lowest', { amount: fmt.money(line.lowest.amount), month: monthPhrase(line.lowest.month, locale) }) })
    }
    const { firstShortfall: short, firstNegative: negative } = line
    // Як і у прогнозі: фонд окремим рядком, лише якщо його зачеплено раніше, ніж гроші закінчаться.
    if (short && (!negative || short.month < negative.month)) {
      out.push({ key: 'short', tone: 'warn', text: t('compare.short', { month: monthPhrase(short.month, locale), amount: fmt.money(short.amount) }) })
    }
    if (negative) out.push({ key: 'negative', tone: 'neg', text: t('compare.negative', { month: monthPhrase(negative.month, locale) }) })
    if (!short && !negative) out.push({ key: 'fine', text: t(hasReserve ? 'compare.fine' : 'compare.fineNoReserve') })
    return out
  }
  const detail = (lines: { key: string; text: string; tone?: 'neg' | 'warn' }[]) => (
    <>
      {lines.map((line) => (
        <span key={line.key} className={`row-line${line.tone ? ` ${line.tone}` : ''}`}>
          {line.text}
        </span>
      ))}
    </>
  )

  return (
    <Page title={t('compare.title')} back={BACK}>
      <Segmented<HorizonKey> label={t('scenario.horizon')} value={`${horizon}`} options={horizonOptions(tn)} onChange={(key) => setHorizon(horizonOf(key))} />

      <Section title={t('compare.pick')}>
        <div className="chips compare-chips" role="group" aria-label={t('compare.pick')}>
          {scenarios.map((scenario) => {
            const on = slots[scenario.id] !== undefined
            return (
              <button
                key={scenario.id}
                type="button"
                className={`chip chip-toggle${on ? ' selected' : ''}`}
                aria-pressed={on}
                onClick={() => toggle(scenario.id)}
              >
                {on && <Swatch paint={paintOf(scenario.id)} />}
                <span className="chip-text">{scenario.name}</span>
              </button>
            )
          })}
        </div>
      </Section>
      {full && <Notice>{t('compare.limit')}</Notice>}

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
            describe={(index) => `${monthTitle(months[index]!.month, locale)}: ${fmt.money(view.base.balances[index] ?? 0)}`}
            label={t('compare.chart')}
          />
          <Legend items={series} />
          {hasReserve && (
            <p className="chart-key">
              <i className="sample sample-level" aria-hidden="true" />
              {t('analysis.legend.reserve')}
            </p>
          )}
        </div>
      </Section>

      {month && (
        <Section title={t('compare.monthTitle', { month: monthPhrase(month.month, locale) })}>
          <ListRow leading={<Swatch paint={basePaint} />} label={t('scenario.col.base')} value={<span className="row-strong">{fmt.money(baseAt)}</span>} />
          {view.scenarios.map((line) => {
            const balance = line.balances[selected] ?? 0
            const toBase = compared(baseAt, balance)
            return (
              <ListRow
                key={line.id}
                leading={<Swatch paint={paintOf(line.id)} />}
                label={line.name}
                detail={t('compare.toBase', { amount: fmt.money(toBase.diff, 'always'), percent: fmt.percent(toBase.share, 'always') })}
                value={<span className={`row-strong${balance < 0 ? ' neg' : ''}`}>{fmt.money(balance)}</span>}
              />
            )
          })}
        </Section>
      )}

      <Section title={t('compare.summary', { months: tn('scenarios.months', horizon) })}>
        <ListRow
          leading={<Swatch paint={basePaint} />}
          label={t('scenario.col.base')}
          detail={detail(facts(view.base))}
          value={<span className="row-strong">{fmt.money(view.base.endBalance)}</span>}
        />
        {view.scenarios.map((line) => (
          <ListRow
            key={line.id}
            leading={<Swatch paint={paintOf(line.id)} />}
            label={line.name}
            detail={detail([
              {
                key: 'toBase',
                text: t('compare.toBase', { amount: fmt.money(line.toBase.diff, 'always'), percent: fmt.percent(line.toBase.share, 'always') }),
              },
              ...facts(line),
            ])}
            value={<span className={`row-strong${line.endBalance < 0 ? ' neg' : ''}`}>{fmt.money(line.endBalance)}</span>}
            chevron
            onClick={() => navigate(`plan/scenario/${line.id}`)}
          />
        ))}
      </Section>
    </Page>
  )
}
