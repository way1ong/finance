import { useSyncExternalStore } from 'react'

/**
 * Маршрути в адресі після `#`: `#/overview`, `#/more/wallpaper`.
 * Кнопка «Назад» телефона працює як очікується, а сервер завжди віддає `index.html`.
 */
export const TABS = ['overview', 'records', 'plan', 'analysis', 'more'] as const
export type Tab = (typeof TABS)[number]

export interface Route {
  tab: Tab
  /** Решта шляху після вкладки, наприклад `['wallpaper']`. */
  rest: string[]
}

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean)
  const tab = (TABS as readonly string[]).includes(parts[0] ?? '') ? (parts[0] as Tab) : 'overview'
  return { tab, rest: tab === parts[0] ? parts.slice(1) : [] }
}

const CHANGE = 'routechange'

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb)
  window.addEventListener('popstate', cb)
  window.addEventListener(CHANGE, cb)
  return () => {
    window.removeEventListener('hashchange', cb)
    window.removeEventListener('popstate', cb)
    window.removeEventListener(CHANGE, cb)
  }
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  return parseHash(hash)
}

/** Перехід усередині застосунку: запис в історії позначається, щоб «Назад» знав, куди вертатися. */
export function navigate(path: string, { replace = false } = {}): void {
  const url = `#/${path.replace(/^\/+/, '')}`
  if (replace) window.history.replaceState(window.history.state, '', url)
  else window.history.pushState({ inApp: true }, '', url)
  window.dispatchEvent(new Event(CHANGE))
}

/** Кнопка «Назад» на екрані: через історію, якщо ми прийшли зсередини застосунку, інакше на `fallback`. */
export function goUp(fallback: string): void {
  if (window.history.state?.inApp) window.history.back()
  else navigate(fallback, { replace: true })
}
