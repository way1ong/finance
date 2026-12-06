import { afterEach, describe, expect, it, vi } from 'vitest'
import { fromBase64Url, isBiometricKey, toBase64Url, type BiometricKey } from '../lib/biometric'
import { biometricSupport, confirmWithBiometric, createBiometricKey } from './biometric'

const KEY: BiometricKey = { version: 1, id: toBase64Url(new Uint8Array([9, 8, 7, 6])), createdAt: '2026-12-06T09:00:00.000Z' }

type Options = { publicKey: PublicKeyCredentialCreationOptions & PublicKeyCredentialRequestOptions; signal?: AbortSignal }

/** Телефон, що перевіряє власника: відповідає на запит із потрібними прапорцями. */
function phone(options: { verified?: boolean; available?: boolean; answerTo?: Uint8Array } = {}) {
  const create = vi.fn(async (_request: Options) => ({ rawId: new Uint8Array([1, 2, 3, 4, 5]).buffer }) as unknown as Credential)
  const get = vi.fn(async (request: Options) => {
    const data = new Uint8Array(37)
    data[32] = options.verified === false ? 0x01 : 0x05
    const challenge = options.answerTo ?? new Uint8Array(request.publicKey.challenge as Uint8Array)
    const client = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.get', challenge: toBase64Url(challenge), origin: 'https://finance.example' }))
    return { response: { authenticatorData: data.buffer, clientDataJSON: client.buffer } } as unknown as Credential
  })
  vi.stubGlobal('PublicKeyCredential', { isUserVerifyingPlatformAuthenticatorAvailable: async () => options.available !== false })
  vi.stubGlobal('navigator', { credentials: { create, get } })
  return { create, get }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('чи вміє телефон', () => {
  it('так, коли в телефоні є чим перевірити власника', async () => {
    phone()
    expect(await biometricSupport()).toBe('available')
  })

  it('ні, коли блокування екрана вимкнено або браузер цього не знає', async () => {
    phone({ available: false })
    expect(await biometricSupport()).toBe('unavailable')
    vi.unstubAllGlobals()
    vi.stubGlobal('PublicKeyCredential', undefined)
    expect(await biometricSupport()).toBe('unavailable')
    vi.stubGlobal('PublicKeyCredential', {
      isUserVerifyingPlatformAuthenticatorAvailable: async () => {
        throw new Error('boom')
      },
    })
    vi.stubGlobal('navigator', { credentials: {} })
    expect(await biometricSupport()).toBe('unavailable')
    vi.stubGlobal('navigator', {})
    expect(await biometricSupport()).toBe('unavailable')
  })
})

describe('створення ключа', () => {
  it('телефон кличуть одразу, а номер ключа повертається як запис', async () => {
    const { create } = phone()
    const pending = createBiometricKey({ deviceId: 'device-a', name: 'Finance' })
    // До звернення до телефона не було жодного очікування: інакше Safari не показав би запит.
    expect(create).toHaveBeenCalledTimes(1)
    const result = await pending
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(isBiometricKey(result.key)).toBe(true)
    expect([...fromBase64Url(result.key.id)!]).toEqual([1, 2, 3, 4, 5])
    expect(Number.isNaN(Date.parse(result.key.createdAt))).toBe(false)

    const { publicKey } = create.mock.calls[0]![0]
    expect(publicKey.rp.name).toBe('Finance')
    expect(new TextDecoder().decode(publicKey.user.id as Uint8Array)).toBe('device-a')
    expect(publicKey.authenticatorSelection?.userVerification).toBe('required')
    expect(publicKey.authenticatorSelection?.authenticatorAttachment).toBe('platform')
  })

  it('відмова телефона — не помилка застосунку', async () => {
    const { create } = phone()
    create.mockRejectedValueOnce(new DOMException('cancelled', 'NotAllowedError'))
    expect(await createBiometricKey({ deviceId: null, name: 'Finance' })).toEqual({ ok: false, reason: 'refused' })
    create.mockImplementationOnce(() => {
      throw new TypeError('bad options')
    })
    expect(await createBiometricKey({ deviceId: null, name: 'Finance' })).toEqual({ ok: false, reason: 'refused' })
  })

  it('порожня відповідь ключем не вважається', async () => {
    const { create } = phone()
    create.mockResolvedValueOnce(null as unknown as Credential)
    expect(await createBiometricKey({ deviceId: null, name: 'Finance' })).toEqual({ ok: false, reason: 'invalid' })
    create.mockResolvedValueOnce({ rawId: new ArrayBuffer(0) } as unknown as Credential)
    expect(await createBiometricKey({ deviceId: null, name: 'Finance' })).toEqual({ ok: false, reason: 'invalid' })
  })

  it('без підтримки в браузері телефон не кличуть', async () => {
    vi.stubGlobal('PublicKeyCredential', undefined)
    expect(await createBiometricKey({ deviceId: null, name: 'Finance' })).toEqual({ ok: false, reason: 'unsupported' })
  })
})

describe('перевірка ключем', () => {
  it('телефон кличуть одразу й питають саме цей ключ', async () => {
    const { get } = phone()
    const pending = confirmWithBiometric(KEY)
    expect(get).toHaveBeenCalledTimes(1)
    expect(await pending).toEqual({ ok: true })
    const { publicKey } = get.mock.calls[0]![0]
    expect([...(publicKey.allowCredentials![0]!.id as Uint8Array)]).toEqual([9, 8, 7, 6])
    expect(publicKey.userVerification).toBe('required')
    expect(publicKey.challenge).toHaveLength(32)
  })

  it('кожна перевірка має власний запит', async () => {
    const { get } = phone()
    await confirmWithBiometric(KEY)
    await confirmWithBiometric(KEY)
    const [first, second] = get.mock.calls.map((call) => toBase64Url(call[0].publicKey.challenge as Uint8Array))
    expect(first).not.toBe(second)
  })

  it('сигнал скасування доходить до телефона', async () => {
    const { get } = phone()
    const abort = new AbortController()
    await confirmWithBiometric(KEY, abort.signal)
    expect(get.mock.calls[0]![0].signal).toBe(abort.signal)
  })

  it('без перевірки власника відповідь не годиться', async () => {
    phone({ verified: false })
    expect(await confirmWithBiometric(KEY)).toEqual({ ok: false, reason: 'invalid' })
  })

  it('відповідь на чужий запит не годиться', async () => {
    phone({ answerTo: new Uint8Array(32).fill(1) })
    expect(await confirmWithBiometric(KEY)).toEqual({ ok: false, reason: 'invalid' })
  })

  it('скасовано, відбиток не підійшов або ключа вже немає — відмова', async () => {
    const { get } = phone()
    get.mockRejectedValueOnce(new DOMException('not allowed', 'NotAllowedError'))
    expect(await confirmWithBiometric(KEY)).toEqual({ ok: false, reason: 'refused' })
    get.mockImplementationOnce(() => {
      throw new DOMException('not focused', 'NotAllowedError')
    })
    expect(await confirmWithBiometric(KEY)).toEqual({ ok: false, reason: 'refused' })
    get.mockResolvedValueOnce(null as unknown as Credential)
    expect(await confirmWithBiometric(KEY)).toEqual({ ok: false, reason: 'invalid' })
  })

  it('зіпсований запис ключа до телефона не доходить', async () => {
    const { get } = phone()
    expect(await confirmWithBiometric({ ...KEY, id: 'AQ==' })).toEqual({ ok: false, reason: 'invalid' })
    expect(get).not.toHaveBeenCalled()
  })

  it('без підтримки в браузері телефон не кличуть', async () => {
    vi.stubGlobal('PublicKeyCredential', undefined)
    expect(await confirmWithBiometric(KEY)).toEqual({ ok: false, reason: 'unsupported' })
  })
})
