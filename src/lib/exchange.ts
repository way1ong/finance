import { z } from 'zod'
import { isIsoDate } from './date'
import { normalizeLoanRate } from './loan'
import {
  HOUSEHOLD_ID,
  KINDS,
  MEMBER_KINDS,
  RHYTHMS,
  SCENARIO_HORIZONS,
  SCENARIO_ITEMS_MAX,
  SCHEDULE_UNITS,
  TABLE_NAMES,
  WEEKEND_SHIFTS,
  budgetId,
  occurrenceId,
  type BalanceCheck,
  type Budget,
  type Category,
  type Goal,
  type GoalEntry,
  type Household,
  type Member,
  type Occurrence,
  type PlanItem,
  type Rate,
  type Scenario,
  type TableName,
  type Tables,
  type Transaction,
} from './model'
import { isValidRate } from './money'
import { MONTH_START_MAX, MONTH_START_MIN, isMonthKey } from './month'
import { EVERY_MAX, EVERY_MIN, REMIND_DAYS_MAX } from './schedule'

// Без `new Function`: Content-Security-Policy застосунку забороняє виконання рядків.
z.config({ jitless: true })

/**
 * Файл обміну: повний знімок даних. Він водночас синхронізація й резервна копія.
 * Будь-яка зміна моделі даних підвищує `FORMAT_VERSION` і додає крок у `migrate`.
 */
export const EXPORT_FORMAT = 'finance.way1ong.eu'
/**
 * Версії формату:
 * 1 (етап 1) — `members`, `categories`, `transactions`, `rates`, `household`;
 * 2 (етап 1.1) — таблиця `balanceChecks` і поле `household.reserveFund`;
 * 3 (етап 3) — таблиці `planItems`, `occurrences`, `budgets`;
 * 4 (етап 3.1) — таблиці `goals`, `goalEntries` і поле `transactions.goalId`;
 * 5 (етап 5) — таблиця `scenarios`;
 * 6 (етап 6.3) — поле `planItems.loan`.
 */
export const FORMAT_VERSION = 6

/** Обмеження довжини тексту: ті самі діють у формах. */
export const LIMITS = { name: 60, note: 500, emoji: 32 } as const

const id = z.string().min(1).max(100)
const text = (max: number) => z.string().max(max)
const isoDate = z.string().refine(isIsoDate, 'must be a calendar date YYYY-MM-DD')
const timestamp = z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'must be an ISO 8601 time')
const currency = z.string().regex(/^[A-Z]{3}$/, 'must be a 3-letter currency code')
const kind = z.enum(KINDS)
const rhythm = z.enum(RHYTHMS)

const sync = {
  id,
  rev: z.string().min(1).max(100),
  baseRev: z.string().min(1).max(100).nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
  createdBy: id.nullable(),
  updatedBy: id.nullable(),
  deleted: z.boolean(),
}

const member: z.ZodType<Member> = z.object({
  ...sync,
  name: text(LIMITS.name).min(1),
  kind: z.enum(MEMBER_KINDS),
  emoji: text(LIMITS.emoji),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'must be a #rrggbb colour'),
  archived: z.boolean(),
})

const category: z.ZodType<Category> = z.object({
  ...sync,
  name: text(LIMITS.name).nullable(),
  presetKey: z.string().min(1).max(100).nullable(),
  emoji: text(LIMITS.emoji),
  parentId: id.nullable(),
  kind,
  defaultRhythm: rhythm,
  defaultMemberId: id.nullable(),
  order: z.number(),
  archived: z.boolean(),
})

const transaction: z.ZodType<Transaction> = z.object({
  ...sync,
  date: isoDate,
  kind,
  amount: z.int().positive(),
  currency,
  baseAmount: z.int().nonnegative(),
  categoryId: id,
  rhythm,
  memberId: id.nullable(),
  note: text(LIMITS.note),
  planItemId: id.nullable(),
  dueDate: isoDate.nullable(),
  goalId: id.nullable(),
})

const rate: z.ZodType<Rate> = z.object({
  ...sync,
  currency,
  fromDate: isoDate,
  rate: z.string().refine(isValidRate, 'must be a positive decimal like "395.5"'),
})

const monthKey = z.string().refine(isMonthKey, 'must be a month YYYY-MM')

/** Сума, що діє з місяця: так зберігаються суми планових платежів і ліміти. */
const amountRules = z.array(z.object({ fromMonth: monthKey, amount: z.int().nonnegative() })).max(600)

const schedule = z.object({
  unit: z.enum(SCHEDULE_UNITS),
  every: z.int().min(EVERY_MIN).max(EVERY_MAX),
  anchorDate: isoDate,
  weekendShift: z.enum(WEEKEND_SHIFTS),
})

