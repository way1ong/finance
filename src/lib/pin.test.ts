import { describe, expect, it, vi } from 'vitest'
import {
  FREE_ATTEMPTS,
  NO_ATTEMPTS,
  PIN_ITERATIONS,
  PIN_ITERATIONS_MAX,
  PIN_ITERATIONS_MIN,
  PIN_MAX,
  PIN_MIN,
  RELOCK_SECONDS,
  afterFailure,
  createPinRecord,
  isPinRecord,
  isValidPin,
  lockSeconds,
  rebaseAttempts,
  shouldRelock,
  verifyPin,
  waitSeconds,
  type PinAttempts,
  type PinRecord,
} from './pin'
import { base64ToBytes, bytesToBase64, type RandomSource } from './secretBox'

/** Найменша дозволена кількість ітерацій: тести не чекають на 150 000. */
const FAST = { iterations: PIN_ITERATIONS_MIN }

const T0 = '2026-12-06T10:00:00.000Z'
/** Час через `seconds` секунд після T0; від'ємне число — раніше. */
const at = (seconds: number) => new Date(Date.parse(T0) + seconds * 1000).toISOString()
/** Стан: `failed` невдалих спроб поспіль, остання — о T0. */
const failedAt = (failed: number, lastFailedAt: string | null = T0): PinAttempts => ({ failed, lastFailedAt })

/** Джерело «випадковості» для тестів: байти 0, 1, 2, … підряд. */
function counter(): RandomSource {
  let next = 0
  return (bytes) => {
    for (let i = 0; i < bytes.length; i++) bytes[i] = next++
    return bytes
  }
}

/** Те саме поле base64 з одним зміненим бітом у першому байті. */
function flipped(field: string): string {
  const bytes = base64ToBytes(field)!
  bytes[0] = bytes[0]! ^ 1
  return bytesToBase64(bytes)
}

describe('чи годиться PIN', () => {
  it('від PIN_MIN до PIN_MAX цифр', () => {
    for (const pin of ['1234', '0000', '12345', '987654', '12345678']) expect(isValidPin(pin), pin).toBe(true)
    expect(isValidPin('7'.repeat(PIN_MIN))).toBe(true)
    expect(isValidPin('7'.repeat(PIN_MAX))).toBe(true)
  })

  it('закороткий, задовгий і порожній — ні', () => {
    for (const pin of ['', '1', '123', '123456789', '1'.repeat(100)]) expect(isValidPin(pin), pin).toBe(false)
    expect(isValidPin('7'.repeat(PIN_MIN - 1))).toBe(false)
    expect(isValidPin('7'.repeat(PIN_MAX + 1))).toBe(false)
  })

  it('літери, пробіли, знаки й перенос рядка — ні', () => {
    const pins = ['abcd', '12a4', '12 34', ' 1234', '1234 ', '1234\n', '\n1234', '12.4', '12,34', '-1234', '+1234', '1e10', '0x12', '12-34']
    for (const pin of pins) expect(isValidPin(pin), JSON.stringify(pin)).toBe(false)
  })

  it('цифри інших письмен — ні', () => {
    // Арабсько-індійські, перські, деванагарі, повноширинні, у кружечках.
    for (const pin of ['١٢٣٤', '۱۲۳۴', '१२३४', '１２３４', '①②③④', '12٣٤']) expect(isValidPin(pin), pin).toBe(false)
  })
})

