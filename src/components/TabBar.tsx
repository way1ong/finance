import { useI18n } from '../app/i18n'
import { usePlan } from '../app/plan'
import { navigate, TABS, type Tab } from '../app/router'
import { Icon } from './Icon'

/** Позначка показує не більше двох цифр: далі число вже не вміщається й нічого не додає. */
const BADGE_MAX = 99

export function TabBar({ active }: { active: Tab }) {
  const { t } = useI18n()
  // Скільки планових платежів потребують уваги: прострочені, сьогоднішні й близькі.
  const attention = usePlan()?.attention.length ?? 0
  return (
    <nav className="tabbar" aria-label={t('app.name')}>
      {TABS.map((tab) => (
        <button
          key={tab}
          type="button"
          className={tab === active ? 'active' : ''}
          aria-current={tab === active ? 'page' : undefined}
          onClick={() => navigate(tab, { replace: true })}
        >
          <Icon name={tab} />
          <span>{t(`tab.${tab}`)}</span>
          {tab === 'plan' && attention > 0 && (
            <span className="tab-badge" role="status" aria-label={t('plan.badge', { n: attention })}>
              {attention > BADGE_MAX ? `${BADGE_MAX}+` : attention}
            </span>
          )}
        </button>
      ))}
    </nav>
  )
}
