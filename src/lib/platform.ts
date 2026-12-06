export type Platform = 'ios' | 'android' | 'desktop'

export interface PlatformInput {
  userAgent: string
  /** `navigator.maxTouchPoints`: iPadOS видає себе за Mac, але має сенсор. */
  maxTouchPoints: number
}

export function detectPlatform({ userAgent, maxTouchPoints }: PlatformInput): Platform {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'ios'
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return 'ios'
  if (/Android/i.test(userAgent)) return 'android'
  return 'desktop'
}

/** На iPhone інші браузери (Chrome, Firefox, Edge) — лише оболонки; інструкція веде в Safari. */
export function isIosSafari(userAgent: string): boolean {
  return !/CriOS|FxiOS|EdgiOS|OPiOS|YaBrowser|GSA\//i.test(userAgent)
}

/**
 * Чи показати замість застосунку екран встановлення.
 * На телефоні у вкладці браузера дані вводити не можна: на iPhone сховище вкладки
 * окреме від встановленого застосунку й Safari може очистити його за сім днів.
 * На комп'ютері застосунок відкривається у вкладці.
 */
export function needsInstallGate(platform: Platform, standalone: boolean): boolean {
  return platform !== 'desktop' && !standalone
}
