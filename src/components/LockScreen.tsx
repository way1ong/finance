import { useEffect, useRef, useState } from 'react'
import { useBiometricSupport } from '../app/biometric'
import { useI18n } from '../app/i18n'
import { lockWays, type BiometricKey } from '../lib/biometric'
import type { PinAttempts } from '../lib/pin'
import { confirmWithBiometric } from '../services/biometric'
import { eraseDevice, resetPin, saveBiometricKey, type StoredPin } from '../services/lock'
import { BiometricConfirm } from './BiometricConfirm'
import { ConfirmDialog } from './Dialog'
import { Notice } from './Fields'
import { Icon } from './Icon'
import { PinCheck } from './PinEntry'

interface LockScreenProps {
  /** `null` — PIN не встановлено: вхід лише за відбитком. */
  pin: StoredPin | null
  /** `null` — вхід за відбитком вимкнено: вхід лише за PIN. */
  biometric: BiometricKey | null
  attempts: PinAttempts
  /** Номер цього телефона: під ним телефон зберігає ключ входу за відбитком. */
  deviceId: string | null
  onUnlock: () => void
  /** Файли з цього телефона зашифровано паролем: про це нагадують перед стиранням даних. */
  filePassword?: boolean
  /**
   * Застосунок сховано, але вхід ще не питають: видно лише назву. Так знімок екрана, який телефон
   * показує в списку відкритих застосунків, не містить грошей.
   */
  covered?: boolean
}

/** Скільки екран входу чекає на відповідь телефона, чи вміє той перевіряти власника. */
const SUPPORT_WAIT_MS = 3_000

type Panel =
  /** PIN і кнопка відбитка. */
  | 'enter'
  /** «Не вдається увійти?»: що можна зробити. */
  | 'help'
  /** Телефон підтверджує власника й створює новий ключ. */
  | 'confirm'
  /** Власника підтверджено; лишилось зняти PIN, якого він не пам'ятає. */
  | 'recovered'

/**
 * Екран входу: PIN, відбиток або обидва. Закриває собою все, що під ним.
 *
 * Замок не має коштувати власникові даних. Тому той, кого телефон підтверджує відбитком, обличчям чи
 * кодом екрана, заходить і без PIN, і з новим ключем замість загубленого. Стерти дані — останній вихід.
 */
