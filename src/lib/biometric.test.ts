import { describe, expect, it } from 'vitest'
import {
  BIOMETRIC_TIMEOUT_MS,
  CHALLENGE_BYTES,
  checkAssertion,
  creationOptions,
  fromBase64Url,
  isBiometricKey,
  lockWays,
  newChallenge,
  requestOptions,
  toBase64Url,
  userHandle,
  type PhoneCheck,
} from './biometric'

const bytes = (...values: number[]) => new Uint8Array(values)
const text = (value: string) => new TextEncoder().encode(value)

/** Відповідь телефона: геш адреси, прапорці, лічильник — і опис запиту, на який він відповів. */
function answer(options: { flags?: number; challenge?: Uint8Array; type?: string; client?: string; dataLength?: number } = {}) {
  const challenge = options.challenge ?? CHALLENGE
  const data = new Uint8Array(options.dataLength ?? 37)
  if (data.length > 32) data[32] = options.flags ?? 0x05
  const client = options.client ?? JSON.stringify({ type: options.type ?? 'webauthn.get', challenge: toBase64Url(challenge), origin: 'https://finance.example' })
  return { authenticatorData: data, clientDataJSON: text(client) }
}

const CHALLENGE = new Uint8Array(CHALLENGE_BYTES).map((_, i) => i * 7 + 3)

describe('base64url', () => {
  it('записує без доповнення й без «+» та «/» і читає назад', () => {
    expect(toBase64Url(bytes(0xfb, 0xff))).toBe('-_8')
    expect(toBase64Url(bytes(0xfb, 0xff, 0xfe))).toBe('-__-')
    expect(toBase64Url(bytes(1))).toBe('AQ')
    for (const sample of [bytes(1), bytes(1, 2), bytes(1, 2, 3), bytes(0xfb, 0xff, 0xfe, 0x00), CHALLENGE]) {
      expect([...fromBase64Url(toBase64Url(sample))!]).toEqual([...sample])
    }
  })

  it('відхиляє те, що не є base64url', () => {
    expect(fromBase64Url('')).toBeNull()
    expect(fromBase64Url('A')).toBeNull()
    expect(fromBase64Url('AQ==')).toBeNull()
    expect(fromBase64Url('A+/A')).toBeNull()
    expect(fromBase64Url('так')).toBeNull()
    expect(fromBase64Url(undefined as unknown as string)).toBeNull()
  })
})

describe('запис ключа', () => {
  const key = { version: 1, id: 'AQIDBA', createdAt: '2026-12-06T09:00:00.000Z' }

  it('впізнає ключ і не зважає на зайві поля', () => {
    expect(isBiometricKey(key)).toBe(true)
    expect(isBiometricKey({ ...key, extra: true })).toBe(true)
  })

  it('відхиляє зіпсований запис', () => {
    expect(isBiometricKey(null)).toBe(false)
    expect(isBiometricKey('AQIDBA')).toBe(false)
    expect(isBiometricKey({ ...key, version: 2 })).toBe(false)
    expect(isBiometricKey({ ...key, id: '' })).toBe(false)
    expect(isBiometricKey({ ...key, id: 'AQ==' })).toBe(false)
    expect(isBiometricKey({ ...key, id: 7 })).toBe(false)
    expect(isBiometricKey({ ...key, createdAt: undefined })).toBe(false)
    // Номер ключа, довший за дозволений, телефон усе одно не прийме.
    expect(isBiometricKey({ ...key, id: toBase64Url(new Uint8Array(1024)) })).toBe(false)
    expect(isBiometricKey({ ...key, id: toBase64Url(new Uint8Array(1023)) })).toBe(true)
  })
})

