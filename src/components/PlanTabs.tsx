import { useI18n } from '../app/i18n'
import { navigate } from '../app/router'

const SECTIONS = [
  { key: 'calendar', path: 'plan' },
  { key: 'items', path: 'plan/items' },
  { key: 'limits', path: 'plan/limits' },
  { key: 'forecast', path: 'plan/forecast' },
] as const

export type PlanSection = (typeof SECTIONS)[number]['key']

/** Розділи вкладки «План». Перемикання не додає кроків у «Назад»: це той самий екран з іншим умістом. */
export function PlanTabs({ active }: { active: PlanSection }) {
  const { t } = useI18n()
  return (
    <div className="chips chips-scroll plan-tabs" role="tablist" aria-label={t('plan.sections')}>
      {SECTIONS.map((section) => (
        <button
          key={section.key}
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
