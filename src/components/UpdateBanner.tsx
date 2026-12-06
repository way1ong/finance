import { useI18n } from '../app/i18n'
import { usePwa } from '../app/pwa'

export function UpdateBanner() {
  const { t } = useI18n()
  const { needRefresh, applyUpdate } = usePwa()
  if (!needRefresh) return null
  return (
    <div className="banner" role="status">
      <span>{t('update.available')}</span>
      <button type="button" className="button button-small" onClick={applyUpdate}>
        {t('update.reload')}
      </button>
    </div>
  )
}
