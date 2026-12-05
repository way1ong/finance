import Dexie, { type EntityTable } from 'dexie'
import type { Category, Household, Member, Rate, Tables, Transaction } from '../lib/model'

/**
 * Локальна база IndexedDB. Номер версії схеми зростає з кожною зміною.
 *
 * Версія 1 (етап 0): локальні налаштування й фото обоїв.
 * Версія 2 (етап 1): таблиці, що синхронізуються, і знімок перед відновленням.
 *   Перехід 1 → 2 лише додає порожні таблиці, даних користувача ще немає,
 *   тому експорт перед міграцією не пропонується. Міграції, що змінюють наявні
 *   записи, мусять спершу запропонувати експорт.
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
  /** «Хто я»: персонаж, від імені якого вносяться записи на цьому телефоні. */
  | 'memberId'
  /** Час останнього експорту (ISO 8601). */
  | 'lastExportAt'
  /** Історія обмінів: телефон → час останнього імпортованого з нього файлу. */
  | 'importHistory'

/** Власні фото для обоїв. Лише на цьому телефоні. */
export interface WallpaperPhoto {
  id: string
  blob: Blob
  width: number
  height: number
  createdAt: string
}

/** Знімок бази перед відновленням із файлу: дає скасувати останній імпорт. */
export interface Snapshot {
  key: 'lastImport'
  takenAt: string
  tables: Tables
  /** «Хто я» на момент знімка. */
  memberId: string | null
  /** Історія обмінів на момент знімка. */
  importHistory: Record<string, string>
}

export const DB_NAME = 'finance'
export const DB_VERSION = 2

export class FinanceDb extends Dexie {
  local!: EntityTable<LocalSetting, 'key'>
  wallpapers!: EntityTable<WallpaperPhoto, 'id'>
  members!: EntityTable<Member, 'id'>
  categories!: EntityTable<Category, 'id'>
  transactions!: EntityTable<Transaction, 'id'>
  rates!: EntityTable<Rate, 'id'>
  household!: EntityTable<Household, 'id'>
  snapshots!: EntityTable<Snapshot, 'key'>

  constructor(name = DB_NAME) {
    super(name)
    this.version(1).stores({
      local: 'key',
      wallpapers: 'id',
    })
    this.version(DB_VERSION).stores({
      members: 'id',
      categories: 'id',
      transactions: 'id, date, createdAt',
      rates: 'id',
      household: 'id',
      snapshots: 'key',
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
