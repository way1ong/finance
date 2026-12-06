import Dexie from 'dexie'
import { DB_NAME, db } from '../db/db'
import { isLanguage, type Language } from '../lib/language'
import { NO_ATTEMPTS, PIN_MAX, PIN_MIN, createPinRecord, isPinRecord, type PinAttempts, type PinRecord } from '../lib/pin'
import { isValidPassword } from '../lib/secretBox'

/**
 * PIN застосунку у сховищі телефона. PIN — локальне налаштування: у файл обміну він не потрапляє.
 *
 * На запуску PIN питають раніше, ніж з'ясовано, чи чекає на телефоні оновлення даних, тому базу тут
 * читають і пишуть «як є», без схеми цієї версії: так Dexie нічого в ній не оновлює. Кожне звернення
 * відкриває власне з'єднання й одразу закриває його, щоб не заважати оновленню, яке піде слідом.
 */

/** Запис PIN разом із його довжиною: екран входу перевіряє PIN, щойно введено стільки цифр. */
export type StoredPin = PinRecord & { length: number }

export interface LockState {
  /** `null` — PIN не встановлено. */
  pin: StoredPin | null
  attempts: PinAttempts
  /** Мова, вибрана на цьому телефоні; `null`, якщо її не вибирали. */
  language: Language | null
  /** Файли з цього телефона зашифровано паролем: після стирання даних він знадобиться, щоб їх повернути. */
  filePassword: boolean
}

const NO_LOCK: LockState = { pin: null, attempts: NO_ATTEMPTS, language: null, filePassword: false }

/** Чи значення з бази — пароль файлу. */
export const isFilePassword = (value: unknown): boolean => typeof value === 'string' && isValidPassword(value)

/** Чи значення з бази — запис PIN, який можна перевірити. */
export function isStoredPin(value: unknown): value is StoredPin {
  if (!isPinRecord(value)) return false
  const { length } = value as { length?: unknown }
  return typeof length === 'number' && Number.isInteger(length) && length >= PIN_MIN && length <= PIN_MAX
}

/** Лічильник невдалих спроб із бази; усе, що на нього не схоже, — «спроб не було». */
export function toAttempts(value: unknown): PinAttempts {
  if (typeof value !== 'object' || value === null) return NO_ATTEMPTS
  const { failed, lastFailedAt } = value as { failed?: unknown; lastFailedAt?: unknown }
  if (typeof failed !== 'number' || !Number.isInteger(failed) || failed < 0) return NO_ATTEMPTS
  return { failed, lastFailedAt: typeof lastFailedAt === 'string' ? lastFailedAt : null }
}

/** Виконує дію з таблицею локальних налаштувань бази «як є»; `fallback`, якщо бази чи таблиці ще немає. */
async function withLocal<T>(name: string, fallback: T, action: (local: Dexie.Table) => Promise<T>): Promise<T> {
  const raw = new Dexie(name)
  try {
    await raw.open()
    if (!raw.tables.some((table) => table.name === 'local')) return fallback
    return await action(raw.table('local'))
  } catch {
    return fallback
  } finally {
    raw.close()
  }
}

/** PIN, лічильник невдалих спроб і мова цього телефона. Бази не змінює. */
export function readLock(name = DB_NAME): Promise<LockState> {
  return withLocal(name, NO_LOCK, async (local) => {
    const [pin, attempts, language, password] = (await local.bulkGet(['pin', 'pinAttempts', 'language', 'exportPassword'])) as (
      | { value?: unknown }
      | undefined
    )[]
    return {
      pin: isStoredPin(pin?.value) ? pin.value : null,
      attempts: toAttempts(attempts?.value),
      language: isLanguage(language?.value) ? language.value : null,
      filePassword: isFilePassword(password?.value),
    }
  })
}

/**
 * Запам'ятовує невдалі спроби: закритий і знову відкритий застосунок відліку не скидає.
 * Коли база вже відкрита, запис іде через неї, і екрани одразу бачать новий лічильник.
 */
export async function saveAttempts(attempts: PinAttempts, name = DB_NAME): Promise<void> {
  if (name === DB_NAME && db.isOpen()) {
    await db.local.put({ key: 'pinAttempts', value: attempts })
    return
  }
  await withLocal(name, undefined, async (local) => {
    await local.put({ key: 'pinAttempts', value: attempts })
    return undefined
  })
}

/** Встановлює або замінює PIN. Лічильник невдалих спроб починається наново. */
export async function setPin(pin: string): Promise<void> {
  const record = await createPinRecord(pin)
  const stored: StoredPin = { ...record, length: pin.length }
  await db.transaction('rw', db.local, async () => {
    await db.local.put({ key: 'pin', value: stored })
    await db.local.delete('pinAttempts')
  })
}

/** Вимикає PIN. */
export async function removePin(): Promise<void> {
  await db.transaction('rw', db.local, async () => {
    await db.local.delete('pin')
    await db.local.delete('pinAttempts')
  })
}

/**
 * Стирає всі дані застосунку на цьому телефоні: вихід для того, хто забув PIN. Після цього застосунок
 * починається з першого запуску, а дані повертаються лише з файлу експорту.
 */
export async function eraseDevice(name = DB_NAME): Promise<void> {
  if (name === DB_NAME) db.close()
  await Dexie.delete(name)
}
