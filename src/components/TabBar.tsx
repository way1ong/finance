import { useI18n } from '../app/i18n'
import { navigate, TABS, type Tab } from '../app/router'
import { Icon } from './Icon'

export function TabBar({ active }: { active: Tab }) {
  const { t } = useI18n()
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
        </button>
      ))}
    </nav>
  )
}
