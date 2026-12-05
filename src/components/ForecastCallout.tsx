import { useI18n } from '../app/i18n'
import { useFormat } from '../app/queries'
import { navigate } from '../app/router'
import type { Forecast, ForecastMonth } from '../lib/forecast'
import { monthTitle } from '../lib/format'
import { Icon } from './Icon'

interface ForecastCalloutProps {
  result: Forecast
  /** Картка веде на екран прогнозу. */
  link?: boolean
  /** Показати й добру новину: залишок не опускається нижче фонду. */
  showOk?: boolean
}

/**
 * Що каже прогноз: у якому місяці залишок стане меншим за резервний фонд і на скільки,
 * і в якому — від'ємним. Самі місяці знаходить `lib/forecast.ts`.
 */
export function ForecastCallout({ result, link, showOk }: ForecastCalloutProps) {
  const { t, locale } = useI18n()
  const fmt = useFormat()
  const short = result.firstShortfall
  const negative = result.firstNegative

  const card = (kind: 'short' | 'negative', row: ForecastMonth) => {
    const title = t(kind === 'short' ? 'forecast.shortTitle' : 'forecast.negativeTitle')
    const month = monthTitle(row.month, locale)
    const body =
      kind === 'short'
        ? t('forecast.shortText', { month, amount: fmt.money(row.shortfall) })
        : t('forecast.negativeText', { month, amount: fmt.money(row.endBalance) })
    const content = (
      <>
        <span className="callout-icon">
          <Icon name="warning" />
        </span>
        <span className="callout-main">
          <strong>{title}</strong>
          <span className="callout-text">{body}</span>
        </span>
        {link && (
          <span className="row-chevron">
            <Icon name="chevron" size={18} />
          </span>
        )}
      </>
    )
    const className = `card callout${kind === 'negative' ? ' callout-danger' : ''}`
    return link ? (
      <button key={kind} type="button" className={`${className} callout-button`} onClick={() => navigate('plan/forecast')}>
        {content}
      </button>
    ) : (
      <div key={kind} className={className} role="status">
        {content}
      </div>
    )
  }

  if (!short && !negative) {
    if (!showOk) return null
    const hasReserve = result.months.some((row) => row.reserve > 0)
    return (
      <div className="card callout" role="status">
        <span className="callout-icon ok">
          <Icon name="check" />
        </span>
        <span className="callout-main">
          <span>{t(hasReserve ? 'forecast.ok' : 'forecast.okNoReserve')}</span>
        </span>
      </div>
    )
  }

  return (
    <>
      {/* Фонд зачеплено раніше, ніж гроші закінчаться: тоді видно обидва місяці. */}
      {short && (!negative || short.month < negative.month) && card('short', short)}
      {negative && card('negative', negative)}
    </>
  )
}
