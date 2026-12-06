import { useI18n } from '../app/i18n'
import { useViewMonth } from '../app/viewMonth'
import { useData } from '../app/data'
import { dateRange, monthTitle } from '../lib/format'
import { addMonths, startDayFor } from '../lib/month'
import { Icon } from './Icon'

/** Перемикач бюджетного місяця в заголовку. Дотик до назви повертає до поточного. */
export function MonthNav() {
  const { t, locale } = useI18n()
  const { monthStarts } = useData()
  const { month, range, isCurrent, setMonth } = useViewMonth()
  // Межі показуються, коли місяць не збігається з календарним.
  const showRange = startDayFor(month, monthStarts) !== 1 || !range.from.endsWith('-01')

  return (
    <div className="month-nav">
      <button type="button" className="icon-button" onClick={() => setMonth(addMonths(month, -1))} aria-label={t('overview.prevMonth')}>
        <Icon name="back" />
      </button>
      <button
        type="button"
        className="month-title"
        onClick={() => setMonth(null)}
        disabled={isCurrent}
        aria-label={isCurrent ? undefined : t('overview.currentMonth')}
      >
        <h1>{monthTitle(month, locale)}</h1>
        {showRange && <small>{dateRange(range.from, range.to, locale)}</small>}
      </button>
      <button type="button" className="icon-button" onClick={() => setMonth(addMonths(month, 1))} aria-label={t('overview.nextMonth')}>
        <Icon name="chevron" />
      </button>
    </div>
  )
}
