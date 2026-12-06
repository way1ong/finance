import { describe, expect, it, vi } from 'vitest'
import {
  KDF_ITERATIONS,
  KDF_ITERATIONS_MAX,
  KDF_ITERATIONS_MIN,
  PASSWORD_MAX,
  PASSWORD_MIN,
  SECRET_FORMAT,
  SECRET_VERSION,
  base64ToBytes,
  bytesToBase64,
  decryptText,
  encryptText,
  isSecretText,
  isValidPassword,
  randomBytes,
  type RandomSource,
  type SecretEnvelope,
} from './secretBox'

const PASSWORD = 'сонце над Дунаєм'
const TEXT = '{"format":"finance.way1ong.eu","note":"Árvíztűrő tükörfúrógép, їжак 🦔"}'
/** Найменша дозволена кількість ітерацій: тести не чекають на 600 000. */
const FAST = { iterations: KDF_ITERATIONS_MIN }
/** Окремий знак наголосу (U+0301): «e» з ним — це «é» двома кодовими точками. У тексті файлу такий знак легко загубити. */
const ACUTE = String.fromCodePoint(0x301)
/** Позначка порядку байтів (U+FEFF): невидима, тому теж не літерою. */
const BOM = String.fromCodePoint(0xfeff)

const seal = (text: string, password = PASSWORD) => encryptText(text, password, FAST)
const envelopeOf = (file: string) => JSON.parse(file) as SecretEnvelope
/** Той самий конверт зі зміненими полями; `undefined` прибирає поле. */
const patched = (file: string, patch: Record<string, unknown>) => JSON.stringify({ ...envelopeOf(file), ...patch })
/** Те саме поле base64 з одним зміненим бітом у байті `index` (від'ємний — з кінця). */
function flipped(field: string, index = 0): string {
  const bytes = base64ToBytes(field)!
  const at = index < 0 ? bytes.length + index : index
  bytes[at] = bytes[at]! ^ 1
  return bytesToBase64(bytes)
}

/** Джерело «випадковості» для тестів: байти 0, 1, 2, … підряд. */
function counter(): RandomSource {
  let next = 0
  return (bytes) => {
    for (let i = 0; i < bytes.length; i++) bytes[i] = next++
    return bytes
  }
}

/**
 * Конверт для TEXT і PASSWORD із сіллю 0…15, вектором 16…27 і 10 000 ітерацій.
 * Звірено з незалежною реалізацією на `node:crypto` (pbkdf2Sync і aes-256-gcm із тим самим заголовком).
 */
const KNOWN: SecretEnvelope = {
  format: 'finance.way1ong.eu/encrypted',
  version: 1,
  kdf: 'PBKDF2-SHA-256',
  iterations: 10_000,
  salt: 'AAECAwQFBgcICQoLDA0ODw==',
  iv: 'EBESExQVFhcYGRob',
  data:
    'ZyxoRUo7mkov7X09Z0UVzE4ik2vwxsKeyzEHkX6tBCj9yu9aaKda3zcuAyMoaA+bQzH08k+8etJ/' +
    'fiCu8SqQPHlPF7YvxtMtFgU7Fnc8zn2XxVzkGNUN3MEylrWxYNiNS0s1OXGxNQ==',
}

/** Заголовок конверта, що входить у позначку автентичності. */
const HEADER = `finance.way1ong.eu/encrypted\n1\nPBKDF2-SHA-256\n${KDF_ITERATIONS_MIN}`

/**
 * Конверт, зібраний просто через WebCrypto, без `encryptText`: так перевіряється сам формат файлу.
 * `header` — додаткові автентифіковані дані AES-GCM; `null` — без них.
 */
async function sealByHand(plain: Uint8Array<ArrayBuffer>, header: string | null = HEADER, password = PASSWORD): Promise<string> {
  const encoder = new TextEncoder()
  const salt = new Uint8Array(16).fill(7)
  const iv = new Uint8Array(12).fill(9)
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: KDF_ITERATIONS_MIN },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  )
  const params = { name: 'AES-GCM', iv, ...(header === null ? {} : { additionalData: encoder.encode(header) }) }
  const data = new Uint8Array(await crypto.subtle.encrypt(params, key, plain))
  return JSON.stringify({
    format: SECRET_FORMAT,
    version: 1,
    kdf: 'PBKDF2-SHA-256',
    iterations: KDF_ITERATIONS_MIN,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    data: bytesToBase64(data),
  })
}