export function LockScreen({ pin, biometric, attempts, deviceId, onUnlock, filePassword = false, covered = false }: LockScreenProps) {
  const { t } = useI18n()
  const support = useBiometricSupport()
  const [panel, setPanel] = useState<Panel>('enter')
  const [created, setCreated] = useState<BiometricKey | null>(null)
  const [forgot, setForgot] = useState<'info' | 'confirm' | null>(null)
  const [erasing, setErasing] = useState(false)
  const [refused, setRefused] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [waited, setWaited] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const request = useRef<AbortController | null>(null)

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

  // Телефон зазвичай відповідає, чи вміє він перевіряти власника, за мить. Якщо відповіді немає,
  // «Забули PIN?» не лишається вимкненим назавжди: вихід зі стиранням даних має бути завжди.
  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), SUPPORT_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [])

  /**
   * Просить телефон підтвердити власника. `quiet` — спроба без дотику, щойно екран входу з'явився:
   * якщо телефон її не прийняв, екран мовчить і чекає на кнопку.
   */
  const askPhone = (quiet: boolean) => {
    if (!biometric) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const pending = confirmWithBiometric(biometric, controller.signal)
    if (!quiet) setRefused(false)
    void pending.then((result) => {
      if (controller.signal.aborted) return
      if (result.ok) onUnlock()
      else if (!quiet) setRefused(true)
    })
  }

  // Щойно вхід питають, телефон одразу пропонує відбиток: так роблять і застосунки банків.
  // Лише раз на появу екрана входу: наступні спроби — кнопкою. Екран входу зник — запит до телефона
  // більше не потрібен, і пізня відповідь нічого не відкриє.
  useEffect(() => {
    if (covered) return
    askPhone(true)
    return () => request.current?.abort()
    // Залежність одна: саме поява екрана входу, а не кожна зміна того, що він показує.
  }, [covered])

  const open = (next: Panel) => {
    request.current?.abort()
    setRefused(false)
    setFailed(false)
    setPanel(next)
  }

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

  /** Зберігає те, що змінило підтвердження телефоном, і відкриває застосунок. Дані при цьому не чіпаються. */
  const finish = async (key: BiometricKey | null) => {
    setSaving(true)
    setFailed(false)
    if (pin) {
      try {
        await resetPin()
      } catch {
        setFailed(true)
        setSaving(false)
        return
      }
    }
    // Новий ключ заступає загублений; якщо входу за відбитком не було, він і не вмикається.
    // Власника вже підтверджено: якщо ключ не зберігся, застосунок однаково відкривається,
    // а новий ключ створять наступного разу.
    if (biometric && key) await saveBiometricKey(key).catch(() => {})
    onUnlock()
  }

  const passed = (key: BiometricKey | null) => {
    // PIN знімається лише після ще одного, вже свідомого, дотику.
    if (pin) {
      setCreated(key)
      open('recovered')
    } else {
      void finish(key)
    }
  }

  const ways = lockWays({ pin: pin !== null, biometric: biometric !== null }, support, waited)
  const canConfirm = ways.help === 'phone'
  const title = pin ? 'pin.lockTitle' : ways.open ? 'app.name' : 'biometric.lockTitle'
  const helpLabel = pin && !biometric ? 'pin.forgot' : 'lock.help'
  const helpText = pin && biometric ? 'lock.helpBoth' : pin ? 'lock.helpPin' : 'lock.helpBiometric'

  return (
    <div ref={box} className="lock" role="dialog" aria-modal="true" aria-label={t(covered ? 'app.name' : title)} tabIndex={-1}>
      <img className="lock-icon" src="/icons/icon-192.png" width={72} height={72} alt="" />
      {covered ? (
        <h1>{t('app.name')}</h1>
      ) : ways.open ? (
        <>
          <h1>{t('app.name')}</h1>
          <p className="lock-text">{t('lock.noCheckText')}</p>
          <button type="button" className="button button-large lock-action" onClick={onUnlock}>
            {t('lock.enter')}
          </button>
        </>
      ) : panel === 'enter' ? (
        <>
          <h1>{t(title)}</h1>
          {ways.phoneButton && (
            <button type="button" className={`lock-biometric${pin ? '' : ' primary'}`} onClick={() => askPhone(false)}>
              <Icon name="fingerprint" size={pin ? 22 : 28} />
              {t('biometric.unlock')}
            </button>
          )}
          {pin && <PinCheck pin={pin} attempts={attempts} exclusive onPass={onUnlock} />}
          {ways.phoneButton && (
            <p className={`pin-message lock-refused${refused ? ' error' : ''}`} role="alert">
              {refused ? t('biometric.refused') : ''}
            </p>
          )}
          <button
            type="button"
            className="lock-forgot"
            disabled={erasing || ways.help === 'wait'}
            onClick={() => (canConfirm ? open('help') : setForgot('info'))}
          >
            {t(helpLabel)}
          </button>
        </>
      ) : panel === 'help' ? (
        <>
          <h1>{t(helpLabel)}</h1>
          <p className="lock-text">{t(helpText)}</p>
          <button type="button" className="button button-large lock-action" onClick={() => open('confirm')}>
            {t('lock.confirmByPhone')}
          </button>
          <button type="button" className="button button-plain button-large lock-action" onClick={() => open('enter')}>
            {t('common.back')}
          </button>
          <button type="button" className="lock-forgot" disabled={erasing} onClick={() => setForgot('info')}>
            {t('lock.eraseLink')}
          </button>
        </>
      ) : panel === 'confirm' ? (
        <BiometricConfirm current={null} deviceId={deviceId} onPass={passed} onCancel={() => open('help')} />
      ) : (
        <>
          <h1>{t('lock.recoveredTitle')}</h1>
          <p className="lock-text">{t('lock.recoveredText')}</p>
          {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}
          <button type="button" className="button button-large lock-action" disabled={saving} onClick={() => void finish(created)}>
            {t('lock.recoveredAction')}
          </button>
          <button type="button" className="button button-plain button-large lock-action" disabled={saving} onClick={() => open('enter')}>
            {t('common.cancel')}
          </button>
        </>
      )}

      {forgot === 'info' && (
        <ConfirmDialog
          title={t(canConfirm || !pin ? 'lock.eraseLink' : helpLabel)}
          confirmLabel={t('pin.erase')}
          danger
          onCancel={() => setForgot(null)}
          onConfirm={() => setForgot('confirm')}
        >
          {t(canConfirm || !pin ? 'lock.eraseInfo' : 'pin.forgotText')}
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
