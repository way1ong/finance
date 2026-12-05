import { describe, expect, it } from 'vitest'
import type { Member } from './model'
import { createRecord, deleteRecord, newRev, undeleteRecord, updateRecord, type Stamp } from './record'

const stamp = (by: string, now: string): Stamp => ({ by, now })
const data = { name: 'Адам', kind: 'adult' as const, emoji: '🧑', color: '#000', archived: false }

describe('спільні поля запису', () => {
  it('новий запис: id, версія, автор, без baseRev', () => {
    const m = createRecord<Member>(data, stamp('me', '2026-12-05T10:00:00.000Z'))
    expect(m.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(m.rev).toHaveLength(12)
    expect(m.baseRev).toBeNull()
    expect(m.createdBy).toBe('me')
    expect(m.updatedBy).toBe('me')
    expect(m.createdAt).toBe('2026-12-05T10:00:00.000Z')
    expect(m.deleted).toBe(false)
    expect(m.name).toBe('Адам')
  })

  it('сталий id і підмінені генератори', () => {
    const m = createRecord<Member>(data, { by: null, now: 'T', uid: () => 'u1', rev: () => 'r1' }, 'fixed')
    expect(m.id).toBe('fixed')
    expect(m.rev).toBe('r1')
    expect(createRecord<Member>(data, { by: null, now: 'T', uid: () => 'u1' }).id).toBe('u1')
  })

  it('правка змінює версію, час і автора правки, але не baseRev і не автора запису', () => {
    const m = { ...createRecord<Member>(data, stamp('me', 'T1')), baseRev: 'base' }
    const next = updateRecord(m, { name: 'Адам II' }, stamp('other', 'T2'))
    expect(next.name).toBe('Адам II')
    expect(next.rev).not.toBe(m.rev)
    expect(next.baseRev).toBe('base')
    expect(next.updatedAt).toBe('T2')
    expect(next.updatedBy).toBe('other')
    expect(next.createdBy).toBe('me')
    expect(next.createdAt).toBe('T1')
    expect(m.name).toBe('Адам')
  })

  it('порожня правка не створює нової версії', () => {
    const m = createRecord<Member>(data, stamp('me', 'T1'))
    expect(updateRecord(m, { name: 'Адам', archived: false }, stamp('other', 'T2'))).toBe(m)
    expect(updateRecord(m, {}, stamp('other', 'T2'))).toBe(m)
  })

  it('видалення — позначка з новою версією; повторне видалення нічого не змінює', () => {
    const m = createRecord<Member>(data, stamp('me', 'T1'))
    const gone = deleteRecord(m, stamp('me', 'T2'))
    expect(gone.deleted).toBe(true)
    expect(gone.rev).not.toBe(m.rev)
    expect(gone.name).toBe('Адам')
    expect(deleteRecord(gone, stamp('me', 'T3'))).toBe(gone)
    const back = undeleteRecord(gone, stamp('me', 'T4'))
    expect(back.deleted).toBe(false)
    expect(back.rev).not.toBe(gone.rev)
    expect(undeleteRecord(back, stamp('me', 'T5'))).toBe(back)
  })

  it('версії випадкові', () => {
    const revs = new Set(Array.from({ length: 500 }, newRev))
    expect(revs.size).toBe(500)
    for (const rev of revs) expect(rev).toMatch(/^[0-9a-z]{12}$/)
  })
})