const planItem: z.ZodType<PlanItem> = z.object({
  ...sync,
  name: text(LIMITS.name).min(1),
  kind,
  categoryId: id,
  rhythm,
  memberId: id.nullable(),
  currency,
  amounts: amountRules.min(1),
  schedule,
  startDate: isoDate.nullable(),
  endDate: isoDate.nullable(),
  setAside: z.boolean(),
  remindDays: z.int().min(0).max(REMIND_DAYS_MAX),
  active: z.boolean(),
  loan: z
    .object({
      balance: z.int().positive(),
      date: isoDate,
      rate: z.string().refine((value) => normalizeLoanRate(value) === value, 'must be a rate like "8.49", from 0 to 100'),
    })
    .nullable(),
})

// Сталий `id` — це й є захист від двох винятків для одного разу та двох лімітів для одного типу.
const occurrence: z.ZodType<Occurrence> = z
  .object({
    ...sync,
    id: z.string().min(1).max(220),
    planItemId: id,
    dueDate: isoDate,
    date: isoDate.nullable(),
    skipped: z.boolean(),
    amount: z.int().nonnegative().nullable(),
  })
  .refine((row) => row.id === occurrenceId(row.planItemId, row.dueDate), 'id must be occ:<planItemId>:<dueDate>')

const budget: z.ZodType<Budget> = z
  .object({
    ...sync,
    id: z.string().min(1).max(220),
    categoryId: id,
    amounts: amountRules,
  })
  .refine((row) => row.id === budgetId(row.categoryId), 'id must be budget:<categoryId>')

const goal: z.ZodType<Goal> = z.object({
  ...sync,
  name: text(LIMITS.name).min(1),
  emoji: text(LIMITS.emoji),
  targetAmount: z.int().positive(),
  targetDate: isoDate,
  categoryId: id,
  memberId: id.nullable(),
  closedDate: isoDate.nullable(),
})

const goalEntry: z.ZodType<GoalEntry> = z.object({
  ...sync,
  goalId: id,
  date: isoDate,
  amount: z.int().refine((value) => value !== 0, 'must not be zero'),
  note: text(LIMITS.note),
})

const scenarioItem = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('add'),
    id,
    name: text(LIMITS.name).min(1),
    kind,
    categoryId: id,
    memberId: id.nullable(),
    amount: z.int().positive(),
    schedule,
    endDate: isoDate.nullable(),
  }),
  z.object({ type: z.literal('stop'), id, planItemId: id, fromMonth: monthKey }),
  z.object({ type: z.literal('amount'), id, planItemId: id, fromMonth: monthKey, amount: z.int().positive() }),
])

const scenario: z.ZodType<Scenario> = z.object({
  ...sync,
  name: text(LIMITS.name).min(1),
  horizonMonths: z.literal([...SCENARIO_HORIZONS]),
  items: z
    .array(scenarioItem)
    .max(SCENARIO_ITEMS_MAX)
    .refine((items) => new Set(items.map((item) => item.id)).size === items.length, 'item ids must be unique'),
  appliedDate: isoDate.nullable(),
})

const balanceCheck: z.ZodType<BalanceCheck> = z.object({
  ...sync,
  date: isoDate,
  amount: z.int(),
  note: text(LIMITS.note),
})

const household: z.ZodType<Household> = z.object({
  ...sync,
  id: z.literal(HOUSEHOLD_ID),
  baseCurrency: currency,
  currencies: z.array(currency).min(1).max(30),
  openingBalance: z.int(),
  openingDate: isoDate.nullable(),
  monthStarts: z.array(z.object({ fromMonth: monthKey, day: z.int().min(MONTH_START_MIN).max(MONTH_START_MAX) })).min(1),
  reserveFund: z.array(z.object({ fromMonth: monthKey, amount: z.int().nonnegative() })).max(600),
})

const uniqueIds = <T extends { id: string }>(schema: z.ZodType<T>) =>
  z.array(schema).refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length, 'record ids must be unique')

const tables: z.ZodType<Tables> = z.object({
  members: uniqueIds(member),
  categories: uniqueIds(category),
  transactions: uniqueIds(transaction),
  planItems: uniqueIds(planItem),
  occurrences: uniqueIds(occurrence),
  budgets: uniqueIds(budget),
  goals: uniqueIds(goal),
  goalEntries: uniqueIds(goalEntry),
  scenarios: uniqueIds(scenario),
  rates: uniqueIds(rate),
  balanceChecks: uniqueIds(balanceCheck),
  household: z.array(household).max(1),
})

/** Схеми записів: ними ж перевіряється кожен запис перед збереженням у базу. */
export const RECORD_SCHEMAS = {
  members: member,
  categories: category,
  transactions: transaction,
  planItems: planItem,
  occurrences: occurrence,
  budgets: budget,
  goals: goal,
  goalEntries: goalEntry,
  scenarios: scenario,
  rates: rate,
  balanceChecks: balanceCheck,
  household,
} as const

