import { describe, expect, it } from 'vitest'
import {
  EXPORT_FORMAT,
  FORMAT_VERSION,
  buildExport,
  countRecords,
  exportFileName,
  isStale,
  parseExport,
  prepareRestore,
  rememberImport,
  serializeExport,
  type ExportFile,
} from './exchange'
import { generateFakeData } from './fakeData'
import { TABLE_NAMES, emptyTables } from './model'

const data = generateFakeData({ today: '2026-12-05', months: 3 })
const meta = {
  appVersion: '0.2.0',
  exportedAt: '2026-12-05T14:42:00.000Z',
  deviceId: 'device-a',
  memberId: data.meId,
}
const file = buildExport(data.tables, meta)
const clone = (): ExportFile => JSON.parse(serializeExport(file)) as ExportFile
const parse = (value: unknown) => parseExport(typeof value === 'string' ? value : JSON.stringify(value))

describe('buildExport', () => {
  it('має заголовок і всі таблиці', () => {
    expect(file.format).toBe(EXPORT_FORMAT)
    expect(file.formatVersion).toBe(FORMAT_VERSION)
    expect(file.appVersion).toBe('0.2.0')
    expect(file.deviceId).toBe('device-a')
    expect(file.memberId).toBe(data.meId)
    expect(Object.keys(file.tables).sort()).toEqual([...TABLE_NAMES].sort())
  })

  it('містить і видалені записи', () => {
    const tables = { ...data.tables, transactions: data.tables.transactions.map((t, i) => ({ ...t, deleted: i === 0 })) }
    const built = buildExport(tables, meta)
    expect(built.tables.transactions.filter((t) => t.deleted)).toHaveLength(1)
    expect(built.tables.transactions).toHaveLength(data.tables.transactions.length)
  })

  it('не ділить масиви з базою', () => {
    expect(file.tables.transactions).not.toBe(data.tables.transactions)
  })
})

describe('parseExport', () => {
  it('приймає власний файл без втрат', () => {
    const result = parse(serializeExport(file))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.file).toEqual(file)
  })

  it('порожня база — теж правильний файл', () => {
    expect(parse(buildExport(emptyTables(), meta)).ok).toBe(true)
  })

  it('не JSON', () => {
    expect(parse('привіт')).toEqual({ ok: false, reason: 'not-json' })
    expect(parse('')).toEqual({ ok: false, reason: 'not-json' })
  })

  it('чужий JSON', () => {
    expect(parse({ hello: 'world' })).toEqual({ ok: false, reason: 'not-finance' })
    expect(parse([1, 2, 3])).toEqual({ ok: false, reason: 'not-finance' })
    expect(parse('null')).toEqual({ ok: false, reason: 'not-finance' })
    expect(parse({ ...clone(), format: 'other-app' })).toEqual({ ok: false, reason: 'not-finance' })
  })

  it('новіший формат відхиляється з проханням оновити застосунок', () => {
    expect(parse({ ...clone(), formatVersion: FORMAT_VERSION + 1, future: true })).toEqual({
      ok: false,
      reason: 'newer',
      formatVersion: FORMAT_VERSION + 1,
    })
  })

  const broken: [string, (f: ExportFile) => void, RegExp][] = [
    ['дробова сума', (f) => (f.tables.transactions[0]!.amount = 10.5), /tables\.transactions\.0\.amount/],
    ['від\'ємна сума', (f) => (f.tables.transactions[0]!.amount = -5), /tables\.transactions\.0\.amount/],
    ['неіснуюча дата', (f) => (f.tables.transactions[0]!.date = '2026-02-30'), /tables\.transactions\.0\.date/],
    ['невідомий ритм', (f) => ((f.tables.transactions[0] as { rhythm: string }).rhythm = 'daily'), /rhythm/],
    ['курс із комою', (f) => (f.tables.rates[0]!.rate = '385,5'), /tables\.rates\.0\.rate/],
    ['нульовий курс', (f) => (f.tables.rates[0]!.rate = '0'), /tables\.rates\.0\.rate/],
    ['запис без версії', (f) => delete (f.tables.members[0] as { rev?: string }).rev, /tables\.members\.0\.rev/],
    ['колір не кольором', (f) => (f.tables.members[0]!.color = 'red'), /tables\.members\.0\.color/],
    ['день початку місяця 31', (f) => (f.tables.household[0]!.monthStarts[0]!.day = 31), /monthStarts\.0\.day/],
    ['два записи налаштувань', (f) => f.tables.household.push(f.tables.household[0]!), /tables\.household/],
    ['таблиці немає', (f) => delete (f.tables as { rates?: unknown }).rates, /tables\.rates/],
    ['немає телефона', (f) => delete (f as { deviceId?: string }).deviceId, /deviceId/],
    [
      'повторюваний id',
      (f) => (f.tables.transactions[1]!.id = f.tables.transactions[0]!.id),
      /tables\.transactions: record ids must be unique/,
    ],
  ]

  for (const [name, breakIt, where] of broken) {
    it(`пошкоджений файл: ${name}`, () => {
      const bad = clone()
      breakIt(bad)
      const result = parse(bad)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.reason).toBe('invalid')
        if (result.reason === 'invalid') expect(result.issues.join('\n')).toMatch(where)
      }
    })
  }

  it('показує не більше п\'яти проблем', () => {
    const bad = clone()
    for (const t of bad.tables.transactions) t.amount = -1
    const result = parse(bad)
    expect(!result.ok && result.reason === 'invalid' && result.issues.length).toBe(5)
  })

  it('зайві поля не ламають імпорт і не потрапляють у базу', () => {
    const extra = clone() as ExportFile & { note?: string }
    extra.note = 'x'
    ;(extra.tables.members[0] as { extra?: number }).extra = 1
    const result = parse(extra)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.file.tables.members[0]).not.toHaveProperty('extra')
  })
})

