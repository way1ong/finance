import {
  TABLE_NAMES,
  type Budget,
  type Category,
  type Goal,
  type GoalEntry,
  type Member,
  type Occurrence,
  type PlanItem,
  type Scenario,
  type SyncFields,
  type TableName,
  type Tables,
  type Transaction,
} from './model'
import { bumpRev, deleteRecord, undeleteRecord, type Stamp } from './record'
import { scenarioHolds } from './scenario'

/**
 * Злиття файлу обміну з базою телефона (розділ «Обмін файлом і злиття» в SPEC.md).
 * `planMerge` розкладає записи файлу на групи за таблицею правил, `applyMerge` виконує
 * вибір користувача й повертає, що зберегти. Бази ці функції не читають і не пишуть.
 */

/** Будь-який запис будь-якої таблиці, що синхронізується. */
export type AnyRecord = Tables[TableName][number]

/** Рядок таблиці правил, що спрацював. */
export type MergeRule = 1 | 2 | 3 | 4 | 5 | 6 | 7

export type MergeAction =
  /** Запису в мене немає. */
  | 'add'
  /** Версії однакові. */
  | 'same'
  /** Версія з файлу новіша за мою. */
  | 'theirs'
  /** Моя версія новіша. */
  | 'mine'
  /** Запис змінили обоє. */
  | 'conflict'

export interface Verdict {
  rule: MergeRule
  action: MergeAction
}

type Versions = Pick<SyncFields, 'rev' | 'baseRev'>

/**
 * Таблиця правил: перевіряються згори донизу, спрацьовує перше.
 *
 * Правило 6 потрібне, бо телефон не знає, чи другий уже прочитав його файл: А надіслав
 * запис, потім виправив його, а `baseRev` у нього ще старий. Якщо ж у файлі `rev` дорівнює
 * `baseRev`, другий телефон після останнього обміну запис не чіпав, тож змінив його лише я.
 */
export function classify(local: Versions | undefined, incoming: Versions): Verdict {
  if (!local) return { rule: 1, action: 'add' }
  if (incoming.rev === local.rev) return { rule: 2, action: 'same' }
  if (local.rev === local.baseRev) return { rule: 3, action: 'theirs' }
  if (incoming.baseRev === local.rev) return { rule: 4, action: 'theirs' }
  if (local.baseRev === incoming.rev) return { rule: 5, action: 'mine' }
  if (incoming.rev === incoming.baseRev) return { rule: 6, action: 'mine' }
  return { rule: 7, action: 'conflict' }
}

/** Групи на екрані імпорту, у порядку підсумку. */
export const MERGE_GROUPS = ['new', 'changed', 'deleted', 'conflict', 'duplicate'] as const
export type MergeGroup = (typeof MERGE_GROUPS)[number]

/**
 * Вибір для запису. Для можливого дубля: `accept` — лишити обидва записи,
 * `keep` — «це дубль», лишається тільки мій.
 */
export type MergeChoice = 'accept' | 'keep' | 'skip'

/** Що можна вибрати в кожній групі. Новий запис нема чим замінити, тому «Лишити мою» там немає. */
export const GROUP_CHOICES: Record<MergeGroup, readonly MergeChoice[]> = {
  new: ['accept', 'skip'],
  changed: ['accept', 'keep', 'skip'],
  deleted: ['accept', 'keep', 'skip'],
  conflict: ['accept', 'keep', 'skip'],
  duplicate: ['accept', 'keep', 'skip'],
}

export interface MergeItem {
  /**
   * Ключ вибору: таблиця, запис і обидві версії. Вибір діє лише на ту пару версій,
   * яку бачив користувач: якщо запис тим часом змінився, вибір не застосовується.
   */
  key: string
  table: TableName
  group: MergeGroup
  rule: MergeRule
  /** Версія з файлу. */
  incoming: AnyRecord
  /** Моя версія; `null` для нових записів і можливих дублів. */
  local: AnyRecord | null
  /** Для можливого дубля: мій запис, на який схожий запис із файлу. */
  twin: Transaction | null
  /** Поля, якими версії відрізняються, без службових. */
  diff: string[]
  /** Вибір за замовчуванням; `null` — вибір обов'язковий. */
  defaultChoice: MergeChoice | null
}

