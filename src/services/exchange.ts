import { db, getLocal, setLocal, type Snapshot } from '../db/db'
import {
  buildExport,
  exportFileName,
  isStale,
  parseExport,
  prepareRestore,
  rememberImport,
  serializeExport,
  type ExportFile,
  type ImportHistory,
  type ParseFailure,
} from '../lib/exchange'
import { TABLE_NAMES, type Tables } from '../lib/model'

/**
 * Обмін файлом. Етап 1: повний експорт і відновлення з файлу (заміна всіх даних).
 * Злиття за правилами з'явиться на етапі 2.
 */

const SYNCED = [db.members, db.categories, db.transactions, db.rates, db.balanceChecks, db.household] as const

/** Усі таблиці, що синхронізуються, разом із видаленими записами. */
export async function readTables(): Promise<Tables> {
  return db.transaction('r', SYNCED, async () => ({
    members: await db.members.toArray(),
    categories: await db.categories.toArray(),
    transactions: await db.transactions.toArray(),
    rates: await db.rates.toArray(),
    balanceChecks: await db.balanceChecks.toArray(),
    household: await db.household.toArray(),
  }))
}

async function writeTables(tables: Tables): Promise<void> {
  for (const name of TABLE_NAMES) {
    await db[name].clear()
    await (db[name] as { bulkPut: (rows: unknown[]) => Promise<unknown> }).bulkPut(tables[name])
  }
}

export interface PreparedExport {
  name: string
  text: string
  exportedAt: string
}

/** Готує файл експорту наперед, щоб «Поділитися» викликалося одразу по натисканню. */
export async function prepareExport(appVersion: string): Promise<PreparedExport> {
  const [tables, deviceId, memberId] = await Promise.all([
    readTables(),
    getLocal<string>('deviceId'),
    getLocal<string>('memberId'),
  ])
  const now = new Date()
  const file = buildExport(tables, {
    appVersion,
    exportedAt: now.toISOString(),
    deviceId: deviceId ?? 'unknown',
    memberId: memberId ?? null,
  })
  const me = tables.members.find((m) => m.id === memberId)
  return { name: exportFileName(now, me?.name ?? ''), text: serializeExport(file), exportedAt: file.exportedAt }
}

export type ExportOutcome = 'shared' | 'downloaded' | 'cancelled'

/**
 * Віддає файл: системне меню «Поділитися», а де воно недоступне або не приймає
 * файл такого типу — завантаження. Бази не торкається: так само віддається
 * копія перед оновленням даних, коли базу ще не можна відкривати.
 */
export async function deliverFile(prepared: PreparedExport): Promise<ExportOutcome> {
  const file = new File([prepared.text], prepared.name, { type: 'application/json' })
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return 'shared'
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled'
    }
  }
  download(file)
  return 'downloaded'
}

/** Віддає файл експорту й запам'ятовує час останнього експорту. */
export async function deliverExport(prepared: PreparedExport): Promise<ExportOutcome> {
  const outcome = await deliverFile(prepared)
  if (outcome !== 'cancelled') await setLocal('lastExportAt', prepared.exportedAt)
  return outcome
}

function download(file: File): void {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/**
 * Типи файлів для вибору файлу імпорту. Месенджери й хмарні диски на Android часом віддають
 * `.json` як звичайний текст або як файл невідомого типу; із суворішим фільтром такий файл
 * був би сірим і не вибирався. Вміст однаково перевіряє `checkImport`.
 */
export const IMPORT_ACCEPT = 'application/json,.json,text/plain,application/octet-stream'

/** Найбільший файл, який застосунок береться читати. Справжній експорт у сотні разів менший. */
export const MAX_IMPORT_BYTES = 50 * 1024 * 1024

export type ImportCheck =
  | { ok: true; file: ExportFile }
  | ParseFailure
  /** Файл старіший за вже імпортований із того самого телефона. */
  | { ok: false; reason: 'stale'; lastImportedAt: string }
  /** Телефон не дав прочитати файл. */
  | { ok: false; reason: 'unreadable' }

/** Читає вибраний файл і перевіряє його. Завеликий файл не читається взагалі. */
export async function checkImportFile(file: Blob): Promise<ImportCheck> {
  if (file.size > MAX_IMPORT_BYTES) return { ok: false, reason: 'not-finance' }
  let text: string
  try {
    text = await file.text()
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
  return checkImport(text)
}

/** Перевіряє вміст файлу імпорту: схема, версія формату, історія обмінів. */
export async function checkImport(text: string): Promise<ImportCheck> {
  const parsed = parseExport(text)
  if (!parsed.ok) return parsed
  const history = (await getLocal<ImportHistory>('importHistory')) ?? {}
  if (isStale(parsed.file, history)) {
    return { ok: false, reason: 'stale', lastImportedAt: history[parsed.file.deviceId]! }
  }
  return parsed
}

/** Чи є в базі дані, що синхронізуються (тобто чи пройдено перший запуск). */
export async function hasData(): Promise<boolean> {
  return (await db.household.count()) > 0
}

/**
 * Відновлення з файлу: усі таблиці замінюються вмістом файлу однією операцією.
 * Якщо база не порожня, перед цим зберігається знімок, і відновлення можна скасувати.
 * «Хто я» скидається, якщо такого персонажа у файлі немає.
 */
export async function restoreFromFile(file: ExportFile): Promise<void> {
  const tables = prepareRestore(file.tables)
  await db.transaction('rw', [...SYNCED, db.local, db.snapshots], async () => {
    const history = (await getLocal<ImportHistory>('importHistory')) ?? {}
    const memberId = (await getLocal<string>('memberId')) ?? null
    if ((await db.household.count()) > 0) {
      const snapshot: Snapshot = {
        key: 'lastImport',
        takenAt: new Date().toISOString(),
        tables: await readTables(),
        memberId,
        importHistory: history,
      }
      await db.snapshots.put(snapshot)
    }
    await writeTables(tables)
    await setLocal('importHistory', rememberImport(file, history))
    const stillHere = tables.members.some((m) => m.id === memberId && !m.deleted)
    if (!stillHere) await db.local.delete('memberId')
  })
}

export async function getSnapshotTime(): Promise<string | null> {
  return (await db.snapshots.get('lastImport'))?.takenAt ?? null
}

/** Скасовує останнє відновлення: повертає базу до знімка. */
export async function undoRestore(): Promise<boolean> {
  return db.transaction('rw', [...SYNCED, db.local, db.snapshots], async () => {
    const snapshot = await db.snapshots.get('lastImport')
    if (!snapshot) return false
    await writeTables(snapshot.tables)
    await setLocal('importHistory', snapshot.importHistory)
    if (snapshot.memberId) await setLocal('memberId', snapshot.memberId)
    else await db.local.delete('memberId')
    await db.snapshots.delete('lastImport')
    return true
  })
}
