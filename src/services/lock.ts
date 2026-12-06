import Dexie from 'dexie'
import { DB_NAME, db } from '../db/db'
import { isBiometricKey, type BiometricKey } from '../lib/biometric'
import { isLanguage, type Language } from '../lib/language'
import { NO_ATTEMPTS, PIN_MAX, PIN_MIN, createPinRecord, isPinRecord, type PinAttempts, type PinRecord } from '../lib/pin'
import { isValidPassword } from '../lib/secretBox'

/**
 * Замки входу у сховищі телефона: PIN і ключ входу за відбитком. Обидва — локальні налаштування:
 * у файл обміну вони не потрапляють. Обидва вимкнені, доки власник сам їх не ввімкне.
 *
 * На запуску вхід питають раніше, ніж з'ясовано, чи чекає на телефоні оновлення даних, тому базу тут
 * читають і пишуть «як є», без схеми цієї версії: так Dexie нічого в ній не оновлює. Кожне звернення
 * відкриває власне з'єднання й одразу закриває його, щоб не заважати оновленню, яке піде слідом.
 */

/** Запис PIN разом із його довжиною: екран входу перевіряє PIN, щойно введено стільки цифр. */
export type StoredPin = PinRecord & { length: number }

export interface LockState {
  /** `null` — PIN не встановлено. */
  pin: StoredPin | null
  /** `null` — вхід за відбитком вимкнено. */
  biometric: BiometricKey | null
  attempts: PinAttempts
  /** Мова, вибрана на цьому телефоні; `null`, якщо її не вибирали. */
  language: Language | null
  /** Файли з цього телефона зашифровано паролем: після стирання даних він знадобиться, щоб їх повернути. */
  filePassword: boolean
  /** Номер цього телефона: під ним телефон зберігає ключ входу за відбитком. */
  deviceId: string | null
}

const NO_LOCK: LockState = { pin: null, biometric: null, attempts: NO_ATTEMPTS, language: null, filePassword: false, deviceId: null }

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

/** PIN, ключ входу за відбитком, лічильник невдалих спроб і мова цього телефона. Бази не змінює. */
export function readLock(name = DB_NAME): Promise<LockState> {
  return withLocal(name, NO_LOCK, async (local) => {
    const [pin, biometric, attempts, language, password, deviceId] = (await local.bulkGet([
      'pin',
      'biometricKey',
      'pinAttempts',
      'language',
      'exportPassword',
      'deviceId',
    ])) as ({ value?: unknown } | undefined)[]
    return {
      pin: isStoredPin(pin?.value) ? pin.value : null,
      biometric: isBiometricKey(biometric?.value) ? biometric.value : null,
      attempts: toAttempts(attempts?.value),
      language: isLanguage(language?.value) ? language.value : null,
      filePassword: isFilePassword(password?.value),
      deviceId: typeof deviceId?.value === 'string' && deviceId.value !== '' ? deviceId.value : null,
    }
  })
}

/**
 * Змінює локальні налаштування і на запуску, і у відкритому застосунку. Коли база вже відкрита, запис
 * іде через неї, і екрани одразу бачать зміну; на запуску — окремим з'єднанням, без схеми цієї версії.
 */
async function changeLocal(name: string, change: (local: Dexie.Table) => Promise<void>): Promise<void> {
  if (name === DB_NAME && db.isOpen()) {
    await db.transaction('rw', db.local, () => change(db.local))
    return
  }
  await withLocal(name, undefined, async (local) => {
    await change(local)
    return undefined
  })
}

/**
 * Запам'ятовує невдалі спроби: закритий і знову відкритий застосунок відліку не скидає.
 * Коли база вже відкрита, запис іде через неї, і екрани одразу бачать новий лічильник.
 */
export function saveAttempts(attempts: PinAttempts, name = DB_NAME): Promise<void> {
  return changeLocal(name, async (local) => {
    await local.put({ key: 'pinAttempts', value: attempts })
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
 * Знімає PIN, якого власник не пам'ятає, після того як його підтвердив сам телефон. Працює й на екрані
 * входу, коли база ще закрита. Дані лишаються на місці.
 */
export function resetPin(name = DB_NAME): Promise<void> {
  return changeLocal(name, async (local) => {
    await local.bulkDelete(['pin', 'pinAttempts'])
  })
}

/** Вмикає вхід за відбитком або замінює ключ новим. Працює й на екрані входу, коли база ще закрита. */
export function saveBiometricKey(key: BiometricKey, name = DB_NAME): Promise<void> {
  return changeLocal(name, async (local) => {
    await local.put({ key: 'biometricKey', value: key })
  })
}

/** Вимикає вхід за відбитком. Ключ у самому телефоні лишається: прибрати його звідти застосунок не може. */
export async function removeBiometricKey(): Promise<void> {
  await db.local.delete('biometricKey')
}

/**
 * Стирає всі дані застосунку на цьому телефоні: вихід для того, хто забув PIN. Після цього застосунок
 * починається з першого запуску, а дані повертаються лише з файлу експорту.
 */
export async function eraseDevice(name = DB_NAME): Promise<void> {
  if (name === DB_NAME) db.close()
  await Dexie.delete(name)
}