describe('запис PIN', () => {
  it('має версію, сіль 16 байтів, геш 32 байти й кількість ітерацій', async () => {
    const record = await createPinRecord('2580', FAST)
    expect(Object.keys(record).sort()).toEqual(['hash', 'iterations', 'salt', 'version'])
    expect(record.version).toBe(1)
    expect(record.iterations).toBe(PIN_ITERATIONS_MIN)
    expect(base64ToBytes(record.salt)).toHaveLength(16)
    expect(base64ToBytes(record.hash)).toHaveLength(32)
    expect(JSON.stringify(record)).not.toContain('2580')
  })

  it('правильний PIN підходить, інший — ні', async () => {
    const record = await createPinRecord('2580', FAST)
    expect(await verifyPin('2580', record)).toBe(true)
    for (const pin of ['2581', '0852', '258', '25800', '2580 ', ' 2580', '', '٢٥٨٠']) {
      expect(await verifyPin(pin, record), JSON.stringify(pin)).toBe(false)
    }
  })

  it('PIN — рядок цифр, а не число: нулі на початку важать', async () => {
    const record = await createPinRecord('0042', FAST)
    expect(await verifyPin('0042', record)).toBe(true)
    for (const pin of ['42', '042', '00042', '4200']) expect(await verifyPin(pin, record), pin).toBe(false)
  })

  it('той самий PIN двічі дає різні сіль і геш', async () => {
    const first = await createPinRecord('2580', FAST)
    const second = await createPinRecord('2580', FAST)
    expect(first.salt).not.toBe(second.salt)
    expect(first.hash).not.toBe(second.hash)
    expect(await verifyPin('2580', first)).toBe(true)
    expect(await verifyPin('2580', second)).toBe(true)
  })

  it('з підміненим джерелом випадковості запис відомий наперед', async () => {
    // Звірено з `pbkdf2Sync('1234', сіль 0…15, 1000, 32, 'sha256')` із `node:crypto`.
    const known: PinRecord = {
      version: 1,
      salt: 'AAECAwQFBgcICQoLDA0ODw==',
      hash: 'IkDqKiJ1SjxGEDVu+OTXrPJa8qw9LRGGbel6i3gSxSw=',
      iterations: 1000,
    }
    expect(await createPinRecord('1234', { iterations: 1000, random: counter() })).toEqual(known)
    expect(await verifyPin('1234', known)).toBe(true)
    expect(await verifyPin('1235', known)).toBe(false)
  })

  it('без параметрів береться PIN_ITERATIONS', async () => {
    const record = await createPinRecord('2580')
    expect(record.iterations).toBe(PIN_ITERATIONS)
    expect(await verifyPin('2580', record)).toBe(true)
    expect(await verifyPin('2581', record)).toBe(false)
  })

  it('PIN, що не годиться, і кількість ітерацій поза межами — RangeError', async () => {
    for (const pin of ['', '123', '123456789', '12a4', '١٢٣٤']) {
      await expect(createPinRecord(pin, FAST)).rejects.toThrow(RangeError)
    }
    for (const iterations of [PIN_ITERATIONS_MIN - 1, PIN_ITERATIONS_MAX + 1, 0, -1000, 1000.5, Number.NaN]) {
      await expect(createPinRecord('2580', { iterations })).rejects.toThrow(RangeError)
    }
    await expect(createPinRecord('2580', { ...FAST, random: () => new Uint8Array(8) })).rejects.toThrow(RangeError)
    const error: unknown = await createPinRecord('13a79', FAST).catch((reason: unknown) => reason)
    expect(String(error)).not.toContain('13a79')
  })

  it('кількість ітерацій береться із запису', async () => {
    const record = await createPinRecord('2580', { iterations: 2000 })
    expect(record.iterations).toBe(2000)
    expect(await verifyPin('2580', record)).toBe(true)
    expect(await verifyPin('2580', { ...record, iterations: 2001 })).toBe(false)
    expect(await verifyPin('2580', { ...record, iterations: PIN_ITERATIONS_MIN })).toBe(false)
  })

  it('змінені сіль чи геш — не підходить', async () => {
    const record = await createPinRecord('2580', FAST)
    const other = await createPinRecord('2580', FAST)
    expect(await verifyPin('2580', { ...record, salt: flipped(record.salt) })).toBe(false)
    expect(await verifyPin('2580', { ...record, hash: flipped(record.hash) })).toBe(false)
    expect(await verifyPin('2580', { ...record, salt: other.salt })).toBe(false)
    expect(await verifyPin('2580', { ...record, hash: other.hash })).toBe(false)
  })

  it('зіпсований запис не підходить і записом не вважається', async () => {
    const record = await createPinRecord('2580', FAST)
    const zeros = (length: number) => bytesToBase64(new Uint8Array(length))
    const damaged: unknown[] = [
      { ...record, version: 2 },
      { ...record, version: '1' },
      { ...record, version: undefined },
      { ...record, salt: undefined },
      { ...record, hash: undefined },
      { ...record, iterations: undefined },
      { ...record, salt: zeros(15) },
      { ...record, salt: zeros(17) },
      { ...record, salt: '' },
      { ...record, salt: 'це не base64, а сіль' },
      { ...record, salt: record.salt.replace(/=/g, '') },
      { ...record, hash: zeros(31) },
      { ...record, hash: zeros(33) },
      { ...record, hash: `${record.hash}\n` },
      { ...record, hash: 32 },
      { ...record, iterations: PIN_ITERATIONS_MIN - 1 },
      { ...record, iterations: PIN_ITERATIONS_MAX + 1 },
      { ...record, iterations: 0 },
      { ...record, iterations: 1000.5 },
      { ...record, iterations: Number.NaN },
      { ...record, iterations: '1000' },
      {},
      [],
      null,
      undefined,
      'рядок',
      42,
    ]
    for (const value of damaged) {
      expect(isPinRecord(value), JSON.stringify(value)).toBe(false)
      expect(await verifyPin('2580', value as PinRecord), JSON.stringify(value)).toBe(false)
    }
  })

  it('порожній PIN і зіпсований запис не доходять до обчислення гешу', async () => {
    const record = await createPinRecord('2580', FAST)
    const deriveBits = vi.spyOn(crypto.subtle, 'deriveBits')
    try {
      expect(await verifyPin('', record)).toBe(false)
      expect(await verifyPin('2580', { ...record, salt: '' })).toBe(false)
      expect(deriveBits).not.toHaveBeenCalled()
      expect(await verifyPin('2580', record)).toBe(true)
      expect(deriveBits).toHaveBeenCalledTimes(1)
    } finally {
      deriveBits.mockRestore()
    }
  })

  it('isPinRecord упізнає створений запис, також після JSON і з зайвими полями', async () => {
    const record = await createPinRecord('2580', FAST)
    const stored: unknown = JSON.parse(JSON.stringify({ ...record, createdAt: T0 }))
    expect(isPinRecord(record)).toBe(true)
    expect(isPinRecord(stored)).toBe(true)
    expect(isPinRecord({ ...record, iterations: PIN_ITERATIONS_MAX })).toBe(true)
    expect(await verifyPin('2580', stored as PinRecord)).toBe(true)
  })
})

