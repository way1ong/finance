import type { AmountRule } from './amounts'
import type { IsoDate } from './date'
import type { MonthKey, MonthStartRule } from './month'
import type { ReserveRule } from './reserve'

/**
 * Модель даних: таблиці, що синхронізуються між телефонами.
 * Зміна будь-якого поля тут — це зміна формату файлу обміну (див. `exchange.ts`).
 */

/** Спільні поля кожного запису. */
export interface SyncFields {
  /** UUID, створюється на пристрої. Початкові типи мають сталі `id`, однакові на всіх телефонах. */
  id: string
  /** Випадковий ідентифікатор версії, змінюється при кожній правці. */
  rev: string
  /** Версія, яку востаннє бачили обидва телефони; `null`, доки запис не пройшов імпорт. */
  baseRev: string | null
  /** Час у UTC (ISO 8601). Для показу; `createdAt` ще й визначає, що було раніше в день звірки залишку. */
  createdAt: string
  updatedAt: string
  /** Персонаж, що створив запис: «хто я» на телефоні, де запис внесено. */
  createdBy: string | null
  /** Персонаж, що зробив останню правку. */
  updatedBy: string | null
  /** Позначка видалення: записи фізично не видаляються. */
  deleted: boolean
}

export const KINDS = ['expense', 'income'] as const
export type Kind = (typeof KINDS)[number]

export const RHYTHMS = ['fixed', 'periodic', 'variable', 'oneoff'] as const
export type Rhythm = (typeof RHYTHMS)[number]

export const MEMBER_KINDS = ['adult', 'child', 'pet'] as const
export type MemberKind = (typeof MEMBER_KINDS)[number]

/** Персонаж: учасник із телефоном, інший член сім'ї або тварина. */
export interface Member extends SyncFields {
  name: string
  kind: MemberKind
  emoji: string
  color: string
  archived: boolean
}

/** Тип надходжень або витрат; два рівні. */
export interface Category extends SyncFields {
  /** Власна назва; `null` — показувати переклад за `presetKey`. */
  name: string | null
  /** Ключ початкового типу, наприклад `expense.food.groceries`. */
  presetKey: string | null
  emoji: string
  parentId: string | null
  kind: Kind
  defaultRhythm: Rhythm
  /** Персонаж, що підставляється у форму. */
  defaultMemberId: string | null
  order: number
  archived: boolean
}

/** Фактичне надходження або витрата. */
export interface Transaction extends SyncFields {
  date: IsoDate
  kind: Kind
  /** Додатне ціле в мінімальних одиницях `currency`. */
  amount: number
  currency: string
  /** Сума в базовій валюті, зафіксована за курсом, чинним на `date`. */
  baseAmount: number
  categoryId: string
  rhythm: Rhythm
  /** Чий запис; `null` — «Спільне». */
  memberId: string | null
  note: string
  /** Плановий платіж, за який це оплата; разом із `dueDate` означає «платіж за цю дату сплачено». */
  planItemId: string | null
  /** Дата платежу за розкладом (ключ разу), а не день, коли заплачено: той стоїть у `date`. */
  dueDate: IsoDate | null
  /** Збір, із якого зроблено цю витрату: вона зменшує відкладене у зборі на свою суму. */
  goalId: string | null
}

export const SCHEDULE_UNITS = ['once', 'week', 'month', 'year'] as const
export type ScheduleUnit = (typeof SCHEDULE_UNITS)[number]

export const WEEKEND_SHIFTS = ['none', 'before', 'after'] as const
export type WeekendShift = (typeof WEEKEND_SHIFTS)[number]

/** Розклад: дати платежів обчислюються з нього й окремо не зберігаються. */
export interface Schedule {
  unit: ScheduleUnit
  /** Кожні скільки тижнів, місяців чи років; для `once` — 1. */
  every: number
  /** Перша дата за розкладом; від неї відлічуються всі наступні. */
  anchorDate: IsoDate
  /** Куди переноситься дата, що випала на суботу чи неділю. */
  weekendShift: WeekendShift
}

/**
 * Кредит: скільки боргу лишалось на певний день і під яку ставку. З цього й із платежів плану
 * рахується графік погашення (`loanPlan.ts`); самі платежі — звичайні рази планового платежу.
 */
