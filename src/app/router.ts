import { useSyncExternalStore } from 'react'

/**
 * Маршрути в адресі після `#`: `#/overview`, `#/more/wallpaper`, `#/records/new?kind=income`.
 * Кнопка «Назад» телефона працює як очікується, а сервер завжди віддає `index.html`.
 */
export const TABS = ['overview', 'records', 'plan', 'analysis', 'more'] as const
export type Tab = (typeof TABS)[number]

export interface Route {
  tab: Tab
  /** Решта шляху після вкладки, наприклад `['wallpaper']`. */
  rest: string[]
  /** Параметри після `?`. */
  query: Record<string, string>
}

export function parseHash(hash: string): Route {
  const [path = '', search = ''] = hash.replace(/^#\/?/, '').split('?')
  const parts = path.split('/').filter(Boolean).map(safeDecode)
  const tab = (TABS as readonly string[]).includes(parts[0] ?? '') ? (parts[0] as Tab) : 'overview'
  const query: Record<string, string> = {}
  for (const [key, value] of new URLSearchParams(search)) query[key] = value
  return { tab, rest: tab === parts[0] ? parts.slice(1) : [], query }
}

function safeDecode(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

/** Складає шлях із параметрами: `path('records', { member: 'x' })` → `records?member=x`. */
export function withQuery(path: string, query: Record<string, string | undefined | null>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) if (value != null && value !== '') params.set(key, value)
  const search = params.toString()
  return search ? `${path}?${search}` : path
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

let cached: { hash: string; route: Route } | null = null

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  if (cached?.hash !== hash) cached = { hash, route: parseHash(hash) }
  return cached.route
}

interface NavigateOptions {
  /** Замінити поточний запис історії, а не додати новий. */
  replace?: boolean
  /** Лишити прокрутку на місці: зміна фільтра на тому самому екрані. */
  keepScroll?: boolean
}

/**
 * Перехід усередині застосунку: запис в історії позначається, щоб «Назад» знав, куди вертатися.
 * Новий екран відкривається згори, а місце на попередньому запам'ятовується.
 */
export function navigate(path: string, { replace = false, keepScroll = false }: NavigateOptions = {}): void {
  const url = `#/${path.replace(/^\/+/, '')}`
  try {
    if (replace) {
      window.history.replaceState(window.history.state, '', url)
    } else {
      window.history.replaceState({ ...window.history.state, scrollY: window.scrollY }, '')
      window.history.pushState({ inApp: true }, '', url)
    }
  } catch {
    // Браузер обмежив частоту змін історії: перехід через адресу працює завжди.
    window.location.hash = url
  }
  window.dispatchEvent(new Event(CHANGE))
  if (!keepScroll) window.scrollTo(0, 0)
}

/** Після «Назад» екран повертається на те місце, де його залишили. */
function restoreScroll(): void {
  const target = Number(window.history.state?.scrollY) || 0
  let tries = 0
  const attempt = () => {
    window.scrollTo(0, target)
    // Списки з бази з'являються за мить після переходу: пробуємо ще кілька кадрів.
    if (Math.abs(window.scrollY - target) > 1 && tries++ < 20) requestAnimationFrame(attempt)
  }
  attempt()
}

/** Викликається один раз перед першим рендером. */
export function initRouter(): void {
  window.history.scrollRestoration = 'manual'
  window.addEventListener('popstate', restoreScroll)
}

/** Кнопка «Назад» на екрані: через історію, якщо ми прийшли зсередини застосунку, інакше на `fallback`. */
export function goUp(fallback: string): void {
  if (window.history.state?.inApp) window.history.back()
  else navigate(fallback, { replace: true })
}
