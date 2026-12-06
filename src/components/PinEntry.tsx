import { useCallback, useEffect, useRef, useState } from 'react'
import { useI18n } from '../app/i18n'
import { FREE_ATTEMPTS, NO_ATTEMPTS, PIN_MAX, afterFailure, rebaseAttempts, verifyPin, waitSeconds, type PinAttempts } from '../lib/pin'
import { saveAttempts, type StoredPin } from '../services/lock'

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const

const nowIso = () => new Date().toISOString()

interface PinPadProps {
  /** Скільки цифр уже введено. */
  filled: number
  /** Скільки кружечків показати: довжина PIN, якщо вона відома, інакше найбільша. */
  slots: number
  disabled?: boolean
  /**
   * Клавіатура на екрані входу: клавіші ловляться раніше, ніж їх почує застосунок під заставкою.
   * Саму заставку від застосунку відгороджує `LockScreen`.
   */
  exclusive?: boolean
  onDigit: (digit: string) => void
  onBack: () => void
}

/** Кружечки введених цифр і власна цифрова клавіатура: PIN не проходить через клавіатуру телефона. */
export function PinPad({ filled, slots, disabled, exclusive = false, onDigit, onBack }: PinPadProps) {
  const { t } = useI18n()

  // Цифри з приєднаної клавіатури: на комп'ютері й на телефоні з клавіатурою.
  useEffect(() => {
    if (disabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (/^[0-9]$/.test(e.key)) onDigit(e.key)
      else if (e.key === 'Backspace') onBack()
    }
    window.addEventListener('keydown', onKey, exclusive)
    return () => window.removeEventListener('keydown', onKey, exclusive)
  }, [disabled, exclusive, onDigit, onBack])

  return (
    <>
      <div className="pin-dots" role="status" aria-label={t('pin.entered', { n: filled })}>
        {Array.from({ length: slots }, (_, i) => (
          <i key={i} className={`pin-dot${i < filled ? ' filled' : ''}`} />
        ))}
      </div>
      <div className="keypad pin-pad">
        {DIGITS.map((digit) => (
          <button key={digit} type="button" disabled={disabled} onClick={() => onDigit(digit)}>
            {digit}
          </button>
        ))}
        <span />
        <button type="button" disabled={disabled} onClick={() => onDigit('0')}>
          0
        </button>
        <button type="button" disabled={disabled || filled === 0} onClick={onBack} aria-label={t('form.keyBackspace')}>
          ⌫
        </button>
      </div>
    </>
  )
}

/**
 * Перевірка PIN із лічильником невдалих спроб: після кількох помилок доводиться чекати.
 * Лічильник зберігається в базі, тож закритий і знову відкритий застосунок його не скидає.
 */
export function usePinCheck(pin: StoredPin, initial: PinAttempts) {
  const [attempts, setAttempts] = useState(initial)
  const [now, setNow] = useState(nowIso)
  const [busy, setBusy] = useState(false)
  const [wrong, setWrong] = useState(false)

  // Годинник перевели назад: очікування відлічується від цієї миті, інакше відлік стояв би.
  // Лише раз, для стану, з яким екран відкрито.
  const opened = useRef(initial)
  useEffect(() => {
    const fixed = rebaseAttempts(opened.current, nowIso())
    if (fixed !== opened.current) {
      setAttempts(fixed)
      void saveAttempts(fixed)
    }
  }, [])

  const wait = waitSeconds(attempts, now)
  const waiting = wait > 0
  useEffect(() => {
    if (!waiting) return
    const timer = window.setInterval(() => setNow(nowIso()), 1000)
    return () => window.clearInterval(timer)
  }, [waiting])

  const check = useCallback(
    async (candidate: string): Promise<boolean> => {
      if (busy || waitSeconds(attempts, nowIso()) > 0) return false
      setBusy(true)
      try {
        if (await verifyPin(candidate, pin)) {
          if (attempts.failed > 0) await saveAttempts(NO_ATTEMPTS)
          setAttempts(NO_ATTEMPTS)
          setWrong(false)
          return true
        }
        const next = afterFailure(attempts, nowIso())
        setAttempts(next)
        setNow(nowIso())
        setWrong(true)
        await saveAttempts(next)
        return false
      } finally {
        setBusy(false)
      }
    },
    [attempts, busy, pin],
  )

  return {
    /** Скільки секунд іще чекати; 0 — можна пробувати. */
    wait,
    /** Остання спроба була невдалою. */
    wrong,
    busy,
    /** Скільки спроб лишилось до очікування. */
    left: Math.max(0, FREE_ATTEMPTS - attempts.failed),
    check,
  }
}

/** «1:05» або «0:30»: час очікування. */
export const waitText = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

interface PinCheckProps {
  pin: StoredPin
  attempts: PinAttempts
  /** Див. `PinPadProps.exclusive`. */
  exclusive?: boolean
  onPass: () => void
}

/** Введення чинного PIN: перевірка починається сама, щойно введено всі цифри. */
export function PinCheck({ pin, attempts, exclusive, onPass }: PinCheckProps) {
  const { t, tn } = useI18n()
  const checker = usePinCheck(pin, attempts)
  const [value, setValue] = useState('')
  const blocked = checker.busy || checker.wait > 0

  const { check } = checker
  const onDigit = useCallback(
    (digit: string) => {
      if (value.length >= pin.length) return
      const next = value + digit
      setValue(next)
      if (next.length < pin.length) return
      void check(next).then((ok) => {
        if (ok) onPass()
        else setValue('')
      })
    },
    [value, pin.length, check, onPass],
  )
  const onBack = useCallback(() => setValue((current) => current.slice(0, -1)), [])

  const message =
    checker.wait > 0
      ? t('pin.wait', { time: waitText(checker.wait) })
      : checker.wrong && value === ''
        ? checker.left > 0 && checker.left <= 2
          ? `${t('pin.wrong')} ${tn('pin.left', checker.left)}`
          : t('pin.wrong')
        : ''

  return (
    <>
      <PinPad filled={value.length} slots={pin.length} disabled={blocked} exclusive={exclusive} onDigit={onDigit} onBack={onBack} />
      <p className={`pin-message${message ? ' error' : ''}`} role="alert">
        {message}
      </p>
    </>
  )
}

/** Найбільша довжина PIN: стільки кружечків показує форма нового PIN. */
export const PIN_SLOTS = PIN_MAX
