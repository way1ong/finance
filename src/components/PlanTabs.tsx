import { useEffect, useRef } from 'react'
import { useI18n } from '../app/i18n'
import { navigate } from '../app/router'

const SECTIONS = [
  { key: 'calendar', path: 'plan' },
  { key: 'items', path: 'plan/items' },
  { key: 'goals', path: 'plan/goals' },
  { key: 'limits', path: 'plan/limits' },
  { key: 'forecast', path: 'plan/forecast' },
  { key: 'scenarios', path: 'plan/scenarios' },
] as const

export type PlanSection = (typeof SECTIONS)[number]['key']

/** Розділи вкладки «План». Перемикання не додає кроків у «Назад»: це той самий екран з іншим умістом. */
export function PlanTabs({ active }: { active: PlanSection }) {
  const { t } = useI18n()
  const activeRef = useRef<HTMLButtonElement>(null)

  // Шість розділів на вузькому екрані не вміщаються в ряд: вибраний має бути видно без прокрутки.
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [active])

  return (
    <div className="chips chips-scroll plan-tabs" role="tablist" aria-label={t('plan.sections')}>
      {SECTIONS.map((section) => (
        <button
          key={section.key}
          ref={section.key === active ? activeRef : undefined}
          type="button"
          role="tab"
          aria-selected={section.key === active}
          className={`chip${section.key === active ? ' selected' : ''}`}
          onClick={() => navigate(section.path, { replace: true })}
        >
          <span className="chip-text">{t(`plan.tab.${section.key}`)}</span>
        </button>
      ))}
    </div>
  )
}
