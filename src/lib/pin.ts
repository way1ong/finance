import { base64ToBytes, bytesToBase64, randomBytes, type RandomSource } from './secretBox'

/**
 * PIN застосунку. Він лише ховає екран від того, хто взяв до рук розблокований телефон:
 * дані у сховищі PIN не шифрує. Зберігається локально як повільний геш із сіллю, а після
 * кількох невдалих спроб застосунок змушує чекати. Поточний час передає той, хто викликає.
 */

export const PIN_MIN = 4
export const PIN_MAX = 8

const PIN_RE = new RegExp(`^[0-9]{${PIN_MIN},${PIN_MAX}}$`)

/** Чи PIN складається з PIN_MIN…PIN_MAX цифр. Лише цифри 0–9: арабсько-індійські та інші цифри Unicode не годяться. */
export function isValidPin(pin: string): boolean {
  return typeof pin === 'string' && PIN_RE.test(pin)
}

export interface PinRecord {
  version: 1
  /** base64 */
  salt: string
  hash: string
  iterations: number
}

/** Кількість ітерацій PBKDF2-SHA-256 для нових записів. */
export const PIN_ITERATIONS = 150_000
/** Межі, у яких приймається кількість ітерацій із запису. Нижня така мала заради швидких тестів. */
export const PIN_ITERATIONS_MIN = 1_000
export const PIN_ITERATIONS_MAX = 5_000_000

const SALT_BYTES = 16
const HASH_BYTES = 32

type Bytes = Uint8Array<ArrayBuffer>

const isIterations = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= PIN_ITERATIONS_MIN && value <= PIN_ITERATIONS_MAX

async function hashPin(pin: string, salt: Bytes, iterations: number): Promise<Bytes> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, HASH_BYTES * 8))
}

/**
 * Створює запис PIN: випадкова сіль (16 байтів), PBKDF2-SHA-256 → 32 байти. `options` — лише для тестів.
 * PIN, що не годиться (`isValidPin`), і кількість ітерацій поза межами — RangeError.
 */
export async function createPinRecord(pin: string, options: { iterations?: number; random?: RandomSource } = {}): Promise<PinRecord> {
  const iterations = options.iterations ?? PIN_ITERATIONS
  if (!isValidPin(pin)) throw new RangeError(`PIN must be ${PIN_MIN}..${PIN_MAX} digits`)
  if (!isIterations(iterations)) {
    throw new RangeError(`iterations must be an integer ${PIN_ITERATIONS_MIN}..${PIN_ITERATIONS_MAX}, got ${iterations}`)
  }
  const salt = randomBytes(SALT_BYTES, options.random)
  const hash = await hashPin(pin, salt, iterations)
  return { version: 1, salt: bytesToBase64(salt), hash: bytesToBase64(hash), iterations }
}

/** Розбирає запис: `null`, якщо він зіпсований. */
function readRecord(value: unknown): { salt: Bytes; hash: Bytes; iterations: number } | null {
  if (typeof value !== 'object' || value === null) return null
  const { version, salt, hash, iterations } = value as Partial<Record<keyof PinRecord, unknown>>
  if (version !== 1 || typeof salt !== 'string' || typeof hash !== 'string' || !isIterations(iterations)) return null
  const saltBytes = base64ToBytes(salt)
  const hashBytes = base64ToBytes(hash)
  if (saltBytes?.length !== SALT_BYTES || hashBytes?.length !== HASH_BYTES) return null
  return { salt: saltBytes, hash: hashBytes, iterations }
}

/**
 * Чи схоже значення з бази на запис PIN (перевірка форми): версія, кількість ітерацій у межах,
 * сіль і геш — base64 потрібної довжини. Такий запис `verifyPin` може підтвердити; зайві поля не заважають.
 */
export function isPinRecord(value: unknown): value is PinRecord {
  return readRecord(value) !== null
}

/** Порівняння без раннього виходу: час не залежить від того, скільки перших байтів збіглося. */
function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!
  return diff === 0
}

/**
 * Перевіряє PIN; порівняння без раннього виходу. Зіпсований запис → false.
 * Кількість ітерацій береться із запису. Сам PIN на довжину не перевіряється: правила для нових PIN
 * можуть змінитися, а старий запис має підходити й далі.
 */
