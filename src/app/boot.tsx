import { useEffect, useState, type ReactNode } from 'react'
import { LockScreen } from '../components/LockScreen'
import { setLocal } from '../db/db'
import { pickLanguage } from '../lib/language'
import { MigrationScreen } from '../screens/Migration'
import { readLock, type LockState } from '../services/lock'
import { checkMigration, type PendingMigration } from '../services/migration'
import { initDevice } from '../services/startup'
import { I18nProvider } from './i18n'

interface BootProps {
  /** Готувати сховище після запуску: так для встановленого застосунку й комп'ютера, ні для вкладки на телефоні. */
  prepareDevice: boolean
  children: ReactNode
}

/**
 * Запуск. Доки не з'ясовано, чи чекає на телефоні оновлення даних, базу ніхто не відкриває:
 * усе, що читає з неї, лежить у `children` і з'являється лише після цього.
 *
 * Якщо на телефоні ввімкнено PIN чи вхід за відбитком, вхід питають найперше: уже екран оновлення
 * даних пропонує зберегти копію всіх даних.
 */
export function Boot({ prepareDevice, children }: BootProps) {
  // Стан замка — це ще не введений PIN чи не підтверджений відбиток.
  const [lock, setLock] = useState<'reading' | 'open' | LockState>('reading')
  const [state, setState] = useState<'checking' | 'ready' | PendingMigration>('checking')

  useEffect(() => {
    let alive = true
    void readLock().then((found) => {
      if (alive) setLock(found.pin || found.biometric ? found : 'open')
    })
    return () => {
      alive = false
    }
  }, [])

  const unlocked = lock === 'open'
  useEffect(() => {
    if (!unlocked) return
    let alive = true
    void checkMigration(__APP_VERSION__).then((pending) => {
      if (alive) setState(pending ?? 'ready')
    })
    return () => {
      alive = false
    }
  }, [unlocked])

  useEffect(() => {
    if (state === 'ready' && prepareDevice) void initDevice()
  }, [state, prepareDevice])

  // Екрани запуску показуються мовою, вибраною на цьому телефоні: налаштувань із бази ще немає.
  const early = typeof lock === 'object' ? lock : typeof state === 'object' ? state : null
  const language = early ? (early.language ?? pickLanguage(navigator.languages)) : null
  useEffect(() => {
    if (language) document.documentElement.lang = language
  }, [language])

  if (typeof lock === 'object' && language) {
    return (
      <I18nProvider lang={language}>
        <LockScreen
          pin={lock.pin}
          biometric={lock.biometric}
          attempts={lock.attempts}
          deviceId={lock.deviceId}
          filePassword={lock.filePassword}
          onUnlock={() => setLock('open')}
        />
      </I18nProvider>
    )
  }
  if (lock === 'reading' || state === 'checking') return null
  if (state === 'ready' || !language) return <>{children}</>

  const proceed = (copySaved: boolean) => {
    // Перше звернення до бази оновлює її; збережена копія рахується за експорт.
    if (copySaved) void setLocal('lastExportAt', state.copy.exportedAt).catch(() => {})
    setState('ready')
  }
  return (
    <I18nProvider lang={language}>
      <MigrationScreen pending={state} onContinue={proceed} />
    </I18nProvider>
  )
}
