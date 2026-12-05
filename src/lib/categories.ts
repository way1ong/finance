import type { Category, Kind, Rhythm } from './model'
import { createRecord, type Stamp } from './record'

/**
 * Типи надходжень і витрат (категорії): початковий набір, дерево з двох рівнів,
 * правила прибирання й порядку.
 */

interface PresetChild {
  key: string
  emoji: string
  rhythm: Rhythm
}

interface Preset extends PresetChild {
  kind: Kind
  children?: PresetChild[]
}

/** Початковий набір. Назви лежать у словниках під ключами `category.<kind>.<key>`. */
export const CATEGORY_PRESETS: readonly Preset[] = [
  {
    kind: 'expense',
    key: 'housing',
    emoji: '🏠',
    rhythm: 'fixed',
    children: [
      { key: 'rent', emoji: '🔑', rhythm: 'fixed' },
      { key: 'utilities', emoji: '💡', rhythm: 'fixed' },
      { key: 'telecom', emoji: '📶', rhythm: 'fixed' },
    ],
  },
  {
    kind: 'expense',
    key: 'food',
    emoji: '🍽️',
    rhythm: 'variable',
    children: [
      { key: 'groceries', emoji: '🛒', rhythm: 'variable' },
      { key: 'cafe', emoji: '☕', rhythm: 'variable' },
    ],
  },
  {
    kind: 'expense',
    key: 'car',
    emoji: '🚗',
    rhythm: 'variable',
    children: [
      { key: 'fuel', emoji: '⛽', rhythm: 'variable' },
      { key: 'insurance', emoji: '🛡️', rhythm: 'periodic' },
      { key: 'service', emoji: '🔧', rhythm: 'periodic' },
    ],
  },
  {
    kind: 'expense',
    key: 'pets',
    emoji: '🐾',
    rhythm: 'variable',
    children: [
      { key: 'petfood', emoji: '🦴', rhythm: 'variable' },
      { key: 'vet', emoji: '💉', rhythm: 'periodic' },
    ],
  },
  { kind: 'expense', key: 'loans', emoji: '🏦', rhythm: 'fixed' },
  { kind: 'expense', key: 'subscriptions', emoji: '🔁', rhythm: 'fixed' },
  { kind: 'expense', key: 'health', emoji: '💊', rhythm: 'variable' },
  { kind: 'expense', key: 'clothes', emoji: '👕', rhythm: 'variable' },
  { kind: 'expense', key: 'home', emoji: '🧹', rhythm: 'variable' },
  { kind: 'expense', key: 'leisure', emoji: '🎉', rhythm: 'variable' },
  { kind: 'expense', key: 'other', emoji: '📦', rhythm: 'oneoff' },
  { kind: 'income', key: 'salary', emoji: '💼', rhythm: 'fixed' },
  { kind: 'income', key: 'business', emoji: '📈', rhythm: 'variable' },
  { kind: 'income', key: 'other', emoji: '➕', rhythm: 'oneoff' },
]

/**
 * Версія початкового набору. Усі початкові типи мають сталі `id` і цю версію `rev`,
 * тому два телефони, що почали окремо, при злитті не отримують ні дублів, ні конфліктів.
 */
export const SEED_REV = 'seed-1'

/**
 * Час створення початкових типів. Їх створює застосунок, а не людина, тому автора немає,
 * а час сталий: на всіх телефонах ці записи однакові до останнього поля.
 */
export const SEED_TIME = '2026-01-01T00:00:00.000Z'

export const presetId = (presetKey: string) => `preset.${presetKey}`

/** Усі ключі початкових типів: `expense.food`, `expense.food.groceries`, … */
export function presetKeys(): string[] {
  return CATEGORY_PRESETS.flatMap((p) => [
    `${p.kind}.${p.key}`,
    ...(p.children ?? []).map((c) => `${p.kind}.${p.key}.${c.key}`),
  ])
}

/** Початкові типи для нової бази: однакові на кожному телефоні. */
export function seedCategories(): Category[] {
  const seedStamp: Stamp = { by: null, now: SEED_TIME, rev: () => SEED_REV }
  const out: Category[] = []
  const counters: Record<Kind, number> = { expense: 0, income: 0 }
  for (const preset of CATEGORY_PRESETS) {
    const presetKey = `${preset.kind}.${preset.key}`
    const make = (key: string, source: PresetChild, parentId: string | null, order: number) =>
      createRecord<Category>(
        {
          name: null,
          presetKey: key,
          emoji: source.emoji,
          parentId,
          kind: preset.kind,
          defaultRhythm: source.rhythm,
          defaultMemberId: null,
          order,
          archived: false,
        },
        seedStamp,
        presetId(key),
      )
    out.push(make(presetKey, preset, null, ++counters[preset.kind] * 10))
    preset.children?.forEach((child, i) =>
      out.push(make(`${presetKey}.${child.key}`, child, presetId(presetKey), (i + 1) * 10)),
    )
  }
  return out
}

/** Назва типу: власна або переклад початкової. `translate` повертає `null`, якщо ключа немає. */
export function categoryLabel(category: Category, translate: (presetKey: string) => string | null): string {
  const own = category.name?.trim()
  if (own) return own
  return (category.presetKey && translate(category.presetKey)) || category.presetKey || '?'
}

