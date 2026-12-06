import { describe, expect, it } from 'vitest'
import {
  MEMBER_COLORS,
  defaultEmoji,
  groupMembers,
  isPerson,
  memberRemoval,
  nextColor,
  selectableMembers,
  sortMembers,
} from './members'
import type { Member } from './model'

let n = 0
const member = (over: Partial<Member>): Member => ({
  id: `m${++n}`,
  rev: 'r',
  baseRev: null,
  createdAt: `2026-01-01T00:00:${String(n).padStart(2, '0')}Z`,
  updatedAt: '',
  createdBy: null,
  updatedBy: null,
  deleted: false,
  name: `M${n}`,
  kind: 'adult',
  emoji: '🧑',
  color: MEMBER_COLORS[0]!,
  archived: false,
  ...over,
})

describe('персонажі', () => {
  const cat = member({ id: 'cat', kind: 'pet' })
  const kid = member({ id: 'kid', kind: 'child' })
  const eve = member({ id: 'eve', kind: 'adult' })
  const adam = member({ id: 'adam', kind: 'adult', createdAt: '2025-01-01T00:00:00Z' })
  const old = member({ id: 'old', kind: 'pet', archived: true })
  const gone = member({ id: 'gone', deleted: true })
  const all = [cat, kid, eve, adam, old, gone]

  it('сортує: дорослі, діти, тварини, усередині за часом створення', () => {
    expect(sortMembers([cat, kid, eve, adam]).map((m) => m.id)).toEqual(['adam', 'eve', 'kid', 'cat'])
  })

  it('ділить на людей, тварин і архів', () => {
    const groups = groupMembers(all)
    expect(groups.people.map((m) => m.id)).toEqual(['adam', 'eve', 'kid'])
    expect(groups.pets.map((m) => m.id)).toEqual(['cat'])
    expect(groups.archived.map((m) => m.id)).toEqual(['old'])
  })

  it('у формі запису немає архівних, крім уже вибраного', () => {
    expect(selectableMembers(all).map((m) => m.id)).toEqual(['adam', 'eve', 'kid', 'cat'])
    expect(selectableMembers(all, 'old').map((m) => m.id)).toEqual(['adam', 'eve', 'kid', 'cat', 'old'])
    expect(selectableMembers(all, 'gone').map((m) => m.id)).not.toContain('gone')
  })

  it('тварина не може бути «мною»', () => {
    expect(isPerson(cat)).toBe(false)
    expect(isPerson(kid)).toBe(true)
    expect(defaultEmoji('pet')).toBe('🐶')
  })

  it('пропонує вільний колір', () => {
    expect(nextColor([])).toBe(MEMBER_COLORS[0])
    expect(nextColor([member({ color: MEMBER_COLORS[0]! })])).toBe(MEMBER_COLORS[1])
    expect(nextColor([member({ color: MEMBER_COLORS[0]!, deleted: true })])).toBe(MEMBER_COLORS[0])
    const full = MEMBER_COLORS.map((color) => member({ color }))
    expect(MEMBER_COLORS).toContain(nextColor(full))
  })

  it('прибирання: із записами — в архів, без записів — видалення', () => {
    expect(memberRemoval(true)).toBe('archive')
    expect(memberRemoval(false)).toBe('remove')
  })
})