describe('чи годиться пароль', () => {
  it('від PASSWORD_MIN до PASSWORD_MAX символів', () => {
    expect(isValidPassword('')).toBe(false)
    expect(isValidPassword('a'.repeat(PASSWORD_MIN - 1))).toBe(false)
    expect(isValidPassword('a'.repeat(PASSWORD_MIN))).toBe(true)
    expect(isValidPassword(PASSWORD)).toBe(true)
    expect(isValidPassword('a'.repeat(PASSWORD_MAX))).toBe(true)
    expect(isValidPassword('a'.repeat(PASSWORD_MAX + 1))).toBe(false)
  })

  it('довжина рахується після нормалізації: літера з окремим наголосом — один символ', () => {
    // «é» двома кодовими точками: літера «e» й окремий знак наголосу.
    const letter = `e${ACUTE}`
    expect([letter.length, letter.normalize('NFC').length]).toEqual([2, 1])
    expect(isValidPassword(letter.repeat(PASSWORD_MIN - 1))).toBe(false)
    expect(isValidPassword(letter.repeat(PASSWORD_MIN))).toBe(true)
    expect(isValidPassword(letter.repeat(PASSWORD_MAX))).toBe(true)
    expect(isValidPassword(letter.repeat(PASSWORD_MAX + 1))).toBe(false)
  })

  it('рахуються символи, а не одиниці UTF-16: емодзі — один символ', () => {
    expect('🔑'.repeat(3)).toHaveLength(6)
    expect(isValidPassword('🔑'.repeat(3))).toBe(false)
    expect(isValidPassword('🔑'.repeat(PASSWORD_MIN))).toBe(true)
    expect(isValidPassword('🔑'.repeat(PASSWORD_MAX))).toBe(true)
    expect(isValidPassword('🔑'.repeat(PASSWORD_MAX + 1))).toBe(false)
  })

  it('пробіли не обрізаються', () => {
    expect(isValidPassword(' abcd ')).toBe(true)
    expect(isValidPassword('      ')).toBe(true)
    expect(isValidPassword(' abc ')).toBe(false)
  })
})

