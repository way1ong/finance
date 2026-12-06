import { db, getLocal, setLocal } from '../db/db'

/**
 * Перший запуск: ідентифікатор пристрою й прохання до браузера
 * не очищати сховище (`navigator.storage.persist()`).
 */
export async function initDevice(): Promise<void> {
  await db.transaction('rw', db.local, async () => {
    if (!(await getLocal('deviceId'))) await setLocal('deviceId', crypto.randomUUID())
    if (!(await getLocal('firstRunAt'))) await setLocal('firstRunAt', new Date().toISOString())
  })

  if (!(await getLocal('persistRequested')) && navigator.storage?.persist) {
    try {
      await navigator.storage.persist()
    } finally {
      await setLocal('persistRequested', true)
    }
  }
}

export type StorageState = 'persisted' | 'best-effort' | 'unknown'

export async function storageState(): Promise<StorageState> {
  if (!navigator.storage?.persisted) return 'unknown'
  try {
    return (await navigator.storage.persisted()) ? 'persisted' : 'best-effort'
  } catch {
    return 'unknown'
  }
}