const byOrder = (a: Category, b: Category) =>
  a.order - b.order || (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1)

export interface CategoryNode {
  category: Category
  children: Category[]
}

export interface TreeOptions {
  /** Показувати й архівні типи (екран налаштувань). */
  includeArchived?: boolean
}

/**
 * Дерево типів одного виду. Видалені пропускаються; підтип, чий батько зник,
 * схований в архів або сам є підтипом, показується на верхньому рівні, щоб не загубитися.
 */
export function buildTree(categories: readonly Category[], kind: Kind, options: TreeOptions = {}): CategoryNode[] {
  const visible = categories.filter((c) => !c.deleted && c.kind === kind && (options.includeArchived || !c.archived))
  const shown = new Map(visible.map((c) => [c.id, c]))
  const isChild = (c: Category) => {
    const parent = c.parentId ? shown.get(c.parentId) : undefined
    return Boolean(parent && !parent.parentId)
  }
  const tops = visible.filter((c) => !isChild(c)).sort(byOrder)
  return tops.map((category) => ({
    category,
    children: visible.filter((c) => isChild(c) && c.parentId === category.id).sort(byOrder),
  }))
}

/** Сам тип і його підтипи (для фільтра й підсумків). */
export function withChildren(categories: readonly Category[], id: string): Set<string> {
  const ids = new Set([id])
  for (const c of categories) if (c.parentId === id && !c.deleted) ids.add(c.id)
  return ids
}

/** Тип верхнього рівня, до якого належить запис: батько підтипу або сам тип. */
export function topLevelId(byId: ReadonlyMap<string, Category>, id: string): string {
  const category = byId.get(id)
  const parent = category?.parentId ? byId.get(category.parentId) : undefined
  return parent && !parent.deleted && !parent.parentId ? parent.id : id
}

export function indexById<T extends { id: string }>(items: readonly T[]): Map<string, T> {
  return new Map(items.map((item) => [item.id, item]))
}

/** Порядковий номер для нового типу: в кінець свого рівня. */
export function nextOrder(categories: readonly Category[], kind: Kind, parentId: string | null): number {
  const siblings = categories.filter((c) => !c.deleted && c.kind === kind && c.parentId === parentId)
  return siblings.reduce((max, c) => Math.max(max, c.order), 0) + 10
}

export interface RemovalPlan {
  /** Типи без записів: отримують `deleted`. */
  remove: string[]
  /** Типи із записами: архівуються й лишаються в історії. */
  archive: string[]
}

/**
 * Що станеться, якщо прибрати тип. Правило застосовується до типу й кожного підтипу окремо;
 * батько архівується, якщо лишається хоч один його підтип.
 */
export function planRemoval(categories: readonly Category[], usedIds: ReadonlySet<string>, id: string): RemovalPlan {
  const plan: RemovalPlan = { remove: [], archive: [] }
  const children = categories.filter((c) => c.parentId === id && !c.deleted)
  for (const child of children) (usedIds.has(child.id) ? plan.archive : plan.remove).push(child.id)
  const keepParent = usedIds.has(id) || plan.archive.length > 0
  ;(keepParent ? plan.archive : plan.remove).push(id)
  return plan
}

/**
 * Пересуває тип на одну позицію серед сусідів його рівня.
 * Повертає нові значення `order` лише для записів, що змінилися.
 */
export function reorder(siblings: readonly Category[], id: string, direction: -1 | 1): { id: string; order: number }[] {
  const sorted = [...siblings].sort(byOrder)
  const from = sorted.findIndex((c) => c.id === id)
  const to = from + direction
  if (from < 0 || to < 0 || to >= sorted.length) return []
  const moved = [...sorted]
  ;[moved[from], moved[to]] = [moved[to]!, moved[from]!]
  return moved
    .map((c, i) => ({ id: c.id, order: (i + 1) * 10, before: c.order }))
    .filter((c) => c.order !== c.before)
    .map(({ id: cid, order }) => ({ id: cid, order }))
}

/** Емодзі на вибір для типу; своє можна ввести з клавіатури телефона. */
export const CATEGORY_EMOJI: readonly string[] = [
  '🏠', '🛒', '🍽️', '☕', '🚗', '⛽', '🚌', '🐾', '💳', '📺',
  '💊', '👕', '🧹', '🎉', '🎁', '✈️', '📚', '🧸', '💡', '📱',
  '🏦', '🛠️', '💇', '⚽', '💼', '🧾', '💰', '📈', '🎓', '📦',
]

/** Чи можна зробити тип підтипом: рівнів лише два, тож тип із власними підтипами лишається верхнім. */
export function canBecomeChild(categories: readonly Category[], id: string): boolean {
  return !categories.some((c) => c.parentId === id && !c.deleted)
}

/** Типи, які можна вибрати батьком для `id`: верхній рівень того самого виду, крім нього самого. */
export function parentOptions(categories: readonly Category[], kind: Kind, id: string | null): Category[] {
  return categories.filter((c) => !c.deleted && !c.archived && c.kind === kind && !c.parentId && c.id !== id).sort(byOrder)
}