describe('запити до телефона', () => {
  it('запит перевірки щоразу інший і потрібної довжини', () => {
    const first = newChallenge()
    const second = newChallenge()
    expect(first).toHaveLength(CHALLENGE_BYTES)
    expect(toBase64Url(first)).not.toBe(toBase64Url(second))
    expect([...newChallenge((buffer) => buffer.fill(9))]).toEqual(new Array(CHALLENGE_BYTES).fill(9))
  })

  it('позначка користувача стала для телефона й не довша за дозволену', () => {
    expect([...userHandle('device-a')]).toEqual([...text('device-a')])
    expect([...userHandle('device-a')]).toEqual([...userHandle('device-a')])
    expect(userHandle('д'.repeat(100))).toHaveLength(64)
    // Номера пристрою ще немає: випадкові байти.
    expect(userHandle(null)).toHaveLength(16)
    expect(userHandle('')).toHaveLength(16)
    expect([...userHandle(null, (buffer) => buffer.fill(4))]).toEqual(new Array(16).fill(4))
  })

  it('ключ створює сам телефон і лише після перевірки власника', () => {
    const options = creationOptions({ challenge: CHALLENGE, userId: userHandle('device-a'), name: 'Finance' })
    expect(options.challenge).toBe(CHALLENGE)
    expect(options.rp).toEqual({ name: 'Finance' })
    expect(options.user.name).toBe('Finance')
    expect(options.user.displayName).toBe('Finance')
    expect(options.authenticatorSelection).toEqual({
      authenticatorAttachment: 'platform',
      userVerification: 'required',
      residentKey: 'discouraged',
      requireResidentKey: false,
    })
    expect(options.attestation).toBe('none')
    expect(options.timeout).toBe(BIOMETRIC_TIMEOUT_MS)
    expect(options.pubKeyCredParams.map((param) => param.alg)).toEqual([-7, -257])
    // Адресу застосунку телефон підставляє сам.
    expect(options.rp).not.toHaveProperty('id')
  })

  it('перевірка питає саме цей ключ, сам телефон і з перевіркою власника', () => {
    const options = requestOptions({ challenge: CHALLENGE, keyId: 'AQIDBA' })!
    expect(options.challenge).toBe(CHALLENGE)
    expect(options.userVerification).toBe('required')
    expect(options.allowCredentials).toHaveLength(1)
    const [allowed] = options.allowCredentials!
    expect(allowed!.type).toBe('public-key')
    expect(allowed!.transports).toEqual(['internal'])
    expect([...(allowed!.id as Uint8Array)]).toEqual([1, 2, 3, 4])
    expect(options).not.toHaveProperty('rpId')
  })

  it('зіпсований номер ключа запиту не дає', () => {
    expect(requestOptions({ challenge: CHALLENGE, keyId: '' })).toBeNull()
    expect(requestOptions({ challenge: CHALLENGE, keyId: 'AQ==' })).toBeNull()
    expect(requestOptions({ challenge: CHALLENGE, keyId: toBase64Url(new Uint8Array(1024)) })).toBeNull()
  })
})

describe('відповідь телефона', () => {
  it('приймає відповідь на наш запит, коли власника перевірено', () => {
    expect(checkAssertion(answer(), CHALLENGE)).toEqual({ ok: true })
    // Інші прапорці (резервна копія ключа, додаткові дані) не заважають.
    expect(checkAssertion(answer({ flags: 0x1d }), CHALLENGE)).toEqual({ ok: true })
  })

  it('приймає й ArrayBuffer, і частину більшого буфера', () => {
    const { authenticatorData, clientDataJSON } = answer()
    expect(checkAssertion({ authenticatorData: authenticatorData.buffer, clientDataJSON: clientDataJSON.buffer as ArrayBuffer }, CHALLENGE)).toEqual({
      ok: true,
    })
    const padded = new Uint8Array(authenticatorData.length + 8)
    padded.set(authenticatorData, 4)
    expect(checkAssertion({ authenticatorData: padded.subarray(4, 4 + authenticatorData.length), clientDataJSON }, CHALLENGE)).toEqual({ ok: true })
  })

  it('без перевірки власника не пускає', () => {
    expect(checkAssertion(answer({ flags: 0x01 }), CHALLENGE)).toEqual({ ok: false, reason: 'verification' })
    expect(checkAssertion(answer({ flags: 0x04 }), CHALLENGE)).toEqual({ ok: false, reason: 'presence' })
    expect(checkAssertion(answer({ flags: 0x00 }), CHALLENGE)).toEqual({ ok: false, reason: 'presence' })
  })

  it('відповідь на інший запит не годиться', () => {
    const other = new Uint8Array(CHALLENGE)
    other[0]! ^= 1
    expect(checkAssertion(answer({ challenge: other }), CHALLENGE)).toEqual({ ok: false, reason: 'challenge' })
    expect(checkAssertion(answer({ client: JSON.stringify({ type: 'webauthn.get' }) }), CHALLENGE)).toEqual({ ok: false, reason: 'challenge' })
    // Запит із доповненням «=» — це вже не той самий рядок.
    const padded = JSON.stringify({ type: 'webauthn.get', challenge: toBase64Url(CHALLENGE) + '=' })
    expect(checkAssertion(answer({ client: padded }), CHALLENGE)).toEqual({ ok: false, reason: 'challenge' })
  })

  it('відповідь на створення ключа — не перевірка', () => {
    expect(checkAssertion(answer({ type: 'webauthn.create' }), CHALLENGE)).toEqual({ ok: false, reason: 'type' })
  })

  it('те, що не розбирається, відхиляється', () => {
    expect(checkAssertion(answer({ client: 'не JSON' }), CHALLENGE)).toEqual({ ok: false, reason: 'malformed' })
    expect(checkAssertion(answer({ client: 'null' }), CHALLENGE)).toEqual({ ok: false, reason: 'malformed' })
    expect(checkAssertion(answer({ client: '"webauthn.get"' }), CHALLENGE)).toEqual({ ok: false, reason: 'malformed' })
    expect(checkAssertion(answer({ dataLength: 36 }), CHALLENGE)).toEqual({ ok: false, reason: 'malformed' })
    expect(checkAssertion(answer({ dataLength: 0 }), CHALLENGE)).toEqual({ ok: false, reason: 'malformed' })
    const broken = { authenticatorData: answer().authenticatorData, clientDataJSON: new Uint8Array([0xff, 0xfe]) }
    expect(checkAssertion(broken, CHALLENGE)).toEqual({ ok: false, reason: 'malformed' })
  })
})

