import Dexie, { type EntityTable } from 'dexie'
import { upgradeTablesToV2, upgradeTablesToV3, upgradeTablesToV4, upgradeTablesToV5, upgradeTablesToV6 } from '../lib/exchange'
import type {
  BalanceCheck,
  Budget,
  Category,
  Goal,
  GoalEntry,
  Household,
  Member,
  Occurrence,
  PlanItem,
  Rate,
  Scenario,
  Tables,
  Transaction,
} from '../lib/model'

/**
 * Локальна база IndexedDB. Номер версії схеми зростає з кожною зміною.
 *
 * Версія 1 (етап 0): локальні налаштування й фото обоїв.
 * Версія 2 (етап 1): таблиці, що синхронізуються, і знімок перед відновленням.
 *   Перехід 1 → 2 лише додає порожні таблиці, даних користувача ще немає,
 *   тому експорт перед міграцією не пропонується.
 * Версія 3 (етап 1.1): таблиця звірок залишку й резервний фонд у спільних налаштуваннях.
 *   Перехід 2 → 3 змінює наявний запис налаштувань, тому перед ним застосунок пропонує
 *   зберегти копію: `services/migration.ts` і екран «Оновлення даних».
 * Версія 4 (етап 3): таблиці плану (`planItems`, `occurrences`, `budgets`) і пошук записів
 *   за плановим платежем. Перехід 3 → 4 наявних записів не змінює, лише додає порожні таблиці;
 *   копію перед ним застосунок пропонує так само.
 * Версія 5 (етап 3.1): таблиці зборів (`goals`, `goalEntries`) і поле `goalId` у записах.
 *   Перехід 4 → 5 дописує наявним записам `goalId: null`, не змінюючи їх версії `rev`.
 * Версія 6 (етап 5): таблиця сценаріїв «Що якби» (`scenarios`).
 *   Перехід 5 → 6 наявних записів не змінює, лише додає порожню таблицю.
 * Версія 7 (етап 6.3): поле `loan` у планових платежах — кредит для графіка погашення.
 *   Перехід 6 → 7 дописує наявним платежам `loan: null`, не змінюючи їх версії `rev`.
 *
 * Кожна наступна версія, що змінює наявні записи, додає свій рядок у `LEGACY`
 * у `services/migration.ts`, щоб копію перед оновленням було з чого зібрати.
 */

/** Локальні налаштування, що не синхронізуються: ключ — значення. */
export interface LocalSetting {
  key: LocalSettingKey
  value: unknown
}

export type LocalSettingKey =
  | 'deviceId'
  | 'language'
  | 'wallpaper'
  | 'firstRunAt'
  | 'persistRequested'
  /** «Хто я»: персонаж, від імені якого вносяться записи на цьому телефоні. */
  | 'memberId'
  /** Час останнього експорту (ISO 8601). */
  | 'lastExportAt'
  /** Історія обмінів: телефон → час останнього імпортованого з нього файлу. */
  | 'importHistory'
  /**
   * Є після відновлення з файлу на новому телефоні, доки не вибрано «хто я»: учасник, що створив файл
   * (порожній рядок, якщо невідомий). Від вибору залежить, власна це копія чи файл другого телефона.
   */
  | 'restoredFrom'
  /** Поради, сховані до кінця бюджетного місяця: ключ поради → місяць. */
  | 'hiddenAdvice'
  /** Пароль, яким цей телефон шифрує файл експорту й пробує відкрити чужий. Немає — файл не шифрується. */
  | 'exportPassword'
  /** PIN застосунку: повільний геш із сіллю й довжина (`services/lock.ts`). Немає — PIN вимкнено. */
  | 'pin'
  /** Невдалі спроби ввести PIN поспіль і час останньої. */
  | 'pinAttempts'
  /** Ключ входу за відбитком чи обличчям: номер ключа, який створив телефон (`lib/biometric.ts`). Немає — вимкнено. */
  | 'biometricKey'
  /** Як читати виписки банків, які цей телефон уже бачив: колонки дати, суми й опису (`services/statement.ts`). */
  | 'statementSetups'

/** Власні фото для обоїв. Лише на цьому телефоні. */
export interface WallpaperPhoto {
  id: string
  blob: Blob
  width: number
  height: number
  createdAt: string
}

/** Знімок бази перед імпортом (злиттям чи повним відновленням): дає скасувати останній імпорт. */
export interface Snapshot {
  key: 'lastImport'
  takenAt: string
  tables: Tables
  /** «Хто я» на момент знімка. */
  memberId: string | null
  /** Історія обмінів на момент знімка. */
  importHistory: Record<string, string>
}

