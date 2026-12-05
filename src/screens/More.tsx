import { useEffect, useState } from 'react'
import { useI18n } from '../app/i18n'
import { isStandalone } from '../app/install'
import { usePwa } from '../app/pwa'
import { navigate } from '../app/router'
import { useSettings } from '../app/settings'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { storageState, type StorageState } from '../services/startup'

const STORAGE_TEXT = {
  persisted: 'more.storagePersisted',
  'best-effort': 'more.storageBestEffort',
  unknown: 'more.storageUnknown',
} as const

const WALLPAPER_MODE = {
  none: 'wallpaper.modeNone',
  single: 'wallpaper.modeSingle',
  monthly: 'wallpaper.modeMonthly',
} as const

export function More() {
  const { t, locale, lang } = useI18n()
  const { wallpaper } = useSettings()
  const { check, checkForUpdate, offlineReady, needRefresh, applyUpdate } = usePwa()
  const [storage, setStorage] = useState<StorageState>('unknown')

  useEffect(() => {
    void storageState().then(setStorage)
  }, [])

  const built = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(__BUILD_TIME__),
  )

  const updateDetail =
    check === 'checking'
      ? t('update.checking')
      : check === 'latest'
        ? t('update.latest')
        : check === 'offline'
          ? t('update.offline')
          : offlineReady
            ? t('update.offlineReady')
            : undefined

  return (
    <Page title={t('tab.more')}>
      <Section title={t('more.settings')}>
        <ListRow icon="language" label={t('more.language')} value={t(`lang.${lang}`)} chevron onClick={() => navigate('more/language')} />
        <ListRow
          icon="wallpaper"
          label={t('more.wallpaper')}
          value={t(WALLPAPER_MODE[wallpaper.mode])}
          chevron
          onClick={() => navigate('more/wallpaper')}
        />
      </Section>

      <Section title={t('more.data')}>
        <ListRow icon="exchange" label={t('more.exchange')} value={t('common.stage', { n: 1 })} disabled />
        <ListRow icon="types" label={t('more.types')} value={t('common.stage', { n: 1 })} disabled />
        <ListRow icon="members" label={t('more.members')} value={t('common.stage', { n: 1 })} disabled />
        <ListRow icon="currency" label={t('more.currencies')} value={t('common.stage', { n: 1 })} disabled />
        <ListRow icon="lock" label={t('more.pin')} value={t('common.stage', { n: 6 })} disabled />
      </Section>

      <Section title={t('more.app')}>
        <ListRow icon="info" label={t('more.version')} value={__APP_VERSION__} detail={t('more.built', { date: built })} />
        <ListRow icon="download" label={t('more.storage')} detail={t(STORAGE_TEXT[storage])} />
        <ListRow icon="share" label={isStandalone() ? t('more.installed') : t('more.inBrowser')} />
        {needRefresh ? (
          <ListRow icon="refresh" label={t('update.available')} value={t('update.reload')} onClick={applyUpdate} />
        ) : (
          <ListRow
            icon="refresh"
            label={t('update.check')}
            detail={updateDetail}
            onClick={() => void checkForUpdate()}
            disabled={check === 'checking'}
          />
        )}
      </Section>
    </Page>
  )
}
