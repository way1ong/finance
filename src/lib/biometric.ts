import { base64ToBytes, bytesToBase64, randomBytes, type RandomSource } from './secretBox'

/**
 * Вхід за відбитком чи обличчям. Перевірку робить сам телефон — тим самим відбитком, обличчям або
 * кодом екрана, якими його розблоковують, — а застосунок лише просить її й дивиться на відповідь.
 * Для цього телефон створює ключ для адреси застосунку (WebAuthn, вбудований автентифікатор).
 * Ключ лежить у телефоні: застосунок знає тільки його номер.
 *
 * Як і PIN, це завіса від того, хто взяв до рук розблокований телефон: даних у сховищі вона не шифрує.
 * Тому підпис відповіді не перевіряється: підробити відповідь може лише той, хто вже виконує код
 * на сторінці, а йому й так видно все сховище. Перевіряється, що телефон відповів саме на цей запит
 * і що власника справді перевірено.
 */

type Bytes = Uint8Array<ArrayBuffer>

/** Довжина випадкового запиту, на який відповідає телефон. */
export const CHALLENGE_BYTES = 32
/** Скільки телефон чекає на відбиток, перш ніж відмовити. */
export const BIOMETRIC_TIMEOUT_MS = 120_000
/** Найдовший номер ключа й найдовша позначка користувача, які дозволяє WebAuthn. */
const KEY_ID_MAX_BYTES = 1023
const USER_HANDLE_MAX_BYTES = 64

/** Запис у локальних налаштуваннях: вхід за відбитком увімкнено, поки він є. */
export interface BiometricKey {
  version: 1
  /** Номер ключа, який створив телефон: base64url без доповнення. */
  id: string
  /** ISO 8601 UTC. */
  createdAt: string
}

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/

/** base64url без доповнення: так номер ключа й запит записує сам WebAuthn. */
export function toBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Байти з base64url; `null`, якщо це не base64url або рядок порожній. */
export function fromBase64Url(text: string): Bytes | null {
  if (typeof text !== 'string' || !BASE64URL_RE.test(text) || text.length % 4 === 1) return null
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4)
  return base64ToBytes(padded)
}

/** Чи значення з бази — ключ входу за відбитком. */
export function isBiometricKey(value: unknown): value is BiometricKey {
  if (typeof value !== 'object' || value === null) return false
  const { version, id, createdAt } = value as Partial<Record<keyof BiometricKey, unknown>>
  if (version !== 1 || typeof id !== 'string' || typeof createdAt !== 'string') return false
  const bytes = fromBase64Url(id)
  return bytes !== null && bytes.length > 0 && bytes.length <= KEY_ID_MAX_BYTES
}

/** Випадковий запит для однієї перевірки. `random` — лише для тестів. */
export function newChallenge(random?: RandomSource): Bytes {
  return randomBytes(CHALLENGE_BYTES, random)
}

/**
 * Позначка, під якою телефон зберігає ключ. Вона стала для телефона: новий ключ заступає старий,
 * і в списку паролів телефона ключі застосунку не множаться. Особистих даних у ній немає:
 * це випадковий номер пристрою, а якщо його ще немає — випадкові байти.
 */
export function userHandle(deviceId: string | null, random?: RandomSource): Bytes {
  const bytes = deviceId ? new TextEncoder().encode(deviceId) : new Uint8Array(0)
  if (bytes.length === 0) return randomBytes(16, random)
  return new Uint8Array(bytes.subarray(0, USER_HANDLE_MAX_BYTES))
}

/**
 * Запит на створення ключа. Ключ створює сам телефон (`platform`), а не флешка чи інший пристрій,
 * і перед цим обов'язково перевіряє власника. Адреси застосунку тут немає: телефон бере її сам.
 */
export function creationOptions(input: { challenge: Bytes; userId: Bytes; name: string }): PublicKeyCredentialCreationOptions {
  return {
    challenge: input.challenge,
    rp: { name: input.name },
    user: { id: input.userId, name: input.name, displayName: input.name },
    pubKeyCredParams: [
      { type: 'public-key', alg: -7 },
      { type: 'public-key', alg: -257 },
    ],
    authenticatorSelection: {
      authenticatorAttachment: 'platform',
      userVerification: 'required',
      // Ключ потрібен лише на цьому телефоні: де телефон дає вибір, він не синхронізується з обліковим записом.
      residentKey: 'discouraged',
      requireResidentKey: false,
    },
    attestation: 'none',
    timeout: BIOMETRIC_TIMEOUT_MS,
  }
}

