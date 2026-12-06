import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, getLocal, setLocal } from '../db/db'
import { parseExport } from '../lib/exchange'
import { generateFakeData } from '../lib/fakeData'
import { TABLE_NAMES } from '../lib/model'
import { decryptText, isSecretText } from '../lib/secretBox'
import {
  PasswordError,
  checkImport,
  checkImportFile,
  getExportPassword,
  prepareExport,
  readTables,
  removeExportPassword,
  restoreFromFile,
  setExportPassword,
} from './exchange'
import { checkMigration } from './migration'

const fake = generateFakeData({ today: '2026-12-05', months: 2 })
const PASSWORD = 'сімейний пароль 7'

/** Порожня база, як на новому телефоні. */
async function wipe() {
  await db.delete()
  await db.open()
}

/** Телефон А з вигаданими даними. */
async function phoneA() {
  await wipe()
  for (const name of TABLE_NAMES) {
    await (db[name] as { bulkPut: (rows: unknown[]) => Promise<unknown> }).bulkPut(fake.tables[name])
  }
  await setLocal('deviceId', 'device-a')
  await setLocal('memberId', fake.meId)
}

const sorted = (rows: readonly { id: string }[]) => [...rows].sort((a, b) => (a.id < b.id ? -1 : 1))

beforeEach(phoneA)

describe('пароль файлу', () => {
  it('без пароля файл звичайний', async () => {
    expect(await getExportPassword()).toBeNull()
    const prepared = await prepareExport('0.10.0')
    expect(prepared.encrypted).toBe(false)
    expect(isSecretText(prepared.text)).toBe(false)
    const check = await checkImport(prepared.text)
    expect(check).toMatchObject({ ok: true, encrypted: false })
  })

  it('непридатний пароль не зберігається', async () => {
    for (const bad of ['', '12345', 'a'.repeat(201)]) {
      await expect(setExportPassword(bad), JSON.stringify(bad)).rejects.toBeInstanceOf(PasswordError)
    }
    expect(await getExportPassword()).toBeNull()
    // Зіпсоване значення в базі паролем не вважається.
    await setLocal('exportPassword', 42)
    expect(await getExportPassword()).toBeNull()
    expect((await prepareExport('0.10.0')).encrypted).toBe(false)
  })

  it('із паролем файл зашифровано, а той самий телефон відкриває його сам', async () => {
    await setExportPassword(PASSWORD)
    expect(await getExportPassword()).toBe(PASSWORD)
    const before = await readTables()
    const prepared = await prepareExport('0.10.0')
    expect(prepared.encrypted).toBe(true)
    expect(prepared.name).toMatch(/^finance-\d{4}-\d{2}-\d{2}-\d{4}-.+\.json$/)
    expect(isSecretText(prepared.text)).toBe(true)
    // У файлі не видно ані імен, ані назв таблиць, ані самого пароля.
    for (const leak of ['transactions', 'members', fake.tables.members[0]!.name, PASSWORD]) expect(prepared.text).not.toContain(leak)
    // Усередині — звичайний файл обміну того самого формату.
    const opened = await decryptText(prepared.text, PASSWORD)
    expect(opened.ok).toBe(true)
    if (opened.ok) expect(parseExport(opened.text).ok).toBe(true)

    const check = await checkImport(prepared.text)
    expect(check).toMatchObject({ ok: true, encrypted: true })
    if (!check.ok) return
    for (const name of TABLE_NAMES) expect(sorted(check.file.tables[name]), name).toEqual(sorted(before[name]))
    expect(check.file.exportedAt).toBe(prepared.exportedAt)
  })

  it('телефон без пароля питає пароль; неправильний не підходить, правильний відкриває', async () => {
    await setExportPassword(PASSWORD)
    const before = await readTables()
    const prepared = await prepareExport('0.10.0')

    await wipe()
    await setLocal('deviceId', 'device-b')
    const asked = await checkImportFile(new Blob([prepared.text]))
    expect(asked).toEqual({ ok: false, reason: 'password', text: prepared.text, tried: 'none' })
    expect(await checkImport(prepared.text, 'не той пароль')).toEqual({ ok: false, reason: 'password', text: prepared.text, tried: 'typed' })
    expect(await checkImport(prepared.text, '')).toMatchObject({ ok: false, reason: 'password', tried: 'typed' })

    const check = await checkImport(prepared.text, PASSWORD)
    expect(check).toMatchObject({ ok: true, encrypted: true })
    if (!check.ok) return
    await restoreFromFile(check.file)
    const after = await readTables()
    for (const name of TABLE_NAMES) expect(sorted(after[name]), name).toEqual(sorted(before[name]))
    // Сама перевірка пароля на телефоні не запам'ятовує: це окрема дія.
    expect(await getExportPassword()).toBeNull()
  })

  it('телефон з іншим паролем спершу пробує свій, і введений має перевагу над запам\'ятаним', async () => {
    await setExportPassword(PASSWORD)
    const prepared = await prepareExport('0.10.0')
    await setExportPassword('зовсім інший пароль')
    expect(await checkImport(prepared.text)).toMatchObject({ ok: false, reason: 'password', tried: 'saved' })
    expect(await checkImport(prepared.text, PASSWORD)).toMatchObject({ ok: true, encrypted: true })
    // Введений неправильний пароль не підміняється запам'ятаним правильним.
    await setExportPassword(PASSWORD)
    expect(await checkImport(prepared.text, 'не той пароль')).toMatchObject({ ok: false, reason: 'password', tried: 'typed' })
  })

  it('той самий пароль, набраний на іншій клавіатурі, підходить', async () => {
    // «й» одним знаком і «и» з окремим значком: телефони записують ту саму літеру по-різному.
    await setExportPassword('пароль-й-1'.normalize('NFD'))
    expect(await getExportPassword()).toBe('пароль-й-1'.normalize('NFC'))
    const prepared = await prepareExport('0.10.0')
    await removeExportPassword()
    expect(await checkImport(prepared.text, 'пароль-й-1'.normalize('NFC'))).toMatchObject({ ok: true })
    expect(await checkImport(prepared.text, 'пароль-й-1'.normalize('NFD'))).toMatchObject({ ok: true })
  })

  it('пошкоджений і надто новий зашифрований файл не питають пароля', async () => {
    await setExportPassword(PASSWORD)
    const prepared = await prepareExport('0.10.0')
    const envelope = JSON.parse(prepared.text) as Record<string, unknown>

    expect(await checkImport(prepared.text.slice(0, prepared.text.length - 40))).toEqual({ ok: false, reason: 'damaged' })
    expect(await checkImport(JSON.stringify({ ...envelope, version: 2 }))).toEqual({ ok: false, reason: 'newer', formatVersion: 2 })
    // Змінений вміст: пароль правильний, але файл уже не той.
    const data = String(envelope.data)
    const swapped = data.slice(0, 100) + (data[100] === 'A' ? 'B' : 'A') + data.slice(101)
    expect(await checkImport(JSON.stringify({ ...envelope, data: swapped }))).toMatchObject({ ok: false, reason: 'password', tried: 'saved' })
  })

  it('зашифрований не-файл Finance відкривається паролем і тоді відхиляється як звичайний', async () => {
    const { encryptText } = await import('../lib/secretBox')
    const text = await encryptText('{"hello":"world"}', PASSWORD)
    expect(await checkImport(text, PASSWORD)).toEqual({ ok: false, reason: 'not-finance' })
  })

  it('прибраний пароль: наступний файл знову звичайний, старий лишається зашифрованим', async () => {
    await setExportPassword(PASSWORD)
    const old = await prepareExport('0.10.0')
    await removeExportPassword()
    expect(await getLocal('exportPassword')).toBeUndefined()
    expect((await prepareExport('0.10.0')).encrypted).toBe(false)
    expect(await checkImport(old.text)).toMatchObject({ ok: false, reason: 'password', tried: 'none' })
  })
})

