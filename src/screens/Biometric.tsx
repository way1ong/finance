import { useState } from 'react'
import { useBiometricSupport } from '../app/biometric'
import { useI18n } from '../app/i18n'
import { useLocal } from '../app/queries'
import { BiometricConfirm } from '../components/BiometricConfirm'
import { ConfirmDialog } from '../components/Dialog'
import { Notice } from '../components/Fields'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { isBiometricKey, type BiometricKey } from '../lib/biometric'
import { RELOCK_SECONDS } from '../lib/pin'
import { removeBiometricKey, saveBiometricKey } from '../services/lock'

type Done = 'enabled' | 'disabled'

/** «Ще → Відбиток або обличчя»: увімкнути чи вимкнути вхід, який перевіряє сам телефон. */
export function BiometricScreen() {
  const { t } = useI18n()
  const stored = useLocal<unknown>('biometricKey')
  const deviceId = useLocal<unknown>('deviceId')
  const support = useBiometricSupport()
  const [enabling, setEnabling] = useState(false)
  const [asking, setAsking] = useState(false)
  const [done, setDone] = useState<Done | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  if (stored === undefined || deviceId === undefined) {
    return (
      <Page title={t('more.biometric')} back="more">
        {null}
      </Page>
    )
  }
  const key = isBiometricKey(stored) ? stored : null

  const run = async (action: () => Promise<void>, result: Done) => {
    setBusy(true)
    setFailed(false)
    try {
      await action()
      setDone(result)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
      setEnabling(false)
      setAsking(false)
    }
  }

  if (enabling) {
    // Вхід вмикається лише ключем, який телефон щойно створив і сам же прийняв на пробному вході.
    const enable = (created: BiometricKey | null) => {
      if (created) void run(() => saveBiometricKey(created), 'enabled')
    }
    return (
      <Page title={t('more.biometric')} back="more">
        <BiometricConfirm current={null} deviceId={typeof deviceId === 'string' ? deviceId : null} onPass={enable} onCancel={() => setEnabling(false)} />
      </Page>
    )
  }

  return (
    <Page title={t('more.biometric')} back="more">
      {done && <Notice kind="success">{t(`biometric.done.${done}`)}</Notice>}
      {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}
      <Section hint={t('biometric.about', { seconds: RELOCK_SECONDS })}>
        {key ? (
          <>
            <ListRow icon="fingerprint" label={t('biometric.on')} />
            <ListRow icon="trash" label={t('biometric.disable')} chevron disabled={busy} onClick={() => setAsking(true)} />
          </>
        ) : (
          <ListRow
            icon="fingerprint"
            label={t('biometric.enable')}
            chevron
            disabled={busy || support !== 'available'}
            onClick={() => {
              setDone(null)
              setFailed(false)
              setEnabling(true)
            }}
          />
        )}
      </Section>
      {support === 'unavailable' && <Notice kind={key ? 'error' : 'info'}>{t(key ? 'biometric.brokenNote' : 'biometric.unavailableNote')}</Notice>}
      <Notice>{t('biometric.note')}</Notice>
      <Notice>{t('biometric.limits')}</Notice>

      {asking && (
        <ConfirmDialog
          title={t('biometric.disableTitle')}
          confirmLabel={t('biometric.disableConfirm')}
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setDone(null)
            void run(removeBiometricKey, 'disabled')
          }}
        >
          {t('biometric.disableText')}
        </ConfirmDialog>
      )}
    </Page>
  )
}
