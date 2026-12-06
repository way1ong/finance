import { useEffect, useState } from 'react'
import { useBiometricSupport } from '../app/biometric'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { isStandalone } from '../app/install'
import { usePwa } from '../app/pwa'
import { useLocal } from '../app/queries'
import { navigate } from '../app/router'
import { useSettings } from '../app/settings'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { isBiometricKey } from '../lib/biometric'
import { dateTime } from '../lib/format'
import { isStoredPin } from '../services/lock'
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
  const { household, members, me } = useData()
  const lastExportAt = useLocal<string>('lastExportAt')
  const pin = useLocal<unknown>('pin')
  const biometricKey = useLocal<unknown>('biometricKey')
  const biometricSupport = useBiometricSupport()
  const { check, checkForUpdate, offlineReady, needRefresh, applyUpdate } = usePwa()
  const [storage, setStorage] = useState<StorageState>('unknown')

  useEffect(() => {
    void storageState().then(setStorage)
  }, [])

  const built = dateTime(__BUILD_TIME__, locale)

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
        <ListRow
          icon="lock"
          label={t('more.pin')}
          value={pin === undefined ? undefined : t(isStoredPin(pin) ? 'more.pinOn' : 'more.pinOff')}
          chevron
          onClick={() => navigate('more/pin')}
        />
        <ListRow
          icon="fingerprint"
          label={t('more.biometric')}
          value={
            biometricKey === undefined || biometricSupport === 'checking'
              ? undefined
              : t(biometricSupport === 'unavailable' ? 'more.biometricUnavailable' : isBiometricKey(biometricKey) ? 'more.pinOn' : 'more.pinOff')
          }
          chevron
          onClick={() => navigate('more/biometric')}
        />
      </Section>

      <Section title={t('more.data')}>
        <ListRow
          icon="exchange"
          label={t('more.exchange')}
          detail={lastExportAt ? t('exchange.lastExport', { time: dateTime(lastExportAt, locale) }) : t('exchange.neverExported')}
          chevron
          onClick={() => navigate('more/exchange')}
        />
        <ListRow icon="statement" label={t('more.statement')} detail={t('more.statementHint')} chevron onClick={() => navigate('more/statement')} />
        <ListRow icon="types" label={t('more.types')} chevron onClick={() => navigate('more/types')} />
        <ListRow
          icon="members"
          label={t('more.members')}
          value={String(members.filter((m) => !m.archived).length)}
          chevron
          onClick={() => navigate('more/members')}
        />
        <ListRow
          icon="currency"
          label={t('more.currencies')}
          value={household.currencies.join(' · ')}
          chevron
          onClick={() => navigate('more/currencies')}
        />
        <ListRow
          icon="household"
          label={t('more.household')}
          detail={`${me.emoji} ${me.name}`}
          chevron
          onClick={() => navigate('more/household')}
        />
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
