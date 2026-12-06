import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../app/i18n'
import type { MessageKey } from '../i18n/dictionaries'
import type { BiometricKey } from '../lib/biometric'
import { confirmWithBiometric, createBiometricKey } from '../services/biometric'
import { Notice } from './Fields'
import { Icon } from './Icon'

type Step =
  /** Телефон уже має ключ: досить одного підтвердження. */
  | { name: 'check' }
  /** Крок 1: телефон створює ключ. */
  | { name: 'create' }
  /** Крок 2: пробний вхід щойно створеним ключем. */
  | { name: 'trial'; key: BiometricKey }

interface BiometricConfirmProps {
  /** Ключ, який телефон уже має. `null` — одразу створюється новий. */
  current: BiometricKey | null
  /** Номер цього телефона: під ним телефон зберігає ключ. */
  deviceId: string | null
  /** Власника підтверджено. `created` — новий ключ, якщо його довелося створити; зберігає його той, хто питав. */
  onPass: (created: BiometricKey | null) => void
  onCancel: () => void
}

const TEXT: Record<Step['name'], { title: MessageKey; text: MessageKey; action: MessageKey }> = {
  check: { title: 'biometric.checkTitle', text: 'biometric.checkText', action: 'biometric.checkAction' },
  create: { title: 'biometric.createTitle', text: 'biometric.createText', action: 'biometric.createAction' },
  trial: { title: 'biometric.trialTitle', text: 'biometric.trialText', action: 'biometric.trialAction' },
}

/**
 * Підтвердження власника самим телефоном: відбитком, обличчям або кодом екрана. З відомим ключем це
 * один дотик. Новий ключ спершу створюється, а тоді перевіряється пробним входом: замок, якого
 * телефон не вміє відкрити, так не ввімкнеться.
 *
 * Кожне звернення до телефона починається просто з натискання кнопки — інакше Safari його не покаже.
 */
export function BiometricConfirm({ current, deviceId, onPass, onCancel }: BiometricConfirmProps) {
  const { t } = useI18n()
  const [step, setStep] = useState<Step>(current ? { name: 'check' } : { name: 'create' })
  const [error, setError] = useState<MessageKey | null>(null)
  const [working, setWorking] = useState(false)
  const request = useRef<AbortController | null>(null)

  // Екран закрили — запит до телефона більше не потрібен.
  useEffect(() => () => request.current?.abort(), [])

  /** Починає звернення до телефона; відповідь на покинуте звернення не враховується. */
  const ask = <R,>(call: (signal: AbortSignal) => Promise<R>, done: (result: R) => void) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const pending = call(controller.signal)
    setWorking(true)
    setError(null)
    void pending.then((result) => {
      if (controller.signal.aborted) return
      setWorking(false)
      done(result)
    })
  }

  const act = () => {
    if (working) return
    if (step.name === 'create') {
      ask(
        (signal) => createBiometricKey({ deviceId, name: t('app.name'), signal }),
        (result) => {
          if (result.ok) setStep({ name: 'trial', key: result.key })
          else setError(result.reason === 'unsupported' ? 'biometric.unsupported' : 'biometric.createFailed')
        },
      )
      return
    }
    const key = step.name === 'trial' ? step.key : current
    if (!key) return
    ask(
      (signal) => confirmWithBiometric(key, signal),
      (result) => {
        if (result.ok) onPass(step.name === 'trial' ? step.key : null)
        else setError(result.reason === 'unsupported' ? 'biometric.unsupported' : 'biometric.failed')
      },
    )
  }

  const text = TEXT[step.name]
  return (
    <div className="card biometric-card">
      <span className="biometric-mark">
        <Icon name="fingerprint" size={32} />
      </span>
      <h2>{t(text.title)}</h2>
      <p className="biometric-text">{t(text.text)}</p>
      {error && <Notice kind="error">{t(error)}</Notice>}
      <button type="button" className="button button-large" disabled={working} onClick={act}>
        {t(text.action)}
      </button>
      {step.name === 'check' && error && (
        <button type="button" className="button button-plain" disabled={working} onClick={() => (setError(null), setStep({ name: 'create' }))}>
          {t('biometric.newKey')}
        </button>
      )}
      <button type="button" className="button button-plain" onClick={onCancel}>
        {t('common.cancel')}
      </button>
    </div>
  )
}