export async function verifyPin(pin: string, record: PinRecord): Promise<boolean> {
  const parts = readRecord(record)
  if (!parts || typeof pin !== 'string' || pin.length === 0) return false
  return equalBytes(await hashPin(pin, parts.salt, parts.iterations), parts.hash)
}

/** Скільки невдалих спроб дозволено без очікування. */
export const FREE_ATTEMPTS = 5

/** Очікування в секундах після невдалої спроби номер FREE_ATTEMPTS і двох наступних; далі — стеля. */
const LOCK_STEPS: readonly number[] = [30, 60, 5 * 60]
const LOCK_MAX = 15 * 60

/**
 * Очікування після `failed` невдалих спроб поспіль, у секундах: 0 для перших FREE_ATTEMPTS − 1,
 * далі 30 с, 60 с, 5 хв, 15 хв (стеля). Не число рахується як нуль спроб.
 */
export function lockSeconds(failed: number): number {
  if (!(failed >= FREE_ATTEMPTS)) return 0
  return LOCK_STEPS[Math.floor(failed) - FREE_ATTEMPTS] ?? LOCK_MAX
}

export interface PinAttempts {
  /** Скільки невдалих спроб поспіль; вдала спроба скидає стан до NO_ATTEMPTS. */
  failed: number
  /** ISO 8601 UTC час останньої невдалої спроби; null — невдалих не було. */
  lastFailedAt: string | null
}

export const NO_ATTEMPTS: PinAttempts = { failed: 0, lastFailedAt: null }

/** Мілісекунди від `from` до `now`; NaN, якщо часу немає або він не розбирається. */
const elapsedMs = (from: string | null, now: string) => (from === null ? Number.NaN : Date.parse(now) - Date.parse(from))

/**
 * Скільки секунд іще чекати в момент `now` (ISO 8601): 0 — можна пробувати.
 * Годинник, переведений назад, не знімає очікування: рахується повний строк від `now`. Так само,
 * коли часу останньої спроби немає або він не розбирається. Доки годинник не наздожене збережений час,
 * відповідь не зменшується: щоб відлік ішов, стан зберігають через `rebaseAttempts`.
 */
export function waitSeconds(attempts: PinAttempts, now: string): number {
  const lock = lockSeconds(attempts.failed)
  if (lock === 0) return 0
  const elapsed = elapsedMs(attempts.lastFailedAt, now)
  if (!(elapsed >= 0)) return lock
  return Math.max(0, Math.ceil((lock * 1000 - elapsed) / 1000))
}

/** Стан після ще однієї невдалої спроби в момент `now` (ISO 8601). Попередній стан не змінюється. */
export function afterFailure(attempts: PinAttempts, now: string): PinAttempts {
  const failed = Number.isFinite(attempts.failed) && attempts.failed > 0 ? Math.floor(attempts.failed) : 0
  return { failed: failed + 1, lastFailedAt: now }
}

/**
 * Стан, який варто зберегти, коли годинник перевели назад: час останньої невдалої спроби переноситься
 * на `now`, і повний строк очікування відлічується від цієї миті. Якщо переносити нічого, повертається
 * той самий об'єкт.
 */
export function rebaseAttempts(attempts: PinAttempts, now: string): PinAttempts {
  if (lockSeconds(attempts.failed) === 0 || Number.isNaN(Date.parse(now))) return attempts
  return elapsedMs(attempts.lastFailedAt, now) >= 0 ? attempts : { failed: attempts.failed, lastFailedAt: now }
}

/** Через скільки секунд у фоні застосунок знову питає PIN. */
export const RELOCK_SECONDS = 60

/**
 * Чи треба знову спитати PIN після повернення з фону: `hiddenAt` і `now` — ISO 8601.
 * `hiddenAt` null — застосунок не ховали: ні. Годинник назад або час не розбирається → так.
 */
export function shouldRelock(hiddenAt: string | null, now: string): boolean {
  if (hiddenAt === null) return false
  const elapsed = elapsedMs(hiddenAt, now)
  return !(elapsed >= 0 && elapsed < RELOCK_SECONDS * 1000)
}
