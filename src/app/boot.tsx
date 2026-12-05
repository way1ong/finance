import { useEffect, useState, type ReactNode } from 'react'
import { setLocal } from '../db/db'
import { pickLanguage } from '../lib/language'
import { MigrationScreen } from '../screens/Migration'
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
 */
export function Boot({ prepareDevice, children }: BootProps) {
  const [state, setState] = useState<'checking' | 'ready' | PendingMigration>('checking')

  useEffect(() => {
    let alive = true
    void checkMigration(__APP_VERSION__).then((pending) => {
      if (alive) setState(pending ?? 'ready')
    })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (state === 'ready' && prepareDevice) void initDevice()
  }, [state, prepareDevice])

  // Екран оновлення показується мовою, вибраною на цьому телефоні: налаштувань із бази ще немає.
  const language = typeof state === 'object' ? (state.language ?? pickLanguage(navigator.languages)) : null
  useEffect(() => {
    if (language) document.documentElement.lang = language
  }, [language])

  if (state === 'checking') return null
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
