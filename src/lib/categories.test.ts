import { describe, expect, it } from 'vitest'
import {
  CATEGORY_PRESETS,
  SEED_REV,
  SEED_TIME,
  buildTree,
  canBecomeChild,
  categoryLabel,
  indexById,
  nextOrder,
  parentOptions,
  planRemoval,
  presetId,
  presetKeys,
  reorder,
  seedCategories,
  topLevelId,
  withChildren,
} from './categories'
import type { Category } from './model'
import { createRecord, type Stamp } from './record'

const stamp: Stamp = { by: 'me', now: '2026-12-05T10:00:00.000Z' }
let n = 0
const cat = (over: Partial<Category>): Category => ({
  ...createRecord<Category>(
    {
      name: `c${++n}`,
      presetKey: null,
      emoji: '🙂',
      parentId: null,
      kind: 'expense',
      defaultRhythm: 'variable',
      defaultMemberId: null,
      order: n * 10,
      archived: false,
    },
    { ...stamp, uid: () => `c${n}`, rev: () => 'r' },
  ),
  ...over,
})

describe('початкові типи', () => {
  const seeded = seedCategories()

  it('дає набір зі специфікації: 11 витратних і 3 дохідних верхнього рівня', () => {
    const top = seeded.filter((c) => !c.parentId)
    expect(top.filter((c) => c.kind === 'expense')).toHaveLength(11)
    expect(top.filter((c) => c.kind === 'income')).toHaveLength(3)
    expect(seeded.filter((c) => c.parentId)).toHaveLength(10)
    expect(seeded).toHaveLength(presetKeys().length)
  })

  it('має сталі id, версію, час і не має автора: два телефони отримують однакові записи', () => {
    expect(seedCategories()).toEqual(seeded)
    expect(new Set(seeded.map((c) => c.id)).size).toBe(seeded.length)
    for (const c of seeded) {
      expect(c.rev).toBe(SEED_REV)
      expect(c.id).toBe(presetId(c.presetKey!))
      expect(c.name).toBeNull()
      expect(c.baseRev).toBeNull()
      expect(c.createdAt).toBe(SEED_TIME)
      expect(c.updatedAt).toBe(SEED_TIME)
      expect(c.createdBy).toBeNull()
      expect(c.updatedBy).toBeNull()
    }
  })

  it('щеплення періодичні, корм регулярний, обидва в «Тварини»', () => {
    const byId = indexById(seeded)
    const vet = byId.get('preset.expense.pets.vet')!
    const food = byId.get('preset.expense.pets.petfood')!
    expect(vet.defaultRhythm).toBe('periodic')
    expect(food.defaultRhythm).toBe('variable')
    expect(vet.parentId).toBe('preset.expense.pets')
    expect(food.parentId).toBe('preset.expense.pets')
  })

  it('усі ключі унікальні', () => {
    expect(new Set(presetKeys()).size).toBe(presetKeys().length)
    expect(CATEGORY_PRESETS.length).toBe(14)
  })
})

describe('categoryLabel', () => {
  const translate = (key: string) => (key === 'expense.food' ? 'Їжа' : null)

  it('власна назва має перевагу над перекладом', () => {
    expect(categoryLabel(cat({ name: 'Харчі', presetKey: 'expense.food' }), translate)).toBe('Харчі')
  })

  it('без власної назви показує переклад', () => {
    expect(categoryLabel(cat({ name: null, presetKey: 'expense.food' }), translate)).toBe('Їжа')
    expect(categoryLabel(cat({ name: '  ', presetKey: 'expense.food' }), translate)).toBe('Їжа')
  })

  it('невідомий ключ не лишає порожнього місця', () => {
    expect(categoryLabel(cat({ name: null, presetKey: 'expense.gone' }), translate)).toBe('expense.gone')
    expect(categoryLabel(cat({ name: null, presetKey: null }), translate)).toBe('?')
  })
})

describe('buildTree', () => {
  const a = cat({ id: 'a', order: 20 })
  const b = cat({ id: 'b', order: 10 })
  const a1 = cat({ id: 'a1', parentId: 'a', order: 20 })
  const a2 = cat({ id: 'a2', parentId: 'a', order: 10 })
  const arch = cat({ id: 'arch', order: 30, archived: true })
  const gone = cat({ id: 'gone', order: 40, deleted: true })
  const inc = cat({ id: 'inc', kind: 'income' })
  const orphan = cat({ id: 'orphan', parentId: 'gone', order: 50 })
  const all = [a, b, a1, a2, arch, gone, inc, orphan]

  it('сортує за порядком і ховає архівні, видалені й інший вид', () => {
    const tree = buildTree(all, 'expense')
    expect(tree.map((n) => n.category.id)).toEqual(['b', 'a', 'orphan'])
    expect(tree[1]!.children.map((c) => c.id)).toEqual(['a2', 'a1'])
    expect(buildTree(all, 'income').map((n) => n.category.id)).toEqual(['inc'])
  })

  it('з архівними для екрана налаштувань', () => {
    expect(buildTree(all, 'expense', { includeArchived: true }).map((n) => n.category.id)).toEqual([
      'b',
      'a',
      'arch',
      'orphan',
    ])
  })

  it('чинний підтип архівного батька не губиться: у формі він стає на верхній рівень', () => {
    const p = cat({ id: 'p', archived: true })
    const child = cat({ id: 'pc', parentId: 'p' })
    const tree = buildTree([p, child], 'expense')
    expect(tree.map((n) => n.category.id)).toEqual(['pc'])
    expect(tree[0]!.children).toEqual([])
    const full = buildTree([p, child], 'expense', { includeArchived: true })
    expect(full).toHaveLength(1)
    expect(full[0]!.children.map((c) => c.id)).toEqual(['pc'])
  })

  it('архівний підтип чинного батька у формі схований', () => {
    const p = cat({ id: 'p2' })
    const child = cat({ id: 'p2c', parentId: 'p2', archived: true })
    expect(buildTree([p, child], 'expense')[0]!.children).toEqual([])
    expect(buildTree([p, child], 'expense', { includeArchived: true })[0]!.children.map((c) => c.id)).toEqual(['p2c'])
  })
})