const exportFile = z.object({
  format: z.literal(EXPORT_FORMAT),
  formatVersion: z.int().positive(),
  appVersion: z.string().max(40),
  exportedAt: timestamp,
  deviceId: z.string().min(1).max(100),
  memberId: id.nullable(),
  tables,
})

export interface ExportHeader {
  format: typeof EXPORT_FORMAT
  formatVersion: number
  appVersion: string
  /** Час створення файлу в UTC. */
  exportedAt: string
  /** Телефон, що створив файл. */
  deviceId: string
  /** «Хто я» на цьому телефоні. */
  memberId: string | null
}

export interface ExportFile extends ExportHeader {
  tables: Tables
}

export interface ExportMeta {
  appVersion: string
  exportedAt: string
  deviceId: string
  memberId: string | null
}

/** Повний знімок: усі таблиці разом із записами, позначеними як видалені. */
export function buildExport(data: Tables, meta: ExportMeta): ExportFile {
  const out = {} as Tables
  for (const name of TABLE_NAMES) (out[name] as unknown[]) = [...data[name]]
  return { format: EXPORT_FORMAT, formatVersion: FORMAT_VERSION, ...meta, tables: out }
}

export function serializeExport(file: ExportFile): string {
  return JSON.stringify(file)
}

/**
 * Копія перед оновленням бази: таблиці такі, якими вони лежать у старій базі, у форматі тієї версії.
 * Такий файл відкриє і ця версія застосунку, і та, що ще не оновилася на другому телефоні.
 */
export function buildLegacyExport(
  tables: Record<string, unknown[]>,
  formatVersion: number,
  meta: ExportMeta,
): ExportHeader & { tables: Record<string, unknown[]> } {
  return { format: EXPORT_FORMAT, formatVersion, ...meta, tables }
}

/** Назва файлу: `finance-РРРР-ММ-ДД-ГГХХ-<учасник>.json`, час місцевий. */
export function exportFileName(now: Date, memberName: string): string {
  const p = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}`
  const who =
    memberName
      .normalize('NFC')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24) || 'export'
  return `finance-${stamp}-${who}.json`
}

export type ParseFailure =
  /** Файл не є JSON. */
  | { ok: false; reason: 'not-json' }
  /** JSON, але не файл цього застосунку. */
  | { ok: false; reason: 'not-finance' }
  /** Файл створено новішою версією застосунку: потрібне оновлення. */
  | { ok: false; reason: 'newer'; formatVersion: number }
  /** Файл пошкоджено або змінено вручну. `issues` — перші знайдені проблеми. */
  | { ok: false; reason: 'invalid'; issues: string[] }

export type ParseResult = { ok: true; file: ExportFile } | ParseFailure

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Таблиці формату 1 у форматі 2: звірок ще не було, резервного фонду теж.
 * Записи не отримують нової версії `rev`: обидва телефони роблять те саме перетворення,
 * тож для злиття вони лишаються однаковими.
 */
export function upgradeTablesToV2(tables: Record<string, unknown>): Record<string, unknown> {
  const household = Array.isArray(tables.household)
    ? tables.household.map((row: unknown) => (isObject(row) && row.reserveFund === undefined ? { ...row, reserveFund: [] } : row))
    : tables.household
  return { ...tables, household, balanceChecks: tables.balanceChecks ?? [] }
}

/** Таблиці формату 2 у форматі 3: плану й лімітів іще не було. Наявні записи не змінюються. */
export function upgradeTablesToV3(tables: Record<string, unknown>): Record<string, unknown> {
  return {
    ...tables,
    planItems: tables.planItems ?? [],
    occurrences: tables.occurrences ?? [],
    budgets: tables.budgets ?? [],
  }
}

/**
 * Таблиці формату 3 у форматі 4: зборів іще не було, і жоден запис не є витратою зі збору.
 * Записи не отримують нової версії `rev`: обидва телефони роблять те саме перетворення.
 */
export function upgradeTablesToV4(tables: Record<string, unknown>): Record<string, unknown> {
  const transactions = Array.isArray(tables.transactions)
    ? tables.transactions.map((row: unknown) => (isObject(row) && row.goalId === undefined ? { ...row, goalId: null } : row))
    : tables.transactions
  return { ...tables, transactions, goals: tables.goals ?? [], goalEntries: tables.goalEntries ?? [] }
}

/** Таблиці формату 4 у форматі 5: сценаріїв «Що якби» ще не було. Наявні записи не змінюються. */
export function upgradeTablesToV5(tables: Record<string, unknown>): Record<string, unknown> {
  return { ...tables, scenarios: tables.scenarios ?? [] }
}

/**
 * Таблиці формату 5 у форматі 6: жоден плановий платіж іще не має графіка погашення кредиту.
 * Записи не отримують нової версії `rev`: обидва телефони роблять те саме перетворення.
 */
export function upgradeTablesToV6(tables: Record<string, unknown>): Record<string, unknown> {
  const planItems = Array.isArray(tables.planItems)
    ? tables.planItems.map((row: unknown) => (isObject(row) && row.loan === undefined ? { ...row, loan: null } : row))
    : tables.planItems
  return { ...tables, planItems }
}

/**
 * Приводить файл старішого формату до поточного. Кожна зміна формату додає сюди крок
 * `if (version < N) { … }`.
 */
function migrate(raw: Record<string, unknown>): Record<string, unknown> {
  const version = typeof raw.formatVersion === 'number' ? raw.formatVersion : 1
  let tables = raw.tables
  if (version < 2 && isObject(tables)) tables = upgradeTablesToV2(tables)
  if (version < 3 && isObject(tables)) tables = upgradeTablesToV3(tables)
  if (version < 4 && isObject(tables)) tables = upgradeTablesToV4(tables)
  if (version < 5 && isObject(tables)) tables = upgradeTablesToV5(tables)
  if (version < 6 && isObject(tables)) tables = upgradeTablesToV6(tables)
  return { ...raw, tables }
}

/** Перевіряє файл імпорту за схемою. */
export function parseExport(text: string): ParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'not-json' }
  }
  if (!raw || typeof raw !== 'object' || (raw as { format?: unknown }).format !== EXPORT_FORMAT) {
    return { ok: false, reason: 'not-finance' }
  }
  const version = (raw as { formatVersion?: unknown }).formatVersion
  if (typeof version === 'number' && version > FORMAT_VERSION) {
    return { ok: false, reason: 'newer', formatVersion: version }
  }
  const parsed = exportFile.safeParse(migrate(raw as Record<string, unknown>))
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || 'file'}: ${i.message}`)
    return { ok: false, reason: 'invalid', issues }
  }
  return { ok: true, file: { ...parsed.data, formatVersion: FORMAT_VERSION } }
}