export const DB_NAME = 'finance'
export const DB_VERSION = 7

export class FinanceDb extends Dexie {
  local!: EntityTable<LocalSetting, 'key'>
  wallpapers!: EntityTable<WallpaperPhoto, 'id'>
  members!: EntityTable<Member, 'id'>
  categories!: EntityTable<Category, 'id'>
  transactions!: EntityTable<Transaction, 'id'>
  planItems!: EntityTable<PlanItem, 'id'>
  occurrences!: EntityTable<Occurrence, 'id'>
  budgets!: EntityTable<Budget, 'id'>
  goals!: EntityTable<Goal, 'id'>
  goalEntries!: EntityTable<GoalEntry, 'id'>
  scenarios!: EntityTable<Scenario, 'id'>
  rates!: EntityTable<Rate, 'id'>
  balanceChecks!: EntityTable<BalanceCheck, 'id'>
  household!: EntityTable<Household, 'id'>
  snapshots!: EntityTable<Snapshot, 'key'>

  constructor(name = DB_NAME) {
    super(name)
    this.version(1).stores({
      local: 'key',
      wallpapers: 'id',
    })
    this.version(2).stores({
      members: 'id',
      categories: 'id',
      transactions: 'id, date, createdAt',
      rates: 'id',
      household: 'id',
      snapshots: 'key',
    })
    this.version(3)
      .stores({ balanceChecks: 'id, date' })
      .upgrade(async (tx) => {
        // Те саме перетворення, що й для файлу формату 1: фонду ще немає, звірок теж.
        await tx
          .table<Record<string, unknown>>('household')
          .toCollection()
          .modify((row) => {
            if (row.reserveFund === undefined) row.reserveFund = []
          })
        await tx
          .table<{ tables: Record<string, unknown> }>('snapshots')
          .toCollection()
          .modify((row) => {
            row.tables = upgradeTablesToV2(row.tables)
          })
      })
    this.version(4)
      .stores({
        planItems: 'id',
        occurrences: 'id',
        budgets: 'id',
        // Записи з `planItemId: null` в індекс не потрапляють: він містить лише оплати планових платежів.
        transactions: 'id, date, createdAt, planItemId',
      })
      .upgrade(async (tx) => {
        await tx
          .table<{ tables: Record<string, unknown> }>('snapshots')
          .toCollection()
          .modify((row) => {
            row.tables = upgradeTablesToV3(row.tables)
          })
      })
    this.version(5)
      .stores({
        goals: 'id',
        goalEntries: 'id',
        // Як і з плановим платежем: в індекс `goalId` потрапляють лише витрати зі зборів.
        transactions: 'id, date, createdAt, planItemId, goalId',
      })
      .upgrade(async (tx) => {
        // Те саме перетворення, що й для файлу формату 3: жоден запис іще не є витратою зі збору.
        await tx
          .table<Record<string, unknown>>('transactions')
          .toCollection()
          .modify((row) => {
            if (row.goalId === undefined) row.goalId = null
          })
        await tx
          .table<{ tables: Record<string, unknown> }>('snapshots')
          .toCollection()
          .modify((row) => {
            row.tables = upgradeTablesToV4(row.tables)
          })
      })
    this.version(6)
      .stores({ scenarios: 'id' })
      .upgrade(async (tx) => {
        await tx
          .table<{ tables: Record<string, unknown> }>('snapshots')
          .toCollection()
          .modify((row) => {
            row.tables = upgradeTablesToV5(row.tables)
          })
      })
    this.version(DB_VERSION).upgrade(async (tx) => {
      // Те саме перетворення, що й для файлу формату 5: жоден платіж іще не має графіка погашення.
      await tx
        .table<Record<string, unknown>>('planItems')
        .toCollection()
        .modify((row) => {
          if (row.loan === undefined) row.loan = null
        })
      await tx
        .table<{ tables: Record<string, unknown> }>('snapshots')
        .toCollection()
        .modify((row) => {
          row.tables = upgradeTablesToV6(row.tables)
        })
    })
  }
}

export const db = new FinanceDb()

export async function getLocal<T = unknown>(key: LocalSettingKey): Promise<T | undefined> {
  const row = await db.local.get(key)
  return row?.value as T | undefined
}

export async function setLocal(key: LocalSettingKey, value: unknown): Promise<void> {
  await db.local.put({ key, value })
}
