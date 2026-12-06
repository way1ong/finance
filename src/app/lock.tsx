import { useEffect, useRef, useState, type ReactNode } from 'react'
import { LockScreen } from '../components/LockScreen'
import { isBiometricKey } from '../lib/biometric'
import { shouldRelock } from '../lib/pin'
import { isFilePassword, isStoredPin, toAttempts } from '../services/lock'
import { useLocal } from './queries'

type State = 'open' | 'covered' | 'locked'

/** Як часто відкритий застосунок позначає, що його видно. */
const BEAT_MS = 5_000

const nowIso = () => new Date().toISOString()

/**
 * Вхід після запуску: PIN, відбиток або обидва. Щойно застосунок ховають, його закриває заставка
 * з назвою; якщо повернутися пізніше, ніж за хвилину, вона питає вхід. Сам застосунок під заставкою
 * лишається як був: незбережена форма після входу стоїть на місці. Вхід на запуску питає `Boot`.
 */
export function LockGuard({ children }: { children: ReactNode }) {
  const stored = useLocal<unknown>('pin')
  const attempts = useLocal<unknown>('pinAttempts')
  const filePassword = useLocal<unknown>('exportPassword')
  const storedKey = useLocal<unknown>('biometricKey')
  const deviceId = useLocal<unknown>('deviceId')
  const pin = isStoredPin(stored) ? stored : null
  const biometric = isBiometricKey(storedKey) ? storedKey : null
  const enabled = pin !== null || biometric !== null
  const [state, setState] = useState<State>('open')
  const current = useRef<State>('open')
  // Коли застосунок востаннє було видно: мить, коли його сховали, або останній удар «пульсу».
  const seenAt = useRef<string | null>(null)
  // Поле, у якому стояв курсор, коли застосунок закрила заставка.
  const focused = useRef<Element | null>(null)

  useEffect(() => {
    const set = (next: State) => {
      current.current = next
      setState(next)
    }
    if (!enabled) {
      set('open')
      return
    }

    const close = (next: 'covered' | 'locked') => {
      if (current.current === 'locked') return
      if (current.current === 'open') {
        // Клавіатура телефона ховається разом із застосунком і не пише в поле під заставкою.
        const active = document.activeElement
        focused.current = active
        if (active instanceof HTMLElement) active.blur()
      }
      set(next)
    }

    seenAt.current = nowIso()
    const check = () => {
      const now = nowIso()
      if (document.visibilityState === 'hidden') {
        if (current.current === 'open') {
          seenAt.current = now
          close('covered')
        }
        return
      }
      // Телефон міг приспати застосунок, не сказавши про це: довга перерва в «пульсі» — теж відсутність.
      if (shouldRelock(seenAt.current, now)) close('locked')
      else if (current.current === 'covered') set('open')
      seenAt.current = now
    }

    document.addEventListener('visibilitychange', check)
    window.addEventListener('pageshow', check)
    window.addEventListener('focus', check)
    const beat = window.setInterval(check, BEAT_MS)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('pageshow', check)
      window.removeEventListener('focus', check)
      window.clearInterval(beat)
    }
  }, [enabled])

  // Під заставкою застосунку не видно й не чутно: ані дотиком, ані клавіатурою, ані читачем екрана.
  useEffect(() => {
    const root = document.getElementById('root')
    if (!root) return
    if (state !== 'open') {
      root.classList.add('under-lock')
      return () => root.classList.remove('under-lock')
    }
    const field = focused.current
    focused.current = null
    if (field instanceof HTMLElement && field.isConnected) field.focus({ preventScroll: true })
  }, [state])

  const unlock = () => {
    seenAt.current = nowIso()
    current.current = 'open'
    setState('open')
  }

  return (
    <>
      {children}
      {enabled && state !== 'open' && (
        <LockScreen
          pin={pin}
          biometric={biometric}
          attempts={toAttempts(attempts)}
          deviceId={typeof deviceId === 'string' ? deviceId : null}
          filePassword={isFilePassword(filePassword)}
          covered={state === 'covered'}
          onUnlock={unlock}
        />
      )}
    </>
  )
}