/** Запит на перевірку відомим ключем; `null`, якщо номер ключа зіпсований. */
export function requestOptions(input: { challenge: Bytes; keyId: string }): PublicKeyCredentialRequestOptions | null {
  const id = fromBase64Url(input.keyId)
  if (!id || id.length === 0 || id.length > KEY_ID_MAX_BYTES) return null
  return {
    challenge: input.challenge,
    // `internal`: питати сам телефон, без пропозицій узяти інший пристрій.
    allowCredentials: [{ type: 'public-key', id, transports: ['internal'] }],
    userVerification: 'required',
    timeout: BIOMETRIC_TIMEOUT_MS,
  }
}

/** Прапорці у відповіді телефона: власник поруч і власника перевірено. */
const FLAG_PRESENT = 0x01
const FLAG_VERIFIED = 0x04
/** Геш адреси (32 байти), прапорці (1) і лічильник (4). */
const AUTHENTICATOR_DATA_MIN = 37
const FLAGS_AT = 32

export type CheckFailure =
  /** Відповідь не розбирається. */
  | 'malformed'
  /** Це відповідь не на запит перевірки. */
  | 'type'
  /** Це відповідь на інший запит. */
  | 'challenge'
  /** Телефон не підтвердив, що власник поруч. */
  | 'presence'
  /** Телефон не перевірив власника відбитком, обличчям чи кодом екрана. */
  | 'verification'

export type CheckResult = { ok: true } | { ok: false; reason: CheckFailure }

const fail = (reason: CheckFailure): CheckResult => ({ ok: false, reason })

const toBytes = (data: ArrayBuffer | ArrayBufferView): Uint8Array =>
  data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)

/**
 * Чи відповідь телефона підтверджує власника: це відповідь на перевірку (`webauthn.get`) саме з нашим
 * запитом, і телефон позначив, що власник поруч і його перевірено.
 */
export function checkAssertion(
  response: { authenticatorData: ArrayBuffer | ArrayBufferView; clientDataJSON: ArrayBuffer | ArrayBufferView },
  challenge: Uint8Array,
): CheckResult {
  let client: unknown
  try {
    client = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(toBytes(response.clientDataJSON)))
  } catch {
    return fail('malformed')
  }
  if (typeof client !== 'object' || client === null) return fail('malformed')
  const { type, challenge: answered } = client as { type?: unknown; challenge?: unknown }
  if (type !== 'webauthn.get') return fail('type')
  if (typeof answered !== 'string' || answered !== toBase64Url(challenge)) return fail('challenge')

  const data = toBytes(response.authenticatorData)
  if (data.length < AUTHENTICATOR_DATA_MIN) return fail('malformed')
  const flags = data[FLAGS_AT]!
  if ((flags & FLAG_PRESENT) === 0) return fail('presence')
  if ((flags & FLAG_VERIFIED) === 0) return fail('verification')
  return { ok: true }
}

/** Чи вміє телефон перевіряти власника для застосунку: ще з'ясовується, так або ні. */
export type PhoneCheck = 'checking' | 'available' | 'unavailable'

/** Що екран входу пропонує власникові. */
export interface LockWays {
  /** На екрані входу є кнопка відбитка. */
  phoneButton: boolean
  /**
   * Замок тримався лише на перевірці телефона, а телефонові перевіряти нічим: застосунок відкривається
   * кнопкою «Увійти». Зняти блокування екрана може лише той, хто знає його код, а він пройшов би й перевірку.
   */
  open: boolean
  /**
   * Куди веде «Не вдається увійти?»: до підтвердження телефоном, до вікна стирання даних, або треба
   * ще зачекати на відповідь телефона. Стирання — лише коли телефон підтвердити власника не може.
   */
  help: 'phone' | 'erase' | 'wait'
}

/**
 * Правила екрана входу. `waited` — телефон надто довго не відповідає, чи вміє він перевіряти власника:
 * тоді «Не вдається увійти?» перестає чекати, щоб вихід був завжди. Замок від цього сам не відкривається.
 */
export function lockWays(lock: { pin: boolean; biometric: boolean }, phone: PhoneCheck, waited: boolean): LockWays {
  return {
    phoneButton: lock.biometric && phone !== 'unavailable',
    open: lock.biometric && !lock.pin && phone === 'unavailable',
    help: phone === 'available' ? 'phone' : phone === 'checking' && !waited ? 'wait' : 'erase',
  }
}
