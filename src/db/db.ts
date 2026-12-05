import Dexie, { type EntityTable } from 'dexie'

/**
 * Локальна база IndexedDB. Номер версії схеми зростає з кожною зміною;
 * таблиці, що синхронізуються, з'являться на етапі 1 у версії 2.
 */

/** Локальні налаштування, що не синхронізуються: ключ — значення. */
export interface LocalSetting {
  key: LocalSettingKey
  value: unknown
}

export type LocalSettingKey =
  | 'deviceId'
  | 'language'
  | 'wallpaper'
  | 'firstRunAt'
  | 'persistRequested'

/** Власні фото для обоїв. Лише на цьому телефоні. */
export interface WallpaperPhoto {
  id: string
  blob: Blob
  width: number
  height: number
  createdAt: string
}

export const DB_NAME = 'finance'

export class FinanceDb extends Dexie {
  local!: EntityTable<LocalSetting, 'key'>
  wallpapers!: EntityTable<WallpaperPhoto, 'id'>

  constructor(name = DB_NAME) {
    super(name)
    this.version(1).stores({
      local: 'key',
      wallpapers: 'id',
    })
  }
}

export const db = new FinanceDb()

export async function getLocal<T = unknown>(key: LocalSettingKey): Promise<T | undefined> {
  const row = await db.local.get(key)
  return row?.value as T | undefined
}

export async function setLocal(key: LocalSettingKey, value: unknown): Promise<void> {
  await db.local.put({ key, value })
}
