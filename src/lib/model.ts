import type { IsoDate } from './date'
import type { MonthStartRule } from './month'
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
  /** Заповнюються з етапу 3: платіж за цю дату сплачено. */
  planItemId: string | null
  dueDate: IsoDate | null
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

export interface Tables {
  members: Member[]
  categories: Category[]
  transactions: Transaction[]
  rates: Rate[]
  balanceChecks: BalanceCheck[]
  household: Household[]
}

export const TABLE_NAMES = ['members', 'categories', 'transactions', 'rates', 'balanceChecks', 'household'] as const
export type TableName = (typeof TABLE_NAMES)[number]

export function emptyTables(): Tables {
  return { members: [], categories: [], transactions: [], rates: [], balanceChecks: [], household: [] }
}

/** Записи без видалених. */
export function alive<T extends { deleted: boolean }>(records: readonly T[]): T[] {
  return records.filter((r) => !r.deleted)
}
