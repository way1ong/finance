import { useSyncExternalStore } from 'react'
import { detectPlatform, isIosSafari, needsInstallGate, type Platform } from '../lib/platform'

/** Подія Chrome на Android, що дозволяє показати власну кнопку «Встановити». */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferred: BeforeInstallPromptEvent | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())

/** Викликається до рендеру React, щоб не пропустити подію. */
export function captureInstallPrompt(): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferred = e as BeforeInstallPromptEvent
    notify()
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    notify()
  })
}

export function useCanPromptInstall(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => deferred !== null,
  )
}

export async function promptInstall(): Promise<void> {
  const e = deferred
  if (!e) return
  await e.prompt()
  await e.userChoice.catch(() => undefined)
  deferred = null
  notify()
}

export function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean }
  return (
    nav.standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches
  )
}

export interface InstallInfo {
  platform: Platform
  standalone: boolean
  iosSafari: boolean
  gate: boolean
}

export function installInfo(): InstallInfo {
  const platform = detectPlatform({ userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints })
  const standalone = isStandalone()
  // Для розробки на комп'ютері з емуляцією телефона: `?nogate` у режимі dev.
  const devBypass = import.meta.env.DEV && new URLSearchParams(location.search).has('nogate')
  return {
    platform,
    standalone,
    iosSafari: isIosSafari(navigator.userAgent),
    gate: !devBypass && needsInstallGate(platform, standalone),
  }
}