describe('допоміжні', () => {
  const a = cat({ id: 'a' })
  const a1 = cat({ id: 'a1', parentId: 'a' })
  const a2 = cat({ id: 'a2', parentId: 'a', deleted: true })
  const b = cat({ id: 'b' })
  const all = [a, a1, a2, b]

  it('withChildren: тип і його живі підтипи', () => {
    expect([...withChildren(all, 'a')]).toEqual(['a', 'a1'])
    expect([...withChildren(all, 'b')]).toEqual(['b'])
  })

  it('topLevelId: підтип згортається до батька', () => {
    const byId = indexById(all)
    expect(topLevelId(byId, 'a1')).toBe('a')
    expect(topLevelId(byId, 'a')).toBe('a')
    expect(topLevelId(byId, 'missing')).toBe('missing')
  })

  it('nextOrder ставить у кінець свого рівня', () => {
    const x = cat({ id: 'x', order: 70 })
    const x1 = cat({ id: 'x1', parentId: 'x', order: 30 })
    expect(nextOrder([x, x1], 'expense', null)).toBe(80)
    expect(nextOrder([x, x1], 'expense', 'x')).toBe(40)
    expect(nextOrder([x, x1], 'income', null)).toBe(10)
  })

  it('два рівні: тип із підтипами не може стати підтипом', () => {
    expect(canBecomeChild(all, 'a')).toBe(false)
    expect(canBecomeChild(all, 'b')).toBe(true)
    expect(parentOptions(all, 'expense', 'b').map((c) => c.id)).toEqual(['a'])
    expect(parentOptions(all, 'expense', null).map((c) => c.id)).toEqual(['a', 'b'])
  })
})

describe('planRemoval', () => {
  const p = cat({ id: 'p' })
  const c1 = cat({ id: 'c1', parentId: 'p' })
  const c2 = cat({ id: 'c2', parentId: 'p' })
  const solo = cat({ id: 'solo' })
  const all = [p, c1, c2, solo]

  it('тип без записів видаляється разом із порожніми підтипами', () => {
    expect(planRemoval(all, new Set(), 'p')).toEqual({ remove: ['c1', 'c2', 'p'], archive: [] })
    expect(planRemoval(all, new Set(), 'solo')).toEqual({ remove: ['solo'], archive: [] })
  })

  it('тип із записами архівується', () => {
    expect(planRemoval(all, new Set(['solo']), 'solo')).toEqual({ remove: [], archive: ['solo'] })
    expect(planRemoval(all, new Set(['p']), 'p')).toEqual({ remove: ['c1', 'c2'], archive: ['p'] })
  })

  it('батько лишається в архіві, якщо записи є в підтипі', () => {
    expect(planRemoval(all, new Set(['c2']), 'p')).toEqual({ remove: ['c1'], archive: ['c2', 'p'] })
  })

  it('підтип прибирається сам, батька не чіпає', () => {
    expect(planRemoval(all, new Set(['c1']), 'c1')).toEqual({ remove: [], archive: ['c1'] })
    expect(planRemoval(all, new Set(), 'c1')).toEqual({ remove: ['c1'], archive: [] })
  })
})

describe('reorder', () => {
  const s = [cat({ id: 'x', order: 10 }), cat({ id: 'y', order: 20 }), cat({ id: 'z', order: 30 })]

  it('міняє місцями із сусідом і повертає лише змінені', () => {
    expect(reorder(s, 'y', -1)).toEqual([
      { id: 'y', order: 10 },
      { id: 'x', order: 20 },
    ])
    expect(reorder(s, 'y', 1)).toEqual([
      { id: 'z', order: 20 },
      { id: 'y', order: 30 },
    ])
  })

  it('на краю списку нічого не робить', () => {
    expect(reorder(s, 'x', -1)).toEqual([])
    expect(reorder(s, 'z', 1)).toEqual([])
    expect(reorder(s, 'nope', 1)).toEqual([])
  })

  it('вирівнює однакові номери порядку', () => {
    const same = [cat({ id: 'k', order: 10, createdAt: 'a' }), cat({ id: 'l', order: 10, createdAt: 'b' })]
    // «l» стає першим і лишається з номером 10, тож змінюється тільки «k».
    expect(reorder(same, 'l', -1)).toEqual([{ id: 'k', order: 20 }])
  })
})