describe('що пропонує екран входу', () => {
  const PIN = { pin: true, biometric: false }
  const FINGER = { pin: false, biometric: true }
  const BOTH = { pin: true, biometric: true }
  const PHONES: PhoneCheck[] = ['checking', 'available', 'unavailable']

  it('кнопка відбитка є, коли вхід за відбитком увімкнено й телефон може перевіряти', () => {
    expect(lockWays(FINGER, 'available', false).phoneButton).toBe(true)
    expect(lockWays(BOTH, 'available', false).phoneButton).toBe(true)
    // Доки телефон не відповів, кнопка вже є: чекати на неї не доводиться.
    expect(lockWays(FINGER, 'checking', false).phoneButton).toBe(true)
    expect(lockWays(BOTH, 'unavailable', false).phoneButton).toBe(false)
    for (const phone of PHONES) expect(lockWays(PIN, phone, true).phoneButton).toBe(false)
  })

  it('без перевірки відкривається лише вхід за самим відбитком, і лише коли телефонові нічим перевіряти', () => {
    expect(lockWays(FINGER, 'unavailable', false).open).toBe(true)
    expect(lockWays(FINGER, 'unavailable', true).open).toBe(true)
    expect(lockWays(FINGER, 'available', true).open).toBe(false)
    // Телефон мовчить — це ще не «нічим перевіряти»: замок лишається.
    expect(lockWays(FINGER, 'checking', false).open).toBe(false)
    expect(lockWays(FINGER, 'checking', true).open).toBe(false)
  })

  it('PIN не відкривається сам ніколи', () => {
    for (const lock of [PIN, BOTH]) {
      for (const phone of PHONES) {
        for (const waited of [false, true]) expect(lockWays(lock, phone, waited).open).toBe(false)
      }
    }
  })

  it('«Не вдається увійти?» веде до телефона, якщо той може підтвердити власника', () => {
    for (const lock of [PIN, FINGER, BOTH]) {
      expect(lockWays(lock, 'available', false).help).toBe('phone')
      expect(lockWays(lock, 'available', true).help).toBe('phone')
    }
  })

  it('стирання даних — лише коли телефон підтвердити не може або не відповідає', () => {
    for (const lock of [PIN, FINGER, BOTH]) {
      expect(lockWays(lock, 'unavailable', false).help).toBe('erase')
      // Доки телефон не відповів, посилання чекає: стирання не пропонують передчасно.
      expect(lockWays(lock, 'checking', false).help).toBe('wait')
      expect(lockWays(lock, 'checking', true).help).toBe('erase')
    }
  })
})
