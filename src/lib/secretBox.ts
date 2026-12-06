/**
 * Шифрування файлу експорту паролем. Файл експорту — текст JSON; із паролем він загортається
 * в конверт (теж текст JSON), який передають месенджером: другий телефон питає пароль
 * і розгортає конверт. Лише WebCrypto: ключ виводиться з пароля через PBKDF2-SHA-256,
 * шифрує AES-256-GCM. Без пароля файл не відновити.
 */

/** Позначка конверта: за нею імпорт упізнає зашифрований файл. */
export const SECRET_FORMAT = 'finance.way1ong.eu/encrypted'
/** Версія конверта. Будь-яка зміна його будови чи способу шифрування підвищує її. */
export const SECRET_VERSION = 1
/** Кількість ітерацій PBKDF2-SHA-256 для нових файлів. */
export const KDF_ITERATIONS = 600_000
/** Межі, у яких приймається кількість ітерацій із файлу: захист від зіпсованого чи зловмисного файлу. */
export const KDF_ITERATIONS_MIN = 10_000
export const KDF_ITERATIONS_MAX = 5_000_000
/** Довжина пароля в символах. */
export const PASSWORD_MIN = 6
export const PASSWORD_MAX = 200

const KDF = 'PBKDF2-SHA-256'
const SALT_BYTES = 16
const IV_BYTES = 12
/** Позначка автентичності AES-GCM, 128 бітів: стоїть наприкінці шифротексту. */
const TAG_BYTES = 16

export interface SecretEnvelope {
  format: typeof SECRET_FORMAT
  version: number
  kdf: 'PBKDF2-SHA-256'
  iterations: number
  /** base64 */
  salt: string
  iv: string
  /** AES-256-GCM: шифротекст разом із позначкою автентичності, base64. */
  data: string
}

/** Байти у звичайному, не спільному буфері: саме такі приймає WebCrypto. */
type Bytes = Uint8Array<ArrayBuffer>

const encoder = new TextEncoder()
// `fatal` — зіпсований UTF-8 дає помилку, а не знаки заміни; `ignoreBOM` — позначка порядку байтів на початку тексту не губиться.
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isIterations = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= KDF_ITERATIONS_MIN && value <= KDF_ITERATIONS_MAX

/**
 * Чи пароль годиться: довжина після нормалізації (NFC) у межах PASSWORD_MIN…PASSWORD_MAX.
 * Рахуються символи Unicode, а не одиниці UTF-16: три емодзі — це три символи. Пробіли не обрізаються.
 */
export function isValidPassword(password: string): boolean {
  if (typeof password !== 'string') return false
  const normalized = password.normalize('NFC')
  // Символ займає одну або дві одиниці UTF-16: явно закороткий чи задовгий рядок посимвольно не рахується.
  if (normalized.length < PASSWORD_MIN || normalized.length > PASSWORD_MAX * 2) return false
  const length = [...normalized].length
  return length >= PASSWORD_MIN && length <= PASSWORD_MAX
}

