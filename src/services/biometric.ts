import { checkAssertion, creationOptions, newChallenge, requestOptions, toBase64Url, userHandle, type BiometricKey } from '../lib/biometric'

/**
 * Звернення до телефона по відбиток, обличчя чи код екрана (WebAuthn, вбудований автентифікатор).
 * Мережі для цього не треба: і ключ, і перевірка — у самому телефоні.
 *
 * Обидві дії звертаються до телефона одразу, без жодного очікування перед цим: Safari показує запит
 * лише у відповідь на дотик, а очікування цей дотик «з'їдає». Тому все потрібне сюди передають готовим,
 * а викликають ці функції просто з обробника натискання.
 */

export type BiometricSupport = 'available' | 'unavailable'

/** Чи вміє цей телефон перевіряти власника для застосунку. Блокування екрана на телефоні має бути ввімкнено. */
export async function biometricSupport(): Promise<BiometricSupport> {
  try {
    if (typeof PublicKeyCredential === 'undefined' || typeof navigator === 'undefined' || !navigator.credentials) return 'unavailable'
    return (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()) ? 'available' : 'unavailable'
  } catch {
    return 'unavailable'
  }
}

export type BiometricFailure =
  /** Телефон чи браузер цього не вміє. */
  | 'unsupported'
  /** Телефон не підтвердив: власник скасував, відбиток не підійшов, час вийшов або ключа вже немає. */
  | 'refused'
  /** Телефон відповів, але відповідь не підтверджує власника. */
  | 'invalid'

export type CreateResult = { ok: true; key: BiometricKey } | { ok: false; reason: BiometricFailure }
export type ConfirmResult = { ok: true } | { ok: false; reason: BiometricFailure }

const failed = <R extends BiometricFailure>(reason: R) => ({ ok: false as const, reason })

function container(): CredentialsContainer | null {
  if (typeof PublicKeyCredential === 'undefined' || typeof navigator === 'undefined') return null
  return navigator.credentials ?? null
}

/** Байти з відповіді телефона; `null`, якщо це не буфер або він порожній. */
function bufferOf(value: unknown): Uint8Array | null {
  if (value instanceof ArrayBuffer) return value.byteLength > 0 ? new Uint8Array(value) : null
  if (ArrayBuffer.isView(value)) return value.byteLength > 0 ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : null
  return null
}

/**
 * Просить телефон створити ключ для застосунку. Телефон перед цим сам перевіряє власника.
 * Створений ключ ще нічого не вмикає: спершу його перевіряють пробним входом (`confirmWithBiometric`).
 */
export function createBiometricKey(input: { deviceId: string | null; name: string; signal?: AbortSignal }): Promise<CreateResult> {
  const credentials = container()
  if (!credentials) return Promise.resolve(failed('unsupported'))
  let pending: Promise<Credential | null>
  try {
    const publicKey = creationOptions({ challenge: newChallenge(), userId: userHandle(input.deviceId), name: input.name })
    pending = credentials.create({ publicKey, signal: input.signal })
  } catch {
    return Promise.resolve(failed('refused'))
  }
  return pending.then(
    (credential): CreateResult => {
      const id = bufferOf((credential as { rawId?: unknown } | null)?.rawId)
      if (!id) return failed('invalid')
      return { ok: true, key: { version: 1, id: toBase64Url(id), createdAt: new Date().toISOString() } }
    },
    () => failed('refused'),
  )
}

/** Просить телефон підтвердити власника відомим ключем: відбитком, обличчям або кодом екрана. */
export function confirmWithBiometric(key: BiometricKey, signal?: AbortSignal): Promise<ConfirmResult> {
  const credentials = container()
  if (!credentials) return Promise.resolve(failed('unsupported'))
  const challenge = newChallenge()
  const publicKey = requestOptions({ challenge, keyId: key.id })
  if (!publicKey) return Promise.resolve(failed('invalid'))
  let pending: Promise<Credential | null>
  try {
    pending = credentials.get({ publicKey, signal })
  } catch {
    return Promise.resolve(failed('refused'))
  }
  return pending.then(
    (credential): ConfirmResult => {
      const response = (credential as { response?: { authenticatorData?: unknown; clientDataJSON?: unknown } } | null)?.response
      const authenticatorData = bufferOf(response?.authenticatorData)
      const clientDataJSON = bufferOf(response?.clientDataJSON)
      if (!authenticatorData || !clientDataJSON) return failed('invalid')
      return checkAssertion({ authenticatorData, clientDataJSON }, challenge).ok ? { ok: true } : failed('invalid')
    },
    () => failed('refused'),
  )
}