describe('очікування після невдалих спроб', () => {
  it('lockSeconds: перші спроби без очікування, далі 30 с, 60 с, 5 хв і 15 хв', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 100].map(lockSeconds)).toEqual([0, 0, 0, 0, 0, 30, 60, 300, 900, 900, 900])
    expect(lockSeconds(FREE_ATTEMPTS - 1)).toBe(0)
    expect(lockSeconds(FREE_ATTEMPTS)).toBe(30)
  })

  it('lockSeconds: не число й від\'ємне — як нуль спроб, дріб округлюється вниз', () => {
    expect(lockSeconds(Number.NaN)).toBe(0)
    expect(lockSeconds(-1)).toBe(0)
    expect(lockSeconds(4.9)).toBe(0)
    expect(lockSeconds(5.9)).toBe(30)
    expect(lockSeconds(Number.POSITIVE_INFINITY)).toBe(900)
  })

  it('перші спроби: чекати не треба', () => {
    expect(NO_ATTEMPTS).toEqual({ failed: 0, lastFailedAt: null })
    expect(waitSeconds(NO_ATTEMPTS, T0)).toBe(0)
    for (let failed = 1; failed < FREE_ATTEMPTS; failed++) expect(waitSeconds(failedAt(failed), T0)).toBe(0)
  })

  it('після п\'ятої невдалої спроби — 30 секунд, і відлік іде вниз', () => {
    const attempts = failedAt(5)
    expect(waitSeconds(attempts, at(0))).toBe(30)
    expect(waitSeconds(attempts, at(1))).toBe(29)
    expect(waitSeconds(attempts, at(29))).toBe(1)
    expect(waitSeconds(attempts, at(30))).toBe(0)
    expect(waitSeconds(attempts, at(31))).toBe(0)
    expect(waitSeconds(attempts, at(86_400))).toBe(0)
  })

  it('неповна секунда округлюється вгору: нуль — лише коли строк минув', () => {
    const attempts = failedAt(5)
    expect(waitSeconds(attempts, at(0.001))).toBe(30)
    expect(waitSeconds(attempts, at(0.5))).toBe(30)
    expect(waitSeconds(attempts, at(29.001))).toBe(1)
    expect(waitSeconds(attempts, at(29.999))).toBe(1)
  })

  it('далі строк росте: хвилина, п\'ять хвилин, п\'ятнадцять', () => {
    expect(waitSeconds(failedAt(6), at(0))).toBe(60)
    expect(waitSeconds(failedAt(6), at(59))).toBe(1)
    expect(waitSeconds(failedAt(6), at(60))).toBe(0)
    expect(waitSeconds(failedAt(7), at(10))).toBe(290)
    expect(waitSeconds(failedAt(7), at(300))).toBe(0)
    expect(waitSeconds(failedAt(8), at(0))).toBe(900)
    expect(waitSeconds(failedAt(50), at(899))).toBe(1)
    expect(waitSeconds(failedAt(50), at(900))).toBe(0)
  })

  it('годинник, переведений назад, не знімає очікування: повний строк від now', () => {
    expect(waitSeconds(failedAt(5), at(-1))).toBe(30)
    // Повний строк, а не доба й 30 секунд.
    expect(waitSeconds(failedAt(5), at(-86_400))).toBe(30)
    expect(waitSeconds(failedAt(8), at(-0.001))).toBe(900)
    // Доки очікування немає, переведений годинник нічого не змінює.
    expect(waitSeconds(failedAt(4), at(-86_400))).toBe(0)
  })

  it('часу останньої спроби немає або він не розбирається — повний строк', () => {
    expect(waitSeconds(failedAt(5, null), T0)).toBe(30)
    expect(waitSeconds(failedAt(6, 'вчора'), T0)).toBe(60)
    expect(waitSeconds(failedAt(7), 'зараз')).toBe(300)
  })

  it('час із часовим поясом — та сама мить', () => {
    // 12:00 за Києвом узимку — це 10:00 UTC.
    expect(waitSeconds(failedAt(5, '2026-12-06T12:00:00+02:00'), at(10))).toBe(20)
    expect(waitSeconds(failedAt(5), '2026-12-06T11:00:10+01:00')).toBe(20)
  })

  it('afterFailure додає спробу й запам\'ятовує час; попередній стан не змінюється', () => {
    const first = afterFailure(NO_ATTEMPTS, T0)
    const second = afterFailure(first, at(5))
    expect(first).toEqual({ failed: 1, lastFailedAt: T0 })
    expect(second).toEqual({ failed: 2, lastFailedAt: at(5) })
    expect(NO_ATTEMPTS).toEqual({ failed: 0, lastFailedAt: null })
  })

  it('afterFailure лагодить зіпсований лічильник', () => {
    expect(afterFailure(failedAt(Number.NaN), T0)).toEqual({ failed: 1, lastFailedAt: T0 })
    expect(afterFailure(failedAt(-3), T0)).toEqual({ failed: 1, lastFailedAt: T0 })
    expect(afterFailure(failedAt(2.7), T0)).toEqual({ failed: 3, lastFailedAt: T0 })
  })

  it('увесь шлях: п\'ять спроб без очікування, далі строк росте до стелі', () => {
    let attempts = NO_ATTEMPTS
    for (let i = 0; i < FREE_ATTEMPTS; i++) {
      expect(waitSeconds(attempts, at(i))).toBe(0)
      attempts = afterFailure(attempts, at(i))
    }
    // П'ята невдала спроба була о T0 + 4 с.
    expect(waitSeconds(attempts, at(4))).toBe(30)
    expect(waitSeconds(attempts, at(34))).toBe(0)
    attempts = afterFailure(attempts, at(34))
    expect(waitSeconds(attempts, at(34))).toBe(60)
    attempts = afterFailure(attempts, at(94))
    expect(waitSeconds(attempts, at(94))).toBe(300)
    attempts = afterFailure(attempts, at(394))
    expect(waitSeconds(attempts, at(394))).toBe(900)
    attempts = afterFailure(attempts, at(1294))
    expect(attempts).toEqual({ failed: 9, lastFailedAt: at(1294) })
    expect(waitSeconds(attempts, at(1294))).toBe(900)
    // Вдала спроба скидає стан.
    expect(waitSeconds(NO_ATTEMPTS, at(1295))).toBe(0)
  })

  it('rebaseAttempts: годинник перевели назад — строк відлічується від now і далі зменшується', () => {
    // Остання спроба о T0, а годинник тепер показує на годину менше.
    const attempts = failedAt(6)
    const now = at(-3600)
    // Без перенесення відлік стоїть на місці.
    expect(waitSeconds(attempts, now)).toBe(60)
    expect(waitSeconds(attempts, at(-3590))).toBe(60)
    const rebased = rebaseAttempts(attempts, now)
    expect(rebased).toEqual({ failed: 6, lastFailedAt: now })
    expect(attempts).toEqual({ failed: 6, lastFailedAt: T0 })
    expect(waitSeconds(rebased, now)).toBe(60)
    expect(waitSeconds(rebased, at(-3590))).toBe(50)
    expect(waitSeconds(rebased, at(-3540))).toBe(0)
  })

  it('rebaseAttempts: часу немає або він не розбирається — теж переноситься на now', () => {
    expect(rebaseAttempts(failedAt(5, null), T0)).toEqual({ failed: 5, lastFailedAt: T0 })
    expect(rebaseAttempts(failedAt(8, 'вчора'), T0)).toEqual({ failed: 8, lastFailedAt: T0 })
  })

  it('rebaseAttempts: переносити нічого — той самий об\'єкт', () => {
    const locked = failedAt(6)
    const free = failedAt(4)
    // Годинник іде вперед.
    expect(rebaseAttempts(locked, at(0))).toBe(locked)
    expect(rebaseAttempts(locked, at(10))).toBe(locked)
    expect(rebaseAttempts(locked, at(3600))).toBe(locked)
    // Очікування немає.
    expect(rebaseAttempts(free, at(-100))).toBe(free)
    expect(rebaseAttempts(NO_ATTEMPTS, T0)).toBe(NO_ATTEMPTS)
    // Час `now` не розбирається: зберігати його не можна.
    expect(rebaseAttempts(locked, 'зараз')).toBe(locked)
  })
})

describe('повернення з фону', () => {
  it('менше ніж RELOCK_SECONDS у фоні — PIN не питається', () => {
    expect(RELOCK_SECONDS).toBe(60)
    for (const seconds of [0, 0.001, 1, 30, 59, 59.999]) expect(shouldRelock(T0, at(seconds)), String(seconds)).toBe(false)
  })

  it('хвилина й довше — питається', () => {
    for (const seconds of [60, 60.001, 61, 3600, 86_400 * 30]) expect(shouldRelock(T0, at(seconds)), String(seconds)).toBe(true)
  })

  it('годинник перевели назад або час не розбирається — питається', () => {
    expect(shouldRelock(T0, at(-0.001))).toBe(true)
    expect(shouldRelock(T0, at(-3600))).toBe(true)
    expect(shouldRelock('вчора', T0)).toBe(true)
    expect(shouldRelock(T0, 'зараз')).toBe(true)
  })

  it('застосунок не ховали — не питається', () => {
    expect(shouldRelock(null, T0)).toBe(false)
    expect(shouldRelock(null, 'зараз')).toBe(false)
  })
})
