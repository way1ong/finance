import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DB_VERSION, FinanceDb, db, getLocal, setLocal } from '../db/db'
import type { BiometricKey } from '../lib/biometric'
import { generateFakeData } from '../lib/fakeData'
import { NO_ATTEMPTS, verifyPin, type PinAttempts } from '../lib/pin'
import {
  eraseDevice,
  isStoredPin,
  readLock,
  removeBiometricKey,
  removePin,
  resetPin,
  saveAttempts,
  saveBiometricKey,
  setPin,
  toAttempts,
  type LockState,
} from './lock'
import { checkMigration } from './migration'
import { startFresh } from './onboarding'

const FAILED: PinAttempts = { failed: 5, lastFailedAt: '2026-12-06T10:00:00.000Z' }
const NO_LOCK: LockState = { pin: null, biometric: null, attempts: NO_ATTEMPTS, language: null, filePassword: false, deviceId: null }
const KEY: BiometricKey = { version: 1, id: 'AQIDBAUGBwg', createdAt: '2026-12-06T09:00:00.000Z' }
const KEY_2: BiometricKey = { version: 1, id: 'CQoLDA0ODxA', createdAt: '2026-12-06T09:30:00.000Z' }

describe('PIN у сховищі телефона', () => {
  beforeEach(async () => {
    db.close()
    await Dexie.delete(db.name)
    await db.open()
  })

  it('без бази й без PIN: замка немає, і читання нічого не створює', async () => {
    db.close()
    await Dexie.delete(db.name)
    expect(await readLock()).toEqual(NO_LOCK)
    expect(await Dexie.exists(db.name)).toBe(false)
    // Лічильник, ключ відбитка і зняття PIN у неіснуючу базу теж не пишуться й нічого не створюють.
    await saveAttempts(FAILED)
    await saveBiometricKey(KEY)
    await resetPin()
    expect(await Dexie.exists(db.name)).toBe(false)
  })

  it('встановлений PIN читається на запуску разом із довжиною й мовою', async () => {
    await setLocal('language', 'hu')
    await setPin('271828')
    const stored = await getLocal<unknown>('pin')
    expect(isStoredPin(stored)).toBe(true)
    // Самого PIN у базі немає: лише сіль і геш.
    expect(JSON.stringify(stored)).not.toContain('271828')

    db.close()
    const lock = await readLock()
    expect(lock.language).toBe('hu')
    expect(lock.attempts).toEqual(NO_ATTEMPTS)
    expect(lock.filePassword).toBe(false)
    expect(lock.pin?.length).toBe(6)
    expect(await verifyPin('271828', lock.pin!)).toBe(true)
    expect(await verifyPin('271829', lock.pin!)).toBe(false)
  })

  it('невдалі спроби переживають закриття застосунку й зникають із новим PIN', async () => {
    await setPin('1234')
    // База відкрита: запис іде через неї.
    await saveAttempts(FAILED)
    expect(await getLocal('pinAttempts')).toEqual(FAILED)

    // Запуск: база ще закрита, запис іде окремим з'єднанням.
    db.close()
    await saveAttempts({ failed: 6, lastFailedAt: '2026-12-06T10:01:00.000Z' })
    expect((await readLock()).attempts).toEqual({ failed: 6, lastFailedAt: '2026-12-06T10:01:00.000Z' })

    await db.open()
    await setPin('4321')
    expect(await getLocal('pinAttempts')).toBeUndefined()
    const lock = await readLock()
    expect(lock.attempts).toEqual(NO_ATTEMPTS)
    expect(await verifyPin('4321', lock.pin!)).toBe(true)
    expect(await verifyPin('1234', lock.pin!)).toBe(false)
  })

  it('екран входу знає, чи зашифровано файли з цього телефона', async () => {
    await setPin('1234')
    await setLocal('exportPassword', 'сімейний пароль')
    expect((await readLock()).filePassword).toBe(true)
    // Непридатне значення паролем не вважається.
    await setLocal('exportPassword', '123')
    expect((await readLock()).filePassword).toBe(false)
  })

  it('вимкнений PIN не лишає слідів', async () => {
    await setPin('1234')
    await saveAttempts(FAILED)
    await removePin()
    expect(await getLocal('pin')).toBeUndefined()
    expect(await getLocal('pinAttempts')).toBeUndefined()
    expect((await readLock()).pin).toBeNull()
  })

  it('непридатний PIN не зберігається', async () => {
    await expect(setPin('12')).rejects.toBeInstanceOf(RangeError)
    await expect(setPin('12ab')).rejects.toBeInstanceOf(RangeError)
    expect(await getLocal('pin')).toBeUndefined()
  })

  it('зіпсований запис PIN чи лічильника не замикає застосунок і не ламає екран входу', async () => {
    await setPin('1234')
    const stored = (await getLocal<Record<string, unknown>>('pin'))!
    for (const broken of [null, 'pin', { ...stored, length: 3 }, { ...stored, length: '4' }, { ...stored, hash: '' }, { length: 4 }]) {
      expect(isStoredPin(broken), JSON.stringify(broken)).toBe(false)
    }
    await setLocal('pin', { ...stored, salt: 7 })
    await setLocal('pinAttempts', { failed: -1, lastFailedAt: 5 })
    await setLocal('language', 'xx')
    await setLocal('biometricKey', { ...KEY, id: 'AQ==' })
    await setLocal('deviceId', '')
    expect(await readLock()).toEqual(NO_LOCK)

    expect(toAttempts(undefined)).toEqual(NO_ATTEMPTS)
    expect(toAttempts({ failed: 2.5, lastFailedAt: null })).toEqual(NO_ATTEMPTS)
    expect(toAttempts({ failed: 3, lastFailedAt: 12 })).toEqual({ failed: 3, lastFailedAt: null })
    expect(toAttempts(FAILED)).toEqual(FAILED)
  })

  it('вхід за відбитком: ключ читається на запуску разом із номером телефона, вимкнення слідів не лишає', async () => {
    await setLocal('deviceId', 'device-a')
    expect((await readLock()).biometric).toBeNull()
    await saveBiometricKey(KEY)
    expect(await getLocal('biometricKey')).toEqual(KEY)

    db.close()
    const lock = await readLock()
    expect(lock.biometric).toEqual(KEY)
    expect(lock.deviceId).toBe('device-a')
    expect(lock.pin).toBeNull()

    // Запуск: база ще закрита, а телефон створив новий ключ замість загубленого.
    await saveBiometricKey(KEY_2)
    expect(db.isOpen()).toBe(false)
    expect((await readLock()).biometric).toEqual(KEY_2)

    await db.open()
    await removeBiometricKey()
    expect(await getLocal('biometricKey')).toBeUndefined()
    expect((await readLock()).biometric).toBeNull()
  })

  it('PIN і відбиток живуть окремо: вимкнення одного не чіпає другого', async () => {
    await setPin('1234')
    await saveBiometricKey(KEY)
    await removePin()
    expect((await readLock()).biometric).toEqual(KEY)
    await setPin('1234')
    await removeBiometricKey()
    const lock = await readLock()
    expect(lock.biometric).toBeNull()
    expect(lock.pin?.length).toBe(4)
  })

  it('забутий PIN знімається без втрати даних: і у відкритому застосунку, і на екрані входу', async () => {
    await startFresh({
      me: { name: 'Адам', kind: 'adult', emoji: '🧔', color: '#0f766e' },
      others: [],
      baseCurrency: 'HUF',
      monthStartDay: 1,
      openingBalance: 100_000,
      openingDate: '2026-12-01',
      reserveFund: 0,
    })
    await setPin('1234')
    await saveAttempts(FAILED)
    await saveBiometricKey(KEY)

    // Застосунок відкрито: запис іде через базу.
    await resetPin()
    expect(await getLocal('pin')).toBeUndefined()
    expect(await getLocal('pinAttempts')).toBeUndefined()

    // Екран входу: база закрита.
    await setPin('4321')
    await saveAttempts(FAILED)
    db.close()
    await resetPin()
    expect(db.isOpen()).toBe(false)
    const lock = await readLock()
    expect(lock.pin).toBeNull()
    expect(lock.attempts).toEqual(NO_ATTEMPTS)
    // Відбиток і дані на місці.
    expect(lock.biometric).toEqual(KEY)
    await db.open()
    expect(await db.household.count()).toBe(1)
    expect(await db.members.count()).toBe(1)
  })

  it('забутий PIN: дані стерто, застосунок починає з першого запуску', async () => {
    await startFresh({
      me: { name: 'Адам', kind: 'adult', emoji: '🧔', color: '#0f766e' },
      others: [],
      baseCurrency: 'HUF',
      monthStartDay: 1,
      openingBalance: 100_000,
      openingDate: '2026-12-01',
      reserveFund: 0,
    })
    await setPin('1234')
    expect(await db.household.count()).toBe(1)

    await eraseDevice()
    expect(await Dexie.exists(db.name)).toBe(false)
    expect(await readLock()).toEqual(NO_LOCK)

    await db.open()
    expect(await db.household.count()).toBe(0)
    expect(await db.transactions.count()).toBe(0)
    expect(await getLocal('pin')).toBeUndefined()
  })
})