export interface Loan {
  /** Борг без відсотків на кінець дня `date`, у мінімальних одиницях валюти платежу; більший за нуль. */
  balance: number
  /** День, на який відомо борг: платежі, зроблені до нього включно, борг уже зменшили. */
  date: IsoDate
  /** Річна ставка у відсотках: десятковий рядок без зайвих нулів, від `"0"` до `"100"`. */
  rate: string
}

/** Плановий, періодичний або запланований разовий платіж чи надходження. */
export interface PlanItem extends SyncFields {
  name: string
  kind: Kind
  categoryId: string
  /** Випливає з розкладу: щомісяця — `fixed`, рідше — `periodic`, один раз — `oneoff`. */
  rhythm: Rhythm
  /** Чий платіж; `null` — «Спільне». */
  memberId: string | null
  currency: string
  /** Сума в мінімальних одиницях `currency`; нова сума діє з вибраного бюджетного місяця. */
  amounts: AmountRule[]
  schedule: Schedule
  /** З якого дня платіж у плані: раніші дати за розкладом не очікуються. `null` — з першої дати розкладу. */
  startDate: IsoDate | null
  /** Остання дата за розкладом (кредит, розстрочка); `null` — без кінця. */
  endDate: IsoDate | null
  /** Чи відкладати суму періодичного платежу рівними частками. */
  setAside: boolean
  /** За скільки днів до дати платіж виділяється як близький. */
  remindDays: number
  /** Призупинений платіж у плані не очікується; уже сплачене лишається в історії. */
  active: boolean
  /** Кредит, який гасить цей платіж; `null` — це не кредит або графік погашення не ведеться. */
  loan: Loan | null
}

/**
 * Виняток для однієї дати планового платежу: інша дата, інша сума або пропуск.
 * Ключ разу — `dueDate` з розкладу; `id` сталий (`occ:<платіж>:<дата>`), тож два телефони
 * не створюють двох винятків для того самого разу.
 */
export interface Occurrence extends SyncFields {
  planItemId: string
  dueDate: IsoDate
  /** Дата, на яку платіж очікується саме цього разу; `null` — за розкладом. */
  date: IsoDate | null
  skipped: boolean
  /** Сума саме цього разу в мінімальних одиницях валюти платежу; `null` — як у платежі. */
  amount: number | null
}

/** Місячний ліміт змінних витрат типу; `id` сталий (`budget:<тип>`). */
export interface Budget extends SyncFields {
  categoryId: string
  /** У мінімальних одиницях базової валюти; 0 знімає ліміт із цього місяця. */
  amounts: AmountRule[]
}

/**
 * Збір: мета із сумою й датою, на яку відкладають частинами. Відкладені гроші лишаються
 * в залишку й лише перестають бути вільними; розрахунки — у `goals.ts`.
 */
export interface Goal extends SyncFields {
  name: string
  emoji: string
  /** Сума збору в мінімальних одиницях базової валюти; більша за нуль. */
  targetAmount: number
  /** День, до якого треба зібрати: з нього рахується мінімум на місяць. */
  targetDate: IsoDate
  /** Тип майбутньої витрати. */
  categoryId: string
  /** Чий збір; `null` — «Спільне». */
  memberId: string | null
  /** День, коли збір закрито; `null` — збір діє. */
  closedDate: IsoDate | null
}

/** Внесок до збору або повернення з нього. Це не витрата: залишку він не змінює. */
export interface GoalEntry extends SyncFields {
  goalId: string
  date: IsoDate
  /** Зі знаком, у мінімальних одиницях базової валюти: додатне — відкладено, від'ємне — забрано. */
  amount: number
  note: string
}

/**
 * Пункт сценарію «Що якби»: умовна зміна плану. Що з неї виходить у плані й прогнозі, рахує `scenario.ts`.
 */
