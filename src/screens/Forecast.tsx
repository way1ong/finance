import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { useForecast } from '../app/plan'
import { useFormat } from '../app/queries'
import { ForecastCallout } from '../components/ForecastCallout'
import { Notice } from '../components/Fields'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { PlanTabs } from '../components/PlanTabs'
import { UNRECORDED_CATEGORY_ID, UNRECORDED_EMOJI } from '../lib/balance'
import { monthTitle, monthWord } from '../lib/format'
import { parseMonthKey } from '../lib/month'

/** Прогноз залишку на 12 місяців: де він стає меншим за резервний фонд і з чого складається кожен місяць. */
export function ForecastScreen() {
  const { t, locale, categoryName } = useI18n()
  const { categoryById } = useData()
  const result = useForecast()
  const fmt = useFormat()

  if (!result) return <Page title={t('tab.plan')}>{null}</Page>

  const basis =
    result.basis === 'average'
      ? t('forecast.basis.average', { months: result.basisMonths.map((month) => monthWord(parseMonthKey(month).month, locale)).join(', ') })
      : t(result.basis === 'limits' ? 'forecast.basis.limits' : 'forecast.basis.none')

  return (
    <Page title={t('tab.plan')}>
      <PlanTabs active="forecast" />

      <ForecastCallout result={result} showOk />

      <Section title={t('forecast.months')} hint={t('forecast.hint')}>
        {result.months.map((row) => (
          <div key={row.month} className={`row forecast-row${row.endBalance < 0 ? ' negative' : row.shortfall > 0 ? ' short' : ''}`}>
            <div className="forecast-head">
              <span className="row-main">
                <span className="row-label">{monthTitle(row.month, locale)}</span>
                {row.isCurrent && <span className="row-detail">{t('forecast.thisMonth')}</span>}
              </span>
              <strong className={row.endBalance < 0 ? 'neg' : ''}>{fmt.money(row.endBalance)}</strong>
            </div>
            {/* З чого складається місяць: три числа в ряд, щоб їх було легко порівнювати між місяцями. */}
            <div className="forecast-parts">
              <span>
                <b className={row.income > 0 ? 'pos' : ''}>{fmt.money(row.income, row.income > 0 ? 'always' : 'auto')}</b>
                <small>{t('forecast.income')}</small>
              </span>
              <span>
                <b>{fmt.money(-row.planned)}</b>
                <small>{t('forecast.planned')}</small>
              </span>
              <span>
                <b>{fmt.money(-row.variable)}</b>
                <small>{t('forecast.variable')}</small>
              </span>
            </div>
            {row.goalPurchases > 0 && (
              <span className="row-detail">{t('forecast.goalPurchase', { amount: fmt.money(row.goalPurchases) })}</span>
            )}
            {/* Вільний залишок відрізняється від залишку, лише коли є фонд або відкладене. */}
            {(row.reserve > 0 || row.setAside > 0 || row.goalsSaved > 0) && (
              <span className={`row-detail${row.free < 0 ? ' neg' : ''}`}>{t('forecast.free', { amount: fmt.money(row.free) })}</span>
            )}
            {row.shortfall > 0 && <span className="row-detail neg">{t('forecast.short', { amount: fmt.money(row.shortfall) })}</span>}
          </div>
        ))}
      </Section>

      {result.variableBase.length === 0 ? (
        <Notice>{basis}</Notice>
      ) : (
        <Section title={t('forecast.usual')} hint={basis}>
          {result.variableBase.map((line) => {
            const hidden = line.categoryId === UNRECORDED_CATEGORY_ID
            const category = categoryById.get(line.categoryId)
            return (
              <ListRow
                key={line.categoryId}
                leading={<span className="tx-emoji">{hidden ? UNRECORDED_EMOJI : category?.emoji || '•'}</span>}
                label={hidden ? t('unrecorded.type') : categoryName(category)}
                value={fmt.money(line.amount)}
              />
            )
          })}
          {result.variableBase.length > 1 && (
            <ListRow label={t('common.total')} value={<strong className="row-strong">{fmt.money(result.variableTotal)}</strong>} />
          )}
        </Section>
      )}
    </Page>
  )
}
