import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../app/i18n'
import type { PinAttempts } from '../lib/pin'
import { eraseDevice, type StoredPin } from '../services/lock'
import { ConfirmDialog } from './Dialog'
import { PinCheck } from './PinEntry'

interface LockScreenProps {
  pin: StoredPin
  attempts: PinAttempts
  onUnlock: () => void
  /** Файли з цього телефона зашифровано паролем: про це нагадують перед стиранням даних. */
  filePassword?: boolean
  /**
   * Застосунок сховано, але PIN ще не питають: видно лише назву. Так знімок екрана, який телефон
   * показує в списку відкритих застосунків, не містить грошей.
   */
  covered?: boolean
}

/** Екран входу з PIN. Закриває собою все, що під ним. */
export function LockScreen({ pin, attempts, onUnlock, filePassword = false, covered = false }: LockScreenProps) {
  const { t } = useI18n()
  const [forgot, setForgot] = useState<'info' | 'confirm' | null>(null)
  const [erasing, setErasing] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  // Застосунок під заставкою клавіатури не чує: цифри PIN не потрапляють у форму під нею.
  // Тому й Escape для власних вікон заставка обробляє сама.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation()
      if (e.key === 'Escape') setForgot(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  useEffect(() => {
    if (!covered) box.current?.focus({ preventScroll: true })
  }, [covered])

  const erase = async () => {
    setForgot(null)
    setErasing(true)
    try {
      await eraseDevice()
    } finally {
      // Застосунок починається з першого запуску.
      window.location.reload()
    }
  }

  return (
    <div ref={box} className="lock" role="dialog" aria-modal="true" aria-label={t(covered ? 'app.name' : 'pin.lockTitle')} tabIndex={-1}>
      <img className="lock-icon" src="/icons/icon-192.png" width={72} height={72} alt="" />
      {covered ? (
        <h1>{t('app.name')}</h1>
      ) : (
        <>
          <h1>{t('pin.lockTitle')}</h1>
          <PinCheck pin={pin} attempts={attempts} exclusive onPass={onUnlock} />
          <button type="button" className="lock-forgot" disabled={erasing} onClick={() => setForgot('info')}>
            {t('pin.forgot')}
          </button>
        </>
      )}

      {forgot === 'info' && (
        <ConfirmDialog
          title={t('pin.forgotTitle')}
          confirmLabel={t('pin.erase')}
          danger
          onCancel={() => setForgot(null)}
          onConfirm={() => setForgot('confirm')}
        >
          {t('pin.forgotText')}
        </ConfirmDialog>
      )}
      {forgot === 'confirm' && (
        <ConfirmDialog
          title={t('pin.eraseTitle')}
          confirmLabel={t('pin.eraseConfirm')}
          danger
          onCancel={() => setForgot(null)}
          onConfirm={() => void erase()}
        >
          <p>{t('pin.eraseText')}</p>
          {filePassword && <p>{t('pin.eraseTextPassword')}</p>}
        </ConfirmDialog>
      )}
    </div>
  )
}