describe('PIN і база попередньої версії', () => {
  const name = 'finance-lock-old'

  const fake = generateFakeData({ today: '2026-12-05', months: 2 })
  // Формат 4: ще без сценаріїв «Що якби».
  const { scenarios: _scenarios, ...v4 } = fake.tables

  /**
   * База такою, якою її створював випуск 0.7.0 (версія 5), з даними. Так виглядатиме телефон, на якому
   * PIN уже стоїть, а наступний випуск знову змінює базу.
   */
  async function seedOld() {
    await Dexie.delete(name)
    const old = new Dexie(name)
    old.version(1).stores({ local: 'key', wallpapers: 'id' })
    old.version(2).stores({
      members: 'id',
      categories: 'id',
      transactions: 'id, date, createdAt',
      rates: 'id',
      household: 'id',
      snapshots: 'key',
    })
    old.version(3).stores({ balanceChecks: 'id, date' })
    old.version(4).stores({ planItems: 'id', occurrences: 'id', budgets: 'id', transactions: 'id, date, createdAt, planItemId' })
    old.version(5).stores({ goals: 'id', goalEntries: 'id', transactions: 'id, date, createdAt, planItemId, goalId' })
    await old.open()
    for (const [table, rows] of Object.entries(v4)) await old.table(table).bulkPut(rows)
    await old.table('local').bulkPut([
      { key: 'deviceId', value: 'device-old' },
      { key: 'memberId', value: fake.meId },
      { key: 'language', value: 'en' },
    ])
    old.close()
  }

  afterEach(async () => {
    await Dexie.delete(name)
  })

  const versionOnDisk = async () => {
    const raw = new Dexie(name)
    await raw.open()
    const version = raw.verno
    raw.close()
    return version
  }

  it('читання PIN і запис спроб бази не оновлюють: копія перед оновленням лишається доступною', async () => {
    await seedOld()
    const raw = new Dexie(name)
    await raw.open()
    await raw.table('local').put({ key: 'pin', value: { version: 1, salt: 'c2FsdHNhbHRzYWx0c2FsdA==', hash: 'aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g=', iterations: 150000, length: 4 } })
    raw.close()

    const lock = await readLock(name)
    expect(lock.pin?.length).toBe(4)
    expect(lock.language).toBe('en')
    await saveAttempts(FAILED, name)
    expect((await readLock(name)).attempts).toEqual(FAILED)
    await saveBiometricKey(KEY, name)
    expect((await readLock(name)).biometric).toEqual(KEY)
    expect((await readLock(name)).deviceId).toBe('device-old')

    expect(await versionOnDisk()).toBe(5)
    expect(DB_VERSION).toBeGreaterThan(5)
    const pending = await checkMigration('0.9.0', name)
    expect(pending?.from).toBe(5)
    // PIN і спроби — локальні налаштування: у копію перед оновленням вони не потрапляють.
    expect(pending!.copy.text).not.toContain('pinAttempts')
    expect(pending!.copy.text).not.toContain('c2FsdHNhbHRzYWx0c2FsdA==')
    expect(pending!.copy.text).not.toContain('biometricKey')
    expect(pending!.copy.text).not.toContain(KEY.id)

    // Після оновлення PIN на місці.
    const upgraded = new FinanceDb(name)
    await upgraded.open()
    expect(upgraded.verno).toBe(DB_VERSION)
    expect(isStoredPin((await upgraded.local.get('pin'))?.value)).toBe(true)
    expect((await upgraded.local.get('biometricKey'))?.value).toEqual(KEY)
    upgraded.close()
  })

  it('зняття забутого PIN на екрані входу бази не оновлює', async () => {
    await seedOld()
    const raw = new Dexie(name)
    await raw.open()
    await raw.table('local').put({ key: 'pin', value: { version: 1, salt: 'c2FsdHNhbHRzYWx0c2FsdA==', hash: 'aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g=', iterations: 150000, length: 4 } })
    raw.close()
    await saveAttempts(FAILED, name)

    await resetPin(name)
    const lock = await readLock(name)
    expect(lock.pin).toBeNull()
    expect(lock.attempts).toEqual(NO_ATTEMPTS)
    expect(await versionOnDisk()).toBe(5)
    expect((await checkMigration('0.15.0', name))?.from).toBe(5)
  })

  it('стирання чужої бази не чіпає відкриту', async () => {
    await seedOld()
    await db.open()
    await eraseDevice(name)
    expect(await Dexie.exists(name)).toBe(false)
    expect(db.isOpen()).toBe(true)
  })
})