export interface Put {
  table: TableName
  record: AnyRecord
}

export interface MergePlan {
  items: MergeItem[]
  /** Записи, що зберігаються без показу: правило 2, видалені, яких у мене немає, однакові за вмістом. */
  silent: Put[]
  counts: Record<MergeGroup, number>
  /** Чому злити не можна. Інша базова валюта: суми записів зафіксовані в різних валютах. */
  blocked: 'base-currency' | null
  /** Облік на двох телефонах почато окремо: спільні налаштування створено на кожному своє. */
  separateStart: boolean
}

/** Службові поля: у порівнянні вмісту не беруть участі. */
const META: ReadonlySet<string> = new Set(['id', 'rev', 'baseRev', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy'])

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((key) => sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
}

/** Поля, якими відрізняються дві версії запису. Позначка `deleted` теж рахується. */
export function differingFields(a: AnyRecord, b: AnyRecord): string[] {
  const left = a as unknown as Record<string, unknown>
  const right = b as unknown as Record<string, unknown>
  const keys = new Set([...Object.keys(left), ...Object.keys(right)])
  return [...keys].filter((key) => !META.has(key) && !sameValue(left[key], right[key]))
}

/** Запис як копія запису з файлу: правило «Прийняти». */
const accepted = <R extends AnyRecord>(record: R): R => ({ ...record, baseRev: record.rev })

const TABLE_ORDER: Record<TableName, number> = {
  household: 0,
  members: 1,
  categories: 2,
  rates: 3,
  balanceChecks: 4,
  planItems: 5,
  budgets: 6,
  occurrences: 7,
  goals: 8,
  goalEntries: 9,
  scenarios: 10,
  transactions: 11,
}

/**
 * День запису для порядку показу: записи й звірки — за датою, винятки плану — за датою разу,
 * курси — за датою початку.
 */
function dayOf(record: AnyRecord): string {
  if ('date' in record && record.date) return record.date
  if ('dueDate' in record && record.dueDate) return record.dueDate
  if ('fromDate' in record) return record.fromDate
  return ''
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Спершу налаштування й довідники, далі записи: найновіші зверху. */
function byDisplayOrder(a: MergeItem, b: MergeItem): number {
  return (
    TABLE_ORDER[a.table] - TABLE_ORDER[b.table] ||
    compare(dayOf(b.incoming), dayOf(a.incoming)) ||
    compare(b.incoming.createdAt, a.incoming.createdAt) ||
    compare(a.incoming.id, b.incoming.id)
  )
}

/** Чим має збігатися новий запис із моїм, щоб вважатися можливим дублем. */
const twinKey = (t: Transaction) => [t.date, t.kind, t.amount, t.currency, t.categoryId].join('|')

const byCreation = (a: SyncFields, b: SyncFields) => compare(a.createdAt, b.createdAt) || compare(a.id, b.id)

/** Чому файл не можна злити з базою; `null` — можна. */
export function mergeBlocker(local: Tables, incoming: Tables): MergePlan['blocked'] {
  const home = local.household[0]
  const theirHome = incoming.household[0]
  return home && theirHome && home.baseCurrency !== theirHome.baseCurrency ? 'base-currency' : null
}

/**
 * Розкладає записи файлу на групи. `local` — база телефона, `incoming` — таблиці файлу.
 * Записів, яких у файлі немає, злиття не чіпає: другий телефон отримає їх із мого файлу.
 */
export function planMerge(local: Tables, incoming: Tables): MergePlan {
  const plan: MergePlan = {
    items: [],
    silent: [],
    counts: { new: 0, changed: 0, deleted: 0, conflict: 0, duplicate: 0 },
    blocked: null,
    separateStart: false,
  }
  const home = local.household[0]
  const theirHome = incoming.household[0]
  plan.blocked = mergeBlocker(local, incoming)
  if (plan.blocked) return plan
  plan.separateStart = Boolean(
    home && theirHome && home.rev !== theirHome.rev && home.baseRev === null && theirHome.baseRev === null,
  )

  const add = (
    table: TableName,
    group: MergeGroup,
    rule: MergeRule,
    theirs: AnyRecord,
    mine: AnyRecord | null,
    defaultChoice: MergeChoice | null,
    twin: Transaction | null = null,
  ) => {
    plan.items.push({
      key: `${table}:${theirs.id}:${theirs.rev}:${mine?.rev ?? ''}`,
      table,
      group,
      rule,
      incoming: theirs,
      local: mine,
      twin,
      diff: mine ? differingFields(mine, theirs) : [],
      defaultChoice,
    })
  }

  // Мої чинні записи, про які другий телефон ще не знає: лише вони можуть мати дубль у файлі.
  const knownToFile = new Set(incoming.transactions.map((t) => t.id))
  const twins = new Map<string, Transaction[]>()
  for (const mine of local.transactions.filter((t) => !t.deleted && !knownToFile.has(t.id)).sort(byCreation)) {
    const key = twinKey(mine)
    twins.set(key, [...(twins.get(key) ?? []), mine])
  }

  for (const table of TABLE_NAMES) {
    const mineById = new Map<string, AnyRecord>((local[table] as AnyRecord[]).map((record) => [record.id, record]))
    // Сталий порядок: від нього залежить, якому з однакових записів дістанеться пара-дубль.
    for (const theirs of [...(incoming[table] as AnyRecord[])].sort(byCreation)) {
      const mine = mineById.get(theirs.id)
      const { rule, action } = classify(mine, theirs)
      if (!mine) {
        // Видалений запис, якого в мене немає, зберігається без показу: він уже нікому не потрібен.
        if (theirs.deleted) plan.silent.push({ table, record: accepted(theirs) })
        else {
          const twin = table === 'transactions' ? (twins.get(twinKey(theirs as Transaction))?.shift() ?? null) : null
          if (twin) add(table, 'duplicate', rule, theirs, null, null, twin)
          else add(table, 'new', rule, theirs, null, 'accept')
        }
        continue
      }
      if (action === 'same') {
        if (mine.baseRev !== mine.rev) plan.silent.push({ table, record: accepted(mine) })
        continue
      }
      if (action === 'mine') {
        // Правило 6: версія з файлу — та, яку бачили обидва телефони; запам'ятовую її.
        if (rule === 6 && mine.baseRev !== theirs.rev) plan.silent.push({ table, record: { ...mine, baseRev: theirs.rev } })
        continue
      }
      // Питати нема про що: запис видалили обоє або вміст однаковий. Береться версія з файлу.
      if ((mine.deleted && theirs.deleted) || differingFields(mine, theirs).length === 0) {
        plan.silent.push({ table, record: accepted(theirs) })
        continue
      }
      if (action === 'conflict') add(table, 'conflict', rule, theirs, mine, null)
      // Видалення на іншому телефоні чекає підтвердження.
      else if (theirs.deleted) add(table, 'deleted', rule, theirs, mine, null)
      else add(table, 'changed', rule, theirs, mine, 'accept')
    }
  }

  plan.items.sort(byDisplayOrder)
  for (const item of plan.items) plan.counts[item.group]++
  return plan
}

export type MergeChoices = Readonly<Record<string, MergeChoice | undefined>>

/** Вибір для запису: зроблений користувачем або той, що за замовчуванням; `null` — ще не вирішено. */
export function choiceOf(item: MergeItem, choices: MergeChoices): MergeChoice | null {
  const chosen = choices[item.key]
  return chosen && GROUP_CHOICES[item.group].includes(chosen) ? chosen : item.defaultChoice
}

/** Записи, для яких вибір обов'язковий і ще не зроблений. */
export function undecided(plan: MergePlan, choices: MergeChoices): MergeItem[] {
  return plan.items.filter((item) => choiceOf(item, choices) === null)
}

/** «Прийняти все»: нові, змінені й видалені. Конфлікти й дублі вирішуються по одному. */
export function acceptAll(plan: MergePlan, choices: MergeChoices = {}): Record<string, MergeChoice> {
  const next: Record<string, MergeChoice> = {}
  for (const [key, choice] of Object.entries(choices)) if (choice) next[key] = choice
  for (const item of plan.items) {
    if (item.group === 'new' || item.group === 'changed' || item.group === 'deleted') next[item.key] = 'accept'
  }
  return next
}

/**
 * Записи, без яких запис показувався б із «Невідомо» або нічого не означав би:
 * тип, персонаж, батьківський тип, автор, для оплати й винятку — сам плановий платіж,
 * для внеску й витрати зі збору — сам збір, для сценарію — типи, персонажі й платежі його пунктів.
 */
function referencesOf(table: TableName, record: AnyRecord): string[] {
  const member = (id: string | null | undefined) => (id ? [`members:${id}`] : [])
  const authors = [...member(record.createdBy), ...member(record.updatedBy)]
  if (table === 'transactions') {
    const t = record as Transaction
    return [
      `categories:${t.categoryId}`,
      ...(t.planItemId ? [`planItems:${t.planItemId}`] : []),
      ...(t.goalId ? [`goals:${t.goalId}`] : []),
      ...member(t.memberId),
      ...authors,
    ]
  }
  if (table === 'categories') {
    const c = record as Category
    return [...(c.parentId ? [`categories:${c.parentId}`] : []), ...member(c.defaultMemberId)]
  }
  if (table === 'planItems') {
    const p = record as PlanItem
    return [`categories:${p.categoryId}`, ...member(p.memberId), ...authors]
  }
  if (table === 'occurrences') return [`planItems:${(record as Occurrence).planItemId}`, ...authors]
  if (table === 'budgets') return [`categories:${(record as Budget).categoryId}`, ...authors]
  if (table === 'goals') {
    const g = record as Goal
    return [`categories:${g.categoryId}`, ...member(g.memberId), ...authors]
  }
  if (table === 'goalEntries') return [`goals:${(record as GoalEntry).goalId}`, ...authors]
  if (table === 'scenarios') {
    const refs = (record as Scenario).items.flatMap((item) =>
      item.type === 'add' ? [`categories:${item.categoryId}`, ...member(item.memberId)] : [`planItems:${item.planItemId}`],
    )
    return [...new Set(refs), ...authors]
  }
  if (table === 'balanceChecks') return authors
  return []
}

/**
 * Що буде зроблено з кожним записом плану: вибір користувача або вибір за замовчуванням,
 * а де вибір обов'язковий і ще не зроблений — «Пропустити».
 * Новий тип чи персонаж, на який посилається прийнятий запис, приймається разом із ним,
 * навіть якщо його самого пропущено: інакше запис показувався б із «Невідомо».
 */
export function resolveChoices(plan: MergePlan, choices: MergeChoices): Map<string, MergeChoice> {
  const decided = new Map<string, MergeChoice>(plan.items.map((item) => [item.key, choiceOf(item, choices) ?? 'skip']))
  const fresh = new Map(plan.items.filter((i) => i.group === 'new').map((i) => [`${i.table}:${i.incoming.id}`, i]))
  for (let grew = true; grew; ) {
    grew = false
    for (const item of plan.items) {
      if (decided.get(item.key) !== 'accept') continue
      for (const ref of referencesOf(item.table, item.incoming)) {
        const needed = fresh.get(ref)
        if (needed && decided.get(needed.key) !== 'accept') {
          decided.set(needed.key, 'accept')
          grew = true
        }
      }
    }
  }
  return decided
}

export interface MergeResult {
  /** База після злиття. */
  tables: Tables
  /** Лише записи, які треба зберегти. */
  puts: Tables
  /** Скільки записів прийнято з файлу (нові, змінені, видалені, конфлікти, обидва з пари дублів). */
  accepted: number
  /** Скільки разів вибрано «Лишити мою». */
  kept: number
  /** Скільки записів із файлу позначено дублями. */
  duplicates: number
  /** Скільки записів пропущено: вони з'являться знову при наступному імпорті. */
  skipped: number
  /** Скільки видалених типів і персонажів повернуто в архів, бо на них посилаються чинні записи. */
  revived: number
  /** Чи змінилося щось, що варто вміти скасувати. */
  changed: boolean
  /** Скільки записів побачить другий телефон, коли імпортує мій файл. Нуль — йому вже нічого передавати. */
  outgoing: number
}

type Working = Record<TableName, Map<string, AnyRecord>>

function emptyWorking(): Working {
  const out = {} as Working
  for (const name of TABLE_NAMES) out[name] = new Map()
  return out
}

const toTables = (working: Working): Tables => {
  const out = {} as Record<TableName, AnyRecord[]>
  for (const name of TABLE_NAMES) out[name] = [...working[name].values()]
  return out as unknown as Tables
}

/**
 * Виконує вибір. Запис без вибору отримує вибір за замовчуванням, а де його немає — пропускається.
 * Після злиття тип чи персонаж, позначений видаленим, але з чинними записами, повертається в архів:
 * те саме правило діє, коли його прибирають на одному телефоні.
 */
export function applyMerge(local: Tables, incoming: Tables, choices: MergeChoices, stamp: Stamp): MergeResult {
  const plan = planMerge(local, incoming)
  if (plan.blocked) throw new Error(`merge is blocked: ${plan.blocked}`)

  const state = emptyWorking()
  const puts = emptyWorking()
  for (const name of TABLE_NAMES) for (const record of local[name] as AnyRecord[]) state[name].set(record.id, record)
  const put = (table: TableName, record: AnyRecord) => {
    state[table].set(record.id, record)
    puts[table].set(record.id, record)
  }

  const decided = resolveChoices(plan, choices)

  const result = { accepted: 0, kept: 0, duplicates: 0, skipped: 0 }
  for (const { table, record } of plan.silent) put(table, record)
  for (const item of plan.items) {
    const choice = decided.get(item.key)!
    if (choice === 'accept') {
      put(item.table, accepted(item.incoming))
      result.accepted++
    } else if (choice === 'keep' && item.group === 'duplicate') {
      // Запис із файлу зберігається видаленим і з новою версією: на другий телефон це прийде як видалення.
      put(item.table, deleteRecord(accepted(item.incoming), stamp))
      result.duplicates++
    } else if (choice === 'keep' && item.local) {
      put(item.table, { ...bumpRev(item.local, stamp), baseRev: item.incoming.rev })
      result.kept++
    } else {
      result.skipped++
    }
  }

  const revived = reviveUsed(state, put, stamp)
  const tables = toTables(state)
  return {
    tables,
    puts: toTables(puts),
    ...result,
    revived,
    changed: result.accepted + result.kept + result.duplicates + revived > 0,
    outgoing: planMerge(incoming, tables).items.length,
  }
}

/** Повертає в архів видалені типи й персонажів, на які посилаються чинні записи. */
function reviveUsed(state: Working, put: (table: TableName, record: AnyRecord) => void, stamp: Stamp): number {
  const usedCategories = new Set<string>()
  const usedMembers = new Set<string>()
  // Чинний запис, чинний плановий платіж і чинний збір однаково тримають свій тип і персонажа.
  for (const t of [...state.transactions.values(), ...state.planItems.values(), ...state.goals.values()] as (
    | Transaction
    | PlanItem
    | Goal
  )[]) {
    if (t.deleted) continue
    usedCategories.add(t.categoryId)
    for (const id of [t.memberId, t.createdBy, t.updatedBy]) if (id) usedMembers.add(id)
  }
  // Так само й пункти «додати» чинних сценаріїв, і автори самих сценаріїв.
  const scenarios = [...state.scenarios.values()] as Scenario[]
  for (const held of scenarioHolds(scenarios)) {
    if (held.deleted) continue
    usedCategories.add(held.categoryId)
    if (held.memberId) usedMembers.add(held.memberId)
  }
  for (const scenario of scenarios) {
    if (scenario.deleted) continue
    for (const id of [scenario.createdBy, scenario.updatedBy]) if (id) usedMembers.add(id)
  }
  let revived = 0
  const revive = (table: 'categories' | 'members', id: string) => {
    const record = state[table].get(id) as Category | Member | undefined
    if (!record?.deleted) return
    put(table, { ...undeleteRecord(record, stamp), archived: true })
    revived++
  }
  for (const id of usedCategories) revive('categories', id)
  // Батьківський тип лишається, доки є хоч один його підтип.
  for (const c of [...state.categories.values()] as Category[]) if (!c.deleted && c.parentId) revive('categories', c.parentId)
  for (const id of usedMembers) revive('members', id)
  return revived
}