describe('шифрування й розшифрування', () => {
  it('текст повертається таким самим', async () => {
    const file = await seal(TEXT)
    expect(await decryptText(file, PASSWORD)).toEqual({ ok: true, text: TEXT })
  })

  it('кирилиця, угорські літери, емодзі й порожній текст не псуються', async () => {
    const texts = [
      '',
      'Їжак з\'їв ґанок: 1 234,56 ₴',
      'Árvíztűrő tükörfúrógép — őŐűŰ',
      '👨‍👩‍👧‍👦 🇺🇦 🇭🇺 💶',
      'рядок\nрядок\tтабуляція\0нуль',
      `${BOM}позначка порядку байтів на початку`,
    ]
    for (const text of texts) {
      expect(await decryptText(await seal(text), PASSWORD)).toEqual({ ok: true, text })
    }
  })

  it('текст на два мегабайти', async () => {
    const row = '{"note":"Продукти на тиждень, árvíztűrő 🛒","amount":123456}\n'
    const big = row.repeat(Math.ceil(2_000_000 / row.length))
    expect(new TextEncoder().encode(big).length).toBeGreaterThan(2_000_000)
    const file = await seal(big)
    expect(isSecretText(file)).toBe(true)
    const result = await decryptText(file, PASSWORD)
    // Не toEqual: у разі помилки vitest друкував би два мегабайти.
    expect(result.ok && result.text === big).toBe(true)
  })

  it('конверт — JSON із позначкою, версією та полями base64', async () => {
    const file = await seal(TEXT)
    const envelope = envelopeOf(file)
    expect(Object.keys(envelope)).toEqual(['format', 'version', 'kdf', 'iterations', 'salt', 'iv', 'data'])
    expect(envelope.format).toBe(SECRET_FORMAT)
    expect(envelope.version).toBe(SECRET_VERSION)
    expect(envelope.kdf).toBe('PBKDF2-SHA-256')
    expect(envelope.iterations).toBe(KDF_ITERATIONS_MIN)
    expect(base64ToBytes(envelope.salt)).toHaveLength(16)
    expect(base64ToBytes(envelope.iv)).toHaveLength(12)
    // Шифротекст завдовжки як текст в UTF-8 плюс 16 байтів позначки автентичності.
    expect(base64ToBytes(envelope.data)).toHaveLength(new TextEncoder().encode(TEXT).length + 16)
    expect(file).not.toContain('tükörfúrógép')
    expect(file).not.toContain(PASSWORD)
  })

  it('те саме двічі дає різні сіль, вектор і шифротекст', async () => {
    const first = envelopeOf(await seal(TEXT))
    const second = envelopeOf(await seal(TEXT))
    expect(first.salt).not.toBe(second.salt)
    expect(first.iv).not.toBe(second.iv)
    expect(first.data).not.toBe(second.data)
  })

  it('з підміненим джерелом випадковості конверт відомий наперед', async () => {
    const file = await encryptText(TEXT, PASSWORD, { ...FAST, random: counter() })
    expect(file).toBe(JSON.stringify(KNOWN))
    expect(await encryptText(TEXT, PASSWORD, { ...FAST, random: counter() })).toBe(file)
    expect(await decryptText(JSON.stringify(KNOWN), PASSWORD)).toEqual({ ok: true, text: TEXT })
  })

  it('без параметрів береться KDF_ITERATIONS', async () => {
    const file = await encryptText(TEXT, PASSWORD)
    expect(envelopeOf(file).iterations).toBe(KDF_ITERATIONS)
    expect(await decryptText(file, PASSWORD)).toEqual({ ok: true, text: TEXT })
  })

  it('кількість ітерацій поза межами — RangeError', async () => {
    for (const iterations of [KDF_ITERATIONS_MIN - 1, KDF_ITERATIONS_MAX + 1, 0, -1, 10_000.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(encryptText(TEXT, PASSWORD, { iterations })).rejects.toThrow(RangeError)
    }
  })

  it('пароль, що не годиться, — RangeError, і самого пароля в повідомленні немає', async () => {
    for (const password of ['', 'p@55w', 'a'.repeat(PASSWORD_MAX + 1)]) {
      await expect(encryptText(TEXT, password, FAST)).rejects.toThrow(RangeError)
    }
    const error: unknown = await encryptText(TEXT, 'p@55w', FAST).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(RangeError)
    expect(String(error)).not.toContain('p@55w')
    expect(isSecretText(await encryptText(TEXT, 'p@55w0', FAST))).toBe(true)
  })

  it('джерело випадковості мусить повернути стільки байтів, скільки просили', async () => {
    await expect(encryptText(TEXT, PASSWORD, { ...FAST, random: () => new Uint8Array(4) })).rejects.toThrow(RangeError)
    expect(() => randomBytes(16, (bytes) => bytes.subarray(0, 8))).toThrow(RangeError)
    // Джерело може заповнити переданий масив або повернути власний.
    expect(randomBytes(4, counter())).toEqual(Uint8Array.of(0, 1, 2, 3))
    expect(randomBytes(4, () => Uint8Array.of(9, 8, 7, 6))).toEqual(Uint8Array.of(9, 8, 7, 6))
    expect(randomBytes(16)).toHaveLength(16)
    expect(bytesToBase64(randomBytes(16))).not.toBe(bytesToBase64(randomBytes(16)))
  })
})

describe('не той пароль', () => {
  it('інший пароль, регістр і зайвий пробіл — причина password', async () => {
    const file = await seal(TEXT)
    for (const password of ['сонце над Дунаєм!', 'Сонце над Дунаєм', 'сонце над Дунаєм ', ' сонце над Дунаєм', 'сонце  над Дунаєм', '']) {
      expect(await decryptText(file, password)).toEqual({ ok: false, reason: 'password' })
    }
  })

  it('пароль нормалізується: літера одним символом і літера з окремим знаком — той самий пароль', async () => {
    const composed = 'їжак-ő'
    const decomposed = composed.normalize('NFD')
    expect([composed.length, decomposed.length]).toEqual([6, 8])
    expect(await decryptText(await seal(TEXT, composed), decomposed)).toEqual({ ok: true, text: TEXT })
    expect(await decryptText(await seal(TEXT, decomposed), composed)).toEqual({ ok: true, text: TEXT })
    expect(await decryptText(await seal(TEXT, composed), 'іжак-o')).toEqual({ ok: false, reason: 'password' })
  })

  it('розшифрування не перевіряє довжину пароля: старий файл із коротким паролем відкривається', async () => {
    expect(isValidPassword('abc')).toBe(false)
    const file = await sealByHand(new TextEncoder().encode(TEXT), HEADER, 'abc')
    expect(await decryptText(file, 'abc')).toEqual({ ok: true, text: TEXT })
    expect(await decryptText(file, 'abd')).toEqual({ ok: false, reason: 'password' })
  })
})

describe('змінений і зіпсований файл', () => {
  it('змінений шифротекст, вектор чи сіль — як не той пароль', async () => {
    const file = await seal(TEXT)
    const { salt, iv, data } = envelopeOf(file)
    const other = envelopeOf(await seal(TEXT))
    const patches = [
      { data: flipped(data) },
      // Останній байт — позначка автентичності.
      { data: flipped(data, -1) },
      // Шифротекст, обрізаний на три байти.
      { data: bytesToBase64(base64ToBytes(data)!.slice(0, -3)) },
      { iv: flipped(iv) },
      { salt: flipped(salt) },
      { data: other.data },
      { salt: other.salt, iv: other.iv },
    ]
    for (const patch of patches) {
      expect(await decryptText(patched(file, patch), PASSWORD)).toEqual({ ok: false, reason: 'password' })
    }
  })

  it('змінена кількість ітерацій: у межах — як не той пароль, поза межами — зіпсований файл', async () => {
    const file = await seal(TEXT)
    expect(await decryptText(patched(file, { iterations: KDF_ITERATIONS_MIN + 1 }), PASSWORD)).toEqual({ ok: false, reason: 'password' })
    for (const iterations of [KDF_ITERATIONS_MIN - 1, KDF_ITERATIONS_MAX + 1, 0, -KDF_ITERATIONS_MIN, 10_000.5, '10000', null, undefined]) {
      expect(await decryptText(patched(file, { iterations }), PASSWORD)).toEqual({ ok: false, reason: 'damaged' })
    }
  })

  it('не ті поля, не base64, не та довжина — причина damaged', async () => {
    const file = await seal(TEXT)
    const { salt, iv, data } = envelopeOf(file)
    const zeros = (length: number) => bytesToBase64(new Uint8Array(length))
    const patches: Record<string, unknown>[] = [
      { format: 'finance.way1ong.eu' },
      { format: undefined },
      { kdf: 'scrypt' },
      { kdf: undefined },
      { salt: undefined },
      { iv: undefined },
      { data: undefined },
      { salt: 16 },
      { iv: null },
      { data: [data] },
      { salt: zeros(15) },
      { salt: zeros(17) },
      { salt: '' },
      { iv: zeros(11) },
      { iv: zeros(13) },
      // Коротше за позначку автентичності.
      { data: zeros(15) },
      { data: '' },
      { salt: 'це не base64, а сіль' },
      { iv: `${iv}\n` },
      { iv: iv.replace(/.$/, '*') },
      { data: ` ${data}` },
      { data: `${data}A` },
      { data: `${data}=` },
      // Без доповнення `=`.
      { salt: salt.replace(/=/g, '') },
    ]
    for (const patch of patches) {
      expect(await decryptText(patched(file, patch), PASSWORD), JSON.stringify(patch)).toEqual({ ok: false, reason: 'damaged' })
    }
  })

  it('не JSON, не об\'єкт, обірваний файл — причина damaged', async () => {
    const file = await seal(TEXT)
    const broken = [`[${file}]`, file.slice(0, -10), file.slice(1), `${file}}`]
    for (const text of ['', ' ', 'привіт', '{', 'null', '[]', '42', `"${SECRET_FORMAT}"`, ...broken]) {
      expect(await decryptText(text, PASSWORD), text.slice(0, 40)).toEqual({ ok: false, reason: 'damaged' })
    }
  })

  it('звичайний файл експорту — не конверт', async () => {
    const plain = JSON.stringify({
      format: 'finance.way1ong.eu',
      formatVersion: 4,
      appVersion: '0.7.0',
      exportedAt: '2026-12-06T10:00:00.000Z',
      deviceId: 'device-a',
      memberId: null,
      tables: { transactions: [{ id: 't1', note: `про ${SECRET_FORMAT}` }] },
    })
    expect(isSecretText(plain)).toBe(false)
    expect(await decryptText(plain, PASSWORD)).toEqual({ ok: false, reason: 'damaged' })
  })

  it('новіша версія конверта — причина newer із номером версії', async () => {
    const file = await seal(TEXT)
    const version = SECRET_VERSION + 1
    expect(await decryptText(patched(file, { version }), PASSWORD)).toEqual({ ok: false, reason: 'newer', version })
    // Новіший конверт може мати зовсім інші поля: їх не перевіряють.
    const future = JSON.stringify({ format: SECRET_FORMAT, version: 7, cipher: 'щось нове' })
    expect(await decryptText(future, PASSWORD)).toEqual({ ok: false, reason: 'newer', version: 7 })
    expect(isSecretText(future)).toBe(true)
    for (const version of [0, -1, 1.5, '1', '2', null, undefined, 1e300]) {
      expect(await decryptText(patched(file, { version }), PASSWORD)).toEqual({ ok: false, reason: 'damaged' })
    }
  })

  it('конверт перевіряється раніше за пароль, без виведення ключа', async () => {
    const file = await seal(TEXT)
    const deriveKey = vi.spyOn(crypto.subtle, 'deriveKey')
    try {
      // Порожній пароль: цілий конверт відповідає password, зіпсований чи новіший — своєю причиною.
      expect(await decryptText(file, '')).toEqual({ ok: false, reason: 'password' })
      expect(await decryptText(patched(file, { data: '' }), '')).toEqual({ ok: false, reason: 'damaged' })
      expect(await decryptText(patched(file, { version: 3 }), '')).toEqual({ ok: false, reason: 'newer', version: 3 })
      // Найбільша дозволена кількість ітерацій, але шифротексту немає: до повільного виведення ключа не доходить.
      const heavy = patched(file, { iterations: KDF_ITERATIONS_MAX, data: '' })
      expect(await decryptText(heavy, PASSWORD)).toEqual({ ok: false, reason: 'damaged' })
      expect(deriveKey).not.toHaveBeenCalled()
      expect(await decryptText(file, PASSWORD)).toEqual({ ok: true, text: TEXT })
      expect(deriveKey).toHaveBeenCalledTimes(1)
    } finally {
      deriveKey.mockRestore()
    }
  })

  it('найбільша кількість ітерацій приймається, а збій самого WebCrypto не видається за причину', async () => {
    const file = await seal(TEXT)
    // Справжнє виведення ключа з п'яти мільйонів ітерацій тривало б секунди: тут воно підмінене.
    const deriveKey = vi.spyOn(crypto.subtle, 'deriveKey').mockRejectedValue(new Error('WebCrypto не працює'))
    try {
      await expect(decryptText(patched(file, { iterations: KDF_ITERATIONS_MAX }), PASSWORD)).rejects.toThrow('WebCrypto не працює')
      await expect(encryptText(TEXT, PASSWORD, { iterations: KDF_ITERATIONS_MAX })).rejects.toThrow('WebCrypto не працює')
      const iterations = deriveKey.mock.calls.map(([algorithm]) => (algorithm as Pbkdf2Params).iterations)
      expect(iterations).toEqual([KDF_ITERATIONS_MAX, KDF_ITERATIONS_MAX])
    } finally {
      deriveKey.mockRestore()
    }
  })

  it('заголовок входить у позначку автентичності', async () => {
    const plain = new TextEncoder().encode(TEXT)
    // Конверт, зібраний вручну за описом формату, відкривається.
    expect(await decryptText(await sealByHand(plain), PASSWORD)).toEqual({ ok: true, text: TEXT })
    // Ті самі ключ, сіль і вектор, але заголовок під час шифрування був інший або його не було.
    const headers = [
      null,
      '',
      HEADER.replace('\n1\n', '\n2\n'),
      `${HEADER}0`,
      HEADER.replace('PBKDF2-SHA-256', 'PBKDF2-SHA-512'),
      HEADER.replace(SECRET_FORMAT, 'finance.way1ong.eu'),
    ]
    for (const header of headers) {
      expect(await decryptText(await sealByHand(plain, header), PASSWORD), String(header)).toEqual({ ok: false, reason: 'password' })
    }
  })

  it('розшифроване — не текст UTF-8: причина damaged', async () => {
    const file = await sealByHand(Uint8Array.of(0xff, 0xfe, 0xfd))
    expect(await decryptText(file, PASSWORD)).toEqual({ ok: false, reason: 'damaged' })
  })

  it('зайві поля, інший порядок полів і відступи не заважають', async () => {
    const file = await seal(TEXT)
    expect(await decryptText(patched(file, { hint: 'назва річки' }), PASSWORD)).toEqual({ ok: true, text: TEXT })
    const { data, ...head } = envelopeOf(file)
    const rewritten = JSON.stringify({ data, ...head }, null, 2)
    expect(await decryptText(rewritten, PASSWORD)).toEqual({ ok: true, text: TEXT })
  })
})

describe('чи схожий текст на зашифрований файл', () => {
  it('упізнає власний конверт, також із відступами й іншим порядком полів', async () => {
    const file = await seal(TEXT)
    const envelope = envelopeOf(file)
    const { data, ...head } = envelope
    expect(isSecretText(file)).toBe(true)
    expect(isSecretText(JSON.stringify(envelope, null, 2))).toBe(true)
    expect(isSecretText(`\n\t ${file}\r\n`)).toBe(true)
    expect(isSecretText(JSON.stringify({ data, ...head }))).toBe(true)
  })

  it('дивиться лише на початок: обірваний конверт теж схожий', async () => {
    const file = await seal(TEXT)
    expect(isSecretText(file.slice(0, 60))).toBe(true)
    expect(isSecretText(`{"format":"${SECRET_FORMAT}"`)).toBe(true)
    expect(isSecretText(`{ "format" : "${SECRET_FORMAT}" , "version": 9 }`)).toBe(true)
  })

  it('звичайний експорт, сміття й порожній рядок — ні', () => {
    const texts = [
      '',
      ' ',
      'привіт',
      '{}',
      '[]',
      'null',
      '{"format":"finance.way1ong.eu","formatVersion":4}',
      `{"format":"${SECRET_FORMAT}2"}`,
      `{"format":"${SECRET_FORMAT}`,
      `"${SECRET_FORMAT}"`,
      `{"note":"${SECRET_FORMAT}"}`,
      `{"note":"x","format":"${SECRET_FORMAT}"`,
      `[{"format":"${SECRET_FORMAT}"}]`,
      `{"tables":{"format":"${SECRET_FORMAT}"}}`,
      `сміття ${SECRET_FORMAT}`,
    ]
    for (const text of texts) expect(isSecretText(text), text).toBe(false)
  })
})

describe('base64', () => {
  it('усі значення байтів і будь-який хвіст — туди й назад', () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i)
    for (const length of [0, 1, 2, 3, 4, 5, 16, 255, 256]) {
      const bytes = all.slice(0, length)
      const text = bytesToBase64(bytes)
      expect(text).toMatch(/^[A-Za-z0-9+/]*={0,2}$/)
      expect(text).toHaveLength(Math.ceil(length / 3) * 4)
      expect(base64ToBytes(text)).toEqual(bytes)
    }
    expect(bytesToBase64(new TextEncoder().encode('Привіт'))).toBe('0J/RgNC40LLRltGC')
    expect(bytesToBase64(Uint8Array.of(0xfb, 0xff))).toBe('+/8=')
    expect(base64ToBytes('+/8=')).toEqual(Uint8Array.of(0xfb, 0xff))
    // Частина більшого буфера: беруться лише її байти.
    expect(bytesToBase64(all.subarray(250, 256))).toBe('+vv8/f7/')
  })

  it('масив на кілька мегабайтів не переповнює стек', () => {
    const bytes = new Uint8Array(3_000_001)
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + (i >> 8)) & 0xff
    const text = bytesToBase64(bytes)
    expect(text).toHaveLength(4_000_004)
    const back = base64ToBytes(text)
    expect(back).toHaveLength(bytes.length)
    expect(back !== null && back.every((byte, i) => byte === bytes[i])).toBe(true)
  })

  it('не base64 — null', () => {
    const texts = ['A', 'AA', 'AAA', 'AAAAA', 'A===', '====', 'AA=A', '=AAA', 'AAA*', 'AA A', ' AAAA', 'AAAA\n', 'AAAA====', 'ЇЇЇЇ', 'AA-_']
    for (const text of texts) expect(base64ToBytes(text), JSON.stringify(text)).toBeNull()
    expect(base64ToBytes('')).toEqual(new Uint8Array(0))
  })
})