export type ScenarioItem =
  /** Нова витрата чи надходження: разове на дату або з розкладом і останньою датою. Сума — у базовій валюті. */
  | {
      type: 'add'
      /** UUID пункту. Після перенесення в план це `id` планового платежу: вдруге той самий платіж не створюється. */
      id: string
      name: string
      kind: Kind
      categoryId: string
      /** Чий платіж; `null` — «Спільне». */
      memberId: string | null
      amount: number
      schedule: Schedule
      /** Остання дата за розкладом; `null` — без кінця. Для разового — завжди `null`. */
      endDate: IsoDate | null
    }
  /** Наявний плановий платіж вимкнено з бюджетного місяця `fromMonth`. */
  | { type: 'stop'; id: string; planItemId: string; fromMonth: MonthKey }
  /** Нова сума наявного планового платежу з бюджетного місяця `fromMonth`, у валюті платежу. */
  | { type: 'amount'; id: string; planItemId: string; fromMonth: MonthKey; amount: number }

export type ScenarioItemType = ScenarioItem['type']

export const SCENARIO_HORIZONS = [3, 6, 12] as const
/** Найбільше пунктів в одному сценарії. */
export const SCENARIO_ITEMS_MAX = 50
export type ScenarioHorizon = (typeof SCENARIO_HORIZONS)[number]

/** Сценарій «Що якби»: набір умовних змін, накладений на прогноз. Справжніх записів і плану він не змінює. */
export interface Scenario extends SyncFields {
  name: string
  /** На скільки місяців уперед показується результат. */
  horizonMonths: ScenarioHorizon
  items: ScenarioItem[]
  /** День, коли пункти сценарію перенесено в план; `null` — ще ні. Перенесений сценарій більше не рахується. */
  appliedDate: IsoDate | null
}

/** Курс валюти, введений вручну: діє з `fromDate` до наступного запису цієї валюти. */
export interface Rate extends SyncFields {
  currency: string
  fromDate: IsoDate
  /** Скільки одиниць базової валюти за 1 одиницю `currency`; десятковий рядок. */
  rate: string
}

/**
 * Звірка залишку: скільки грошей було насправді в мить звірки. Різниця із залишком
 * за записами ніде не зберігається: її щоразу рахує `balance.ts`.
 */
export interface BalanceCheck extends SyncFields {
  /** День звірки за місцевим часом телефона. Мить звірки — `createdAt`. */
  date: IsoDate
  /** Фактична сума в мінімальних одиницях базової валюти; може бути від'ємною. */
  amount: number
  note: string
}

/** Спільні налаштування, один запис зі сталим `id`. */
export interface Household extends SyncFields {
  baseCurrency: string
  currencies: string[]
  /** Залишок на початок `openingDate` в мінімальних одиницях базової валюти. */
  openingBalance: number
  /** Дата, з якої ведеться облік; `null` — рахуються всі записи. */
  openingDate: IsoDate | null
  monthStarts: MonthStartRule[]
  /** Резервний фонд: сума, що має лишатися на балансі. Порожній список — фонду немає. */
  reserveFund: ReserveRule[]
}

export const HOUSEHOLD_ID = 'household'

export const occurrenceId = (planItemId: string, dueDate: IsoDate) => `occ:${planItemId}:${dueDate}`
export const budgetId = (categoryId: string) => `budget:${categoryId}`

export interface Tables {
  members: Member[]
  categories: Category[]
  transactions: Transaction[]
  planItems: PlanItem[]
  occurrences: Occurrence[]
  budgets: Budget[]
  goals: Goal[]
  goalEntries: GoalEntry[]
  scenarios: Scenario[]
  rates: Rate[]
  balanceChecks: BalanceCheck[]
  household: Household[]
}

export const TABLE_NAMES = [
  'members',
  'categories',
  'transactions',
  'planItems',
  'occurrences',
  'budgets',
  'goals',
  'goalEntries',
  'scenarios',
  'rates',
  'balanceChecks',
  'household',
] as const
export type TableName = (typeof TABLE_NAMES)[number]

export function emptyTables(): Tables {
  const out = {} as Record<TableName, unknown[]>
  for (const name of TABLE_NAMES) out[name] = []
  return out as unknown as Tables
}

/** Записи без видалених. */
export function alive<T extends { deleted: boolean }>(records: readonly T[]): T[] {
  return records.filter((r) => !r.deleted)
}