/** Початок власного конверта: `{"format":"finance.way1ong.eu/encrypted"`, між лексемами можливі пробіли й переноси. */
const HEAD_RE = /^[\t\n\r ]*\{[\t\n\r ]*"format"[\t\n\r ]*:[\t\n\r ]*"finance\.way1ong\.eu\/encrypted"/
const HEAD_LENGTH = 200

/**
 * Чи схожий текст на зашифрований файл Finance. Винятків не кидає.
 * Власний конверт упізнається за початком, без розбору всього файлу: обірваний чи зіпсований
 * конверт теж «схожий», і про те, що він зіпсований, скаже вже `decryptText`. Увесь текст
 * розбирається лише тоді, коли позначка є десь далі: файл переписала інша програма.
 */
export function isSecretText(text: string): boolean {
  if (typeof text !== 'string') return false
  if (HEAD_RE.test(text.slice(0, HEAD_LENGTH))) return true
  if (!text.includes(SECRET_FORMAT)) return false
  try {
    const raw: unknown = JSON.parse(text)
    return isObject(raw) && raw.format === SECRET_FORMAT
  } catch {
    return false
  }
}

/** Скільки байтів за раз передається в `String.fromCharCode`: увесь великий масив одразу переповнив би стек викликів. */
const CHUNK = 0x8000

/** Байти → base64 із доповненням `=`. Великий масив (кілька мегабайтів) перетворюється шматками. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    // `apply` приймає будь-який масивоподібний об'єкт, а з типізованим масивом працює в рази швидше, ніж `...`.
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[])
  }
  return btoa(binary)
}

const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/

/**
 * base64 → байти; `null`, якщо рядок не є base64. Перевірка суворіша, ніж у самого `atob`:
 * жодних пробілів і переносів, а довжина разом із доповненням `=` кратна чотирьом.
 */
export function base64ToBytes(text: string): Bytes | null {
  if (typeof text !== 'string' || text.length % 4 !== 0 || !BASE64_RE.test(text)) return null
  let binary: string
  try {
    binary = atob(text)
  } catch {
    return null
  }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Джерело випадкових байтів: заповнює масив і повертає його, як `crypto.getRandomValues`. Підміняється в тестах. */
export type RandomSource = (bytes: Uint8Array) => Uint8Array

/** `length` випадкових байтів: із `crypto.getRandomValues` або з підміненого джерела. */
export function randomBytes(length: number, random?: RandomSource): Bytes {
  if (!random) return crypto.getRandomValues(new Uint8Array(length))
  const bytes = random(new Uint8Array(length))
  // Закоротка сіль чи вектор непомітно зламали б шифрування: краще зупинитися.
  if (bytes.length !== length) throw new RangeError(`random must return ${length} bytes, got ${bytes.length}`)
  return new Uint8Array(bytes)
}

/**
 * Ключ AES-256-GCM із пароля. Пароль нормалізується (NFC), щоб «é», набране на двох телефонах
 * по-різному, давало той самий ключ; пробіли не обрізаються.
 */
async function deriveKey(password: string, salt: Bytes, iterations: number, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey'])
  const kdf = { name: 'PBKDF2', hash: 'SHA-256', salt, iterations }
  return crypto.subtle.deriveKey(kdf, material, { name: 'AES-GCM', length: 256 }, false, [usage])
}

/**
 * Додаткові автентифіковані дані AES-GCM: заголовок конверта рядком `формат\nверсія\nkdf\nітерації`.
 * Заголовок лежить у файлі відкрито, але входить у позначку автентичності: після правки формату,
 * версії, способу виведення ключа чи кількості ітерацій файл не розшифрується. Сіль і вектор
 * сюди не входять: вони й так визначають ключ і шифр.
 */
function headerBytes(version: number, iterations: number): Bytes {
  return encoder.encode([SECRET_FORMAT, version, KDF, iterations].join('\n'))
}

/**
 * Шифрує текст паролем: випадкові сіль (16 байтів) і вектор (12 байтів), ключ PBKDF2-SHA-256 → AES-256-GCM.
 * Повертає JSON конверта. `options` — лише для тестів: менша кількість ітерацій і стале джерело
 * випадковості. Поза тестами сталий `random` неприпустимий: той самий пароль дав би той самий ключ і вектор.
 * Пароль, що не годиться (`isValidPassword`), і кількість ітерацій поза межами — RangeError.
 * Текст має бути правильним Unicode, як його дає `JSON.stringify`: самотній сурогат не зберігся б.
 */
export async function encryptText(
  plain: string,
  password: string,
  options: { iterations?: number; random?: RandomSource } = {},
): Promise<string> {
  const iterations = options.iterations ?? KDF_ITERATIONS
  if (!isValidPassword(password)) throw new RangeError(`password must be ${PASSWORD_MIN}..${PASSWORD_MAX} characters`)
  if (!isIterations(iterations)) {
    throw new RangeError(`iterations must be an integer ${KDF_ITERATIONS_MIN}..${KDF_ITERATIONS_MAX}, got ${iterations}`)
  }
  const salt = randomBytes(SALT_BYTES, options.random)
  const iv = randomBytes(IV_BYTES, options.random)
  const key = await deriveKey(password, salt, iterations, 'encrypt')
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: headerBytes(SECRET_VERSION, iterations), tagLength: TAG_BYTES * 8 },
    key,
    encoder.encode(plain),
  )
  const envelope: SecretEnvelope = {
    format: SECRET_FORMAT,
    version: SECRET_VERSION,
    kdf: KDF,
    iterations,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    data: bytesToBase64(new Uint8Array(sealed)),
  }
  return JSON.stringify(envelope)
}