/** Історія обмінів: для кожного телефона — час (`exportedAt`) останнього імпортованого файлу. */
export type ImportHistory = Record<string, string>

/** Чи файл старіший за вже імпортований із того самого телефона. */
export function isStale(header: Pick<ExportHeader, 'deviceId' | 'exportedAt'>, history: ImportHistory): boolean {
  const last = history[header.deviceId]
  return last !== undefined && Date.parse(header.exportedAt) < Date.parse(last)
}

export function rememberImport(header: Pick<ExportHeader, 'deviceId' | 'exportedAt'>, history: ImportHistory): ImportHistory {
  return isStale(header, history) ? history : { ...history, [header.deviceId]: header.exportedAt }
}

/**
 * Історія після повного відновлення: база тепер дорівнює цьому файлу, тож для його телефона
 * запам'ятовується саме його час, навіть якщо раніше імпортували новіший файл.
 */
export function rememberRestore(header: Pick<ExportHeader, 'deviceId' | 'exportedAt'>, history: ImportHistory): ImportHistory {
  return { ...history, [header.deviceId]: header.exportedAt }
}

/**
 * Чи файл — власна резервна копія: його створив цей самий телефон або цей самий учасник
 * (після перевстановлення застосунку телефон має новий `deviceId`, а учасник той самий).
 * Власну копію не зливають, а відновлюють повністю, і її `baseRev` лишаються як є:
 * вони описують, що з цього телефона вже бачив другий.
 */
export function isOwnFile(
  header: Pick<ExportHeader, 'deviceId' | 'memberId'>,
  phone: { deviceId: string | null; memberId: string | null },
): boolean {
  return (
    (phone.deviceId !== null && header.deviceId === phone.deviceId) ||
    (header.memberId !== null && header.memberId === phone.memberId)
  )
}

/**
 * Записи для відновлення з файлу іншого телефона: кожен приймається як копія запису з файлу,
 * тож `baseRev` стає рівним `rev` (правило «Прийняти» з таблиці злиття).
 */
export function prepareRestore(data: Tables): Tables {
  const out = {} as Tables
  for (const name of TABLE_NAMES) {
    ;(out[name] as unknown[]) = data[name].map((record) => ({ ...record, baseRev: record.rev }))
  }
  return out
}

/** Кількість записів у кожній таблиці без видалених: для підсумку перед відновленням. */
export function countRecords(data: Tables): Record<TableName, number> {
  const out = {} as Record<TableName, number>
  for (const name of TABLE_NAMES) out[name] = data[name].filter((r) => !r.deleted).length
  return out
}
