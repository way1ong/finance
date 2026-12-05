import { useRegisterSW } from 'virtual:pwa-register/react'
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'

export type UpdateCheck = 'idle' | 'checking' | 'latest' | 'offline'

interface Pwa {
  needRefresh: boolean
  offlineReady: boolean
  check: UpdateCheck
  applyUpdate: () => void
  checkForUpdate: () => Promise<void>
}

const PwaContext = createContext<Pwa | null>(null)

/**
 * Service worker і оновлення. Нова версія не вмикається сама посеред
 * введення: користувач бачить «Доступна нова версія — Оновити».
 */
export function PwaProvider({ children }: { children: ReactNode }) {
  const registration = useRef<ServiceWorkerRegistration | undefined>(undefined)
  const [check, setCheck] = useState<UpdateCheck>('idle')

  const {
    needRefresh: [needRefresh],
    offlineReady: [offlineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, r) {
      registration.current = r
      // Перевірка нової версії при запуску, якщо є мережа.
      if (r && navigator.onLine) r.update().catch(() => {})
    },
  })

  const checkForUpdate = useCallback(async () => {
    const r = registration.current
    if (!navigator.onLine) return setCheck('offline')
    if (!r) return setCheck('latest')
    setCheck('checking')
    try {
      await r.update()
      // Якщо нова версія знайдеться, спрацює needRefresh і з'явиться банер.
      setCheck(r.installing || r.waiting ? 'idle' : 'latest')
    } catch {
      setCheck('offline')
    }
  }, [])

  const applyUpdate = useCallback(() => {
    void updateServiceWorker(true)
  }, [updateServiceWorker])

  const value = useMemo(
    () => ({ needRefresh, offlineReady, check, applyUpdate, checkForUpdate }),
    [needRefresh, offlineReady, check, applyUpdate, checkForUpdate],
  )
  return <PwaContext.Provider value={value}>{children}</PwaContext.Provider>
}

export function usePwa(): Pwa {
  const ctx = useContext(PwaContext)
  if (!ctx) throw new Error('usePwa outside PwaProvider')
  return ctx
}
