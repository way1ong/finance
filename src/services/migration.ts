import Dexie from 'dexie'
import { DB_NAME, DB_VERSION } from '../db/db'
import { buildLegacyExport, exportFileName } from '../lib/exchange'
import { isLanguage, type Language } from '../lib/language'
import { encryptText, isValidPassword } from '../lib/secretBox'
import type { PreparedExport } from './exchange'

/**
 * Перед оновленням бази, яке змінює наявні записи, застосунок пропонує зберегти копію.
 * Тому стара база спершу відкривається «як є», без схеми цієї версії: так Dexie нічого
 * в ній не змінює. Справжня база (`db`) відкривається лише після згоди користувача.
 */

/** Чим була кожна попередня версія бази: формат файлу обміну й таблиці, що синхронізуються. */
const LEGACY: Record<number, { formatVersion: number; tables: readonly string[] }> = {
  2: { formatVersion: 1, tables: ['members', 'categories', 'transactions', 'rates', 'household'] },
  3: { formatVersion: 2, tables: ['members', 'categories', 'transactions', 'rates', 'balanceChecks', 'household'] },
  4: {
    formatVersion: 3,
    tables: ['members', 'categories', 'transactions', 'planItems', 'occurrences', 'budgets', 'rates', 'balanceChecks', 'household'],
  },
  5: {
    formatVersion: 4,
    tables: [
      'members',
      'categories',
      'transactions',
      'planItems',
      'occurrences',
      'budgets',
      'goals',
      'goalEntries',
      'rates',
      'balanceChecks',
      'household',
    ],
  },
  6: {
    formatVersion: 5,
    tables: [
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
    ],
  },
}

export interface PendingMigration {
  /** Версія бази на цьому телефоні. */
  from: number
  /** Мова, вибрана на цьому телефоні; `null`, якщо її не вибирали. */
  language: Language | null
  /** Готовий файл копії у форматі старої версії: «Поділитися» викликається одразу по натисканню. */
  copy: PreparedExport
}

const valueOf = (rows: readonly unknown[], key: string): unknown =>
  (rows.find((row) => (row as { key?: unknown } | null)?.key === key) as { value?: unknown } | undefined)?.value

/**
 * Чи чекає на телефоні оновлення даних, перед яким варто зберегти копію.
 * `null` — базу можна відкривати одразу: її ще немає, вона вже цієї версії або в ній немає даних.
 * Якщо стару базу не вдалося прочитати, застосунок теж іде далі: копію зібрати нема з чого.
 */
export async function checkMigration(appVersion: string, name = DB_NAME, now = new Date()): Promise<PendingMigration | null> {
  // Без схеми: Dexie відкриває базу такою, якою вона є, а якщо її ще немає — відмовляє й нічого не створює.
  const old = new Dexie(name)
  try {
    await old.open()
    const from = old.verno
    const legacy = LEGACY[from]
    if (from >= DB_VERSION || !legacy) return null
    const present = new Set(old.tables.map((table) => table.name))
    if (!present.has('household') || (await old.table('household').count()) === 0) return null

    const tables: Record<string, unknown[]> = {}
    for (const table of legacy.tables) tables[table] = present.has(table) ? await old.table(table).toArray() : []
    const local = present.has('local') ? await old.table('local').toArray() : []

    const memberId = valueOf(local, 'memberId')
    const deviceId = valueOf(local, 'deviceId')
    const language = valueOf(local, 'language')
    // Телефон шифрує свої файли — копія теж не має лежати відкритою.
    const password = valueOf(local, 'exportPassword')
    const secret = typeof password === 'string' && isValidPassword(password) ? password : null
    const me = tables.members!.find((row) => (row as { id?: unknown } | null)?.id === memberId) as { name?: unknown } | undefined
    const file = buildLegacyExport(tables, legacy.formatVersion, {
      appVersion,
      exportedAt: now.toISOString(),
      deviceId: typeof deviceId === 'string' ? deviceId : 'unknown',
      memberId: typeof memberId === 'string' ? memberId : null,
    })
    return {
      from,
      language: isLanguage(language) ? language : null,
      copy: {
        name: exportFileName(now, typeof me?.name === 'string' ? me.name : ''),
        text: secret === null ? JSON.stringify(file) : await encryptText(JSON.stringify(file), secret),
        exportedAt: file.exportedAt,
        encrypted: secret !== null,
      },
    }
  } catch {
    return null
  } finally {
    old.close()
  }
}
