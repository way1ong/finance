import { useSyncExternalStore } from 'react'
import { isoOf, type IsoDate } from '../lib/date'

/**
 * Сьогоднішня дата за місцевим часом. Оновлюється, коли застосунок повертається
 * на екран, і раз на хвилину: відкритий з учора застосунок не лишається у «вчора».
 */
let current = isoOf(new Date())
const listeners = new Set<() => void>()

function refresh() {
  const next = isoOf(new Date())
  if (next === current) return
  current = next
  listeners.forEach((l) => l())
}

let started = false
function start() {
  if (started) return
  started = true
  document.addEventListener('visibilitychange', refresh)
  window.addEventListener('focus', refresh)
  setInterval(refresh, 60_000)
}

function subscribe(cb: () => void) {
  start()
  listeners.add(cb)
  return () => listeners.delete(cb)
}

export function useToday(): IsoDate {
  return useSyncExternalStore(subscribe, () => current)
}