export type DecryptFailure =
  /** Не той пароль (або файл змінено): AES-GCM не підтвердив цілісність. */
  | { ok: false; reason: 'password' }
  /** Це не конверт Finance або він зіпсований: не розбирається, не ті поля, ітерації поза межами. */
  | { ok: false; reason: 'damaged' }
  /** Конверт новішої версії, ніж уміє цей застосунок. */
  | { ok: false; reason: 'newer'; version: number }

export type DecryptResult = { ok: true; text: string } | DecryptFailure

/** Поля конверта, готові до розшифрування. */
interface Sealed {
  version: number
  iterations: number
  salt: Bytes
  iv: Bytes
  data: Bytes
}

const bytesOf = (value: unknown) => (typeof value === 'string' ? base64ToBytes(value) : null)

/** Розбирає конверт і перевіряє його поля; пароль для цього не потрібен. Зайві поля не заважають. */
function readEnvelope(text: string): { ok: true; sealed: Sealed } | DecryptFailure {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'damaged' }
  }
  if (!isObject(raw) || raw.format !== SECRET_FORMAT) return { ok: false, reason: 'damaged' }
  const { version, iterations } = raw
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) return { ok: false, reason: 'damaged' }
  // Новіший конверт може мати інші поля й інший шифр: далі його не розбирати.
  if (version > SECRET_VERSION) return { ok: false, reason: 'newer', version }
  if (raw.kdf !== KDF || !isIterations(iterations)) return { ok: false, reason: 'damaged' }
  const salt = bytesOf(raw.salt)
  const iv = bytesOf(raw.iv)
  if (salt?.length !== SALT_BYTES || iv?.length !== IV_BYTES) return { ok: false, reason: 'damaged' }
  const data = bytesOf(raw.data)
  // Шифротекст порожнього тексту — сама позначка автентичності; коротшим він не буває.
  if (!data || data.length < TAG_BYTES) return { ok: false, reason: 'damaged' }
  return { ok: true, sealed: { version, iterations, salt, iv, data } }
}

/**
 * Розшифровує конверт паролем. На зіпсований файл чи не той пароль винятків не кидає: відповідає причиною.
 * Конверт перевіряється раніше за пароль: зіпсований чи новіший файл дає `damaged` чи `newer` одразу,
 * з будь-яким паролем і без повільного виведення ключа.
 * Пароль тут не перевіряється на довжину: правила для нових паролів можуть змінитися, а старі файли мають відкриватися.
 * Проміс відхиляється, лише коли немає самого WebCrypto: сторінку відкрито не через HTTPS.
 */
export async function decryptText(envelopeText: string, password: string): Promise<DecryptResult> {
  const envelope = readEnvelope(envelopeText)
  if (!envelope.ok) return envelope
  const { version, iterations, salt, iv, data } = envelope.sealed
  // Порожнім паролем файл не шифрується ніколи: ключ із нього можна й не виводити.
  if (typeof password !== 'string' || password.length === 0) return { ok: false, reason: 'password' }
  const key = await deriveKey(password, salt, iterations, 'decrypt')
  let opened: ArrayBuffer
  try {
    // Заголовок береться з файлу: саме той, який там записано, і має підтвердити позначка автентичності.
    opened = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: headerBytes(version, iterations), tagLength: TAG_BYTES * 8 },
      key,
      data,
    )
  } catch {
    // Позначка автентичності не зійшлася: не той пароль, або шифротекст, сіль, вектор чи заголовок змінено.
    return { ok: false, reason: 'password' }
  }
  try {
    return { ok: true, text: decoder.decode(opened) }
  } catch {
    // Розшифровано, але це не текст UTF-8: файл зробила не ця програма.
    return { ok: false, reason: 'damaged' }
  }
}