describe('копія перед оновленням бази', () => {
  const name = 'finance-secret-copy-test'
  // Формат 4: ще без сценаріїв «Що якби».
  const { scenarios: _scenarios, ...v4 } = fake.tables

  /** База такою, якою її створював випуск 0.7.0, з паролем файлу чи без. */
  async function seedOld(password: unknown) {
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
    ])
    if (password !== undefined) await old.table('local').put({ key: 'exportPassword', value: password })
    old.close()
  }

  it('телефон із паролем отримує зашифровану копію, яку відкриває той самий пароль', async () => {
    await seedOld(PASSWORD)
    const pending = await checkMigration('0.10.0', name)
    expect(pending?.copy.encrypted).toBe(true)
    expect(isSecretText(pending!.copy.text)).toBe(true)
    expect(pending!.copy.text).not.toContain('transactions')

    await wipe()
    expect(await checkImport(pending!.copy.text)).toMatchObject({ ok: false, reason: 'password', tried: 'none' })
    const check = await checkImport(pending!.copy.text, PASSWORD)
    expect(check).toMatchObject({ ok: true, encrypted: true })
    if (check.ok) expect(check.file.tables.transactions).toHaveLength(fake.tables.transactions.length)
    await Dexie.delete(name)
  })

  it('без пароля чи з непридатним значенням копія звичайна', async () => {
    for (const password of [undefined, 42, '123']) {
      await seedOld(password)
      const pending = await checkMigration('0.10.0', name)
      expect(pending?.copy.encrypted, String(password)).toBe(false)
      expect(parseExport(pending!.copy.text).ok).toBe(true)
    }
    await Dexie.delete(name)
  })
})