describe('exportFileName', () => {
  it('finance-РРРР-ММ-ДД-ГГХХ-<учасник>.json за місцевим часом', () => {
    expect(exportFileName(new Date(2026, 11, 5, 15, 42), 'Адам')).toBe('finance-2026-12-05-1542-Адам.json')
    expect(exportFileName(new Date(2026, 0, 9, 7, 5), 'Eve')).toBe('finance-2026-01-09-0705-Eve.json')
  })

  it('прибирає з імені все, крім літер і цифр', () => {
    expect(exportFileName(new Date(2026, 11, 5, 15, 42), 'Анна-Марія / №2 🙂')).toBe(
      'finance-2026-12-05-1542-Анна-Марія-2.json',
    )
    expect(exportFileName(new Date(2026, 11, 5, 15, 42), '../../etc')).toBe('finance-2026-12-05-1542-etc.json')
    expect(exportFileName(new Date(2026, 11, 5, 15, 42), '🙂')).toBe('finance-2026-12-05-1542-export.json')
    expect(exportFileName(new Date(2026, 11, 5, 15, 42), 'x'.repeat(80))).toHaveLength('finance-2026-12-05-1542-.json'.length + 24)
  })
})

describe('історія обмінів', () => {
  const history = { 'device-a': '2026-12-05T10:00:00.000Z' }

  it('файл, старіший за вже імпортований із того самого телефона, відхиляється', () => {
    expect(isStale({ deviceId: 'device-a', exportedAt: '2026-12-04T10:00:00.000Z' }, history)).toBe(true)
  })

  it('той самий або новіший файл і файл з іншого телефона приймаються', () => {
    expect(isStale({ deviceId: 'device-a', exportedAt: '2026-12-05T10:00:00.000Z' }, history)).toBe(false)
    expect(isStale({ deviceId: 'device-a', exportedAt: '2026-12-06T10:00:00.000Z' }, history)).toBe(false)
    expect(isStale({ deviceId: 'device-b', exportedAt: '2020-01-01T00:00:00.000Z' }, history)).toBe(false)
    expect(isStale({ deviceId: 'device-a', exportedAt: '2020-01-01T00:00:00.000Z' }, {})).toBe(false)
  })

  it('порівнює час, а не рядки', () => {
    expect(isStale({ deviceId: 'device-a', exportedAt: '2026-12-05T12:30:00+03:00' }, history)).toBe(true)
    expect(isStale({ deviceId: 'device-a', exportedAt: '2026-12-05T13:30:00+03:00' }, history)).toBe(false)
  })

  it('запам\'ятовує найновіший імпорт кожного телефона', () => {
    const next = rememberImport({ deviceId: 'device-b', exportedAt: '2026-12-01T00:00:00.000Z' }, history)
    expect(next).toEqual({ ...history, 'device-b': '2026-12-01T00:00:00.000Z' })
    expect(rememberImport({ deviceId: 'device-a', exportedAt: '2026-12-09T00:00:00.000Z' }, history)['device-a']).toBe(
      '2026-12-09T00:00:00.000Z',
    )
    expect(rememberImport({ deviceId: 'device-a', exportedAt: '2026-01-01T00:00:00.000Z' }, history)).toBe(history)
  })
})

describe('prepareRestore', () => {
  it('кожен запис стає копією з файлу: baseRev дорівнює rev', () => {
    const restored = prepareRestore(file.tables)
    for (const name of TABLE_NAMES) {
      expect(restored[name]).toHaveLength(file.tables[name].length)
      for (const record of restored[name]) expect(record.baseRev).toBe(record.rev)
    }
    expect(file.tables.transactions[0]!.baseRev).toBeNull()
    expect(restored.transactions[0]).toEqual({ ...file.tables.transactions[0], baseRev: file.tables.transactions[0]!.rev })
  })
})

describe('countRecords', () => {
  it('рахує записи без видалених', () => {
    const tables = { ...data.tables, members: data.tables.members.map((m, i) => ({ ...m, deleted: i < 2 })) }
    const counts = countRecords(tables)
    expect(counts.members).toBe(data.tables.members.length - 2)
    expect(counts.transactions).toBe(data.tables.transactions.length)
    expect(counts.household).toBe(1)
  })
})
