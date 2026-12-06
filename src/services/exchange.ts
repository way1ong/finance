import { db, getLocal, setLocal, type Snapshot } from '../db/db'
import {
  buildExport,
  countRecords,
  exportFileName,
  isOwnFile,
  isStale,
  parseExport,
  prepareRestore,
  rememberImport,
  rememberRestore,
  serializeExport,
  type ExportFile,
  type ImportHistory,
  type ParseFailure,
} from '../lib/exchange'
import { applyMerge, mergeBlocker, planMerge, type MergeChoices, type MergePlan } from '../lib/merge'
import { TABLE_NAMES, type TableName, type Tables } from '../lib/model'
import { decryptText, encryptText, isSecretText, isValidPassword } from '../lib/secretBox'
import { checked } from './store'

/**
 * Обмін файлом: повний експорт, злиття файлу другого телефона за правилами `lib/merge.ts`
 * і повне відновлення з файлу (заміна всіх даних) — для власної резервної копії.
 *
 * Якщо на телефоні встановлено пароль файлу, експорт шифрується ним (`lib/secretBox.ts`):
 * звичайний файл обміну лежить усередині зашифрованої обгортки, і формат самого файлу той самий.
 */

const SYNCED = TABLE_NAMES.map((name) => db[name])

/** Усі таблиці, що синхронізуються, разом із видаленими записами. */
export async function readTables(): Promise<Tables> {
  return db.transaction('r', SYNCED, async () => {
    const out = {} as Record<TableName, unknown[]>
    for (const name of TABLE_NAMES) out[name] = await db[name].toArray()
    return out as unknown as Tables
  })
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
  /** Вміст зашифровано паролем файлу цього телефона. */
  encrypted: boolean
}

/** Пароль, яким цей телефон шифрує файли й пробує відкрити чужі; `null` — файли не шифруються. */
export async function getExportPassword(): Promise<string | null> {
  const value = await getLocal<unknown>('exportPassword')
  return typeof value === 'string' && isValidPassword(value) ? value : null
}

/** Пароль не годиться: закороткий, задовгий або не текст. */
export class PasswordError extends Error {
  constructor() {
    super('this password cannot be used')
    this.name = 'PasswordError'
  }
}

/** Встановлює або замінює пароль файлу. Старі файли лишаються зашифрованими старим паролем. */
export async function setExportPassword(password: string): Promise<void> {
  if (!isValidPassword(password)) throw new PasswordError()
  await setLocal('exportPassword', password.normalize('NFC'))
}

/** Прибирає пароль: наступні файли з цього телефона не шифруються. */
export async function removeExportPassword(): Promise<void> {
  await db.local.delete('exportPassword')
}

/** Готує файл експорту наперед, щоб «Поділитися» викликалося одразу по натисканню. */
export async function prepareExport(appVersion: string): Promise<PreparedExport> {
  const [tables, deviceId, memberId, password] = await Promise.all([
    readTables(),
    getLocal<string>('deviceId'),
    getLocal<string>('memberId'),
    getExportPassword(),
  ])
  const now = new Date()
  const file = buildExport(tables, {
    appVersion,
    exportedAt: now.toISOString(),
    deviceId: deviceId ?? 'unknown',
    memberId: memberId ?? null,
  })
  const me = tables.members.find((m) => m.id === memberId)
  const plain = serializeExport(file)
  return {
    name: exportFileName(now, me?.name ?? ''),
    text: password === null ? plain : await encryptText(plain, password),
    exportedAt: file.exportedAt,
    encrypted: password !== null,
  }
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

/** Який пароль уже пробували на зашифрованому файлі: жодного, пароль цього телефона чи щойно введений. */
export type PasswordTried = 'none' | 'saved' | 'typed'

export type ImportCheck =
  | { ok: true; file: ExportFile; /** Файл був зашифрований. */ encrypted: boolean }
  | ParseFailure
  /** Телефон не дав прочитати файл. */
  | { ok: false; reason: 'unreadable' }
  /** Файл зашифровано, і потрібен пароль. `text` — вміст файлу, щоб перевірити його ще раз із паролем. */
  | { ok: false; reason: 'password'; text: string; tried: PasswordTried }
  /** Зашифрований файл пошкоджено: його не відкриє жоден пароль. */
  | { ok: false; reason: 'damaged' }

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

/**
 * Перевіряє вміст файлу імпорту: схема й версія формату. Що з файлом можна зробити, каже `previewImport`.
 *
 * Зашифрований файл спершу розшифровується: паролем `typed`, якщо його введено, інакше паролем
 * цього телефона. Якщо пароль не підійшов або його немає, відповідь — `password`, і перевірку
 * повторюють із введеним паролем. Бази не змінює.
 */
export async function checkImport(text: string, typed?: string): Promise<ImportCheck> {
  if (!isSecretText(text)) {
    const parsed = parseExport(text)
    return parsed.ok ? { ...parsed, encrypted: false } : parsed
  }
  const saved = typed === undefined ? await getExportPassword() : null
  // Без пароля це перевірка самого файлу: пошкоджений чи надто новий видно одразу.
  const opened = await decryptText(text, typed ?? saved ?? '')
  if (opened.ok) {
    const parsed = parseExport(opened.text)
    return parsed.ok ? { ...parsed, encrypted: true } : parsed
  }
  if (opened.reason === 'damaged') return { ok: false, reason: 'damaged' }
  if (opened.reason === 'newer') return { ok: false, reason: 'newer', formatVersion: opened.version }
  return { ok: false, reason: 'password', text, tried: typed !== undefined ? 'typed' : saved !== null ? 'saved' : 'none' }
}

/** Чи є в базі дані, що синхронізуються (тобто чи пройдено перший запуск). */
export async function hasData(): Promise<boolean> {
  return (await db.household.count()) > 0
}

/** Що можна зробити з файлом на цьому телефоні. */
export type ImportMode =
  /** Файл другого телефона: злиття за правилами. */
  | 'merge'
  /** Власна копія цього телефона чи цього учасника: лише повне відновлення. */
  | 'own'
  /** Файл старіший за вже імпортований із того самого телефона: злиття повернуло б старі версії записів. */
  | 'stale'
  /** У файлі інша базова валюта: суми записів зафіксовані в різних валютах. */
  | 'currency'

export interface ImportPreview {
  file: ExportFile
  mode: ImportMode
  /** План злиття; є лише в режимі `merge`. */
  plan: MergePlan | null
  /** Час файлу, імпортованого раніше з того самого телефона; є в режимі `stale`. */
  lastImportedAt: string | null
  /** Скільки записів зараз на телефоні й у файлі, без видалених. */
  onPhone: Record<TableName, number>
  inFile: Record<TableName, number>
}

/** Дивиться, що файл змінив би на цьому телефоні. Бази не змінює. */
export async function previewImport(file: ExportFile): Promise<ImportPreview> {
  const [tables, history, deviceId, memberId] = await db.transaction('r', [...SYNCED, db.local], async () => [
    await readTables(),
    (await getLocal<ImportHistory>('importHistory')) ?? {},
    (await getLocal<string>('deviceId')) ?? null,
    (await getLocal<string>('memberId')) ?? null,
  ] as const)
  const base = { file, plan: null, lastImportedAt: null, onPhone: countRecords(tables), inFile: countRecords(file.tables) }
  if (isOwnFile(file, { deviceId, memberId })) return { ...base, mode: 'own' }
  if (isStale(file, history)) return { ...base, mode: 'stale', lastImportedAt: history[file.deviceId]! }
  const plan = planMerge(tables, file.tables)
  if (plan.blocked) return { ...base, mode: 'currency' }
  return { ...base, mode: 'merge', plan }
}

async function takeSnapshot(tables: Tables, memberId: string | null, history: ImportHistory): Promise<void> {
  const snapshot: Snapshot = { key: 'lastImport', takenAt: new Date().toISOString(), tables, memberId, importHistory: history }
  await db.snapshots.put(snapshot)
}

async function putRecords(tables: Tables): Promise<void> {
  for (const name of TABLE_NAMES) {
    const rows = (tables[name] as unknown[]).map((record) => checked(name, record))
    if (rows.length) await (db[name] as { bulkPut: (rows: unknown[]) => Promise<unknown> }).bulkPut(rows)
  }
}

export interface MergeOutcome {
  accepted: number
  kept: number
  duplicates: number
  skipped: number
  /** Скільки записів другий телефон ще не має в цій версії: нуль — передавати файл назад уже не треба. */
  outgoing: number
}

/** Файл не можна злити: він власний, старіший за вже імпортований або з іншою базовою валютою. */
export class MergeBlockedError extends Error {
  constructor(public mode: Exclude<ImportMode, 'merge'>) {
    super(`this file cannot be merged: ${mode}`)
    this.name = 'MergeBlockedError'
  }
}

/**
 * Злиття: вибір користувача застосовується однією операцією. План рахується наново з бази,
 * якою вона є в цю мить, тож вибір діє лише на ті версії записів, які користувач бачив.
 * Перед змінами зберігається знімок, і останній імпорт можна скасувати.
 */
export async function mergeFromFile(file: ExportFile, choices: MergeChoices): Promise<MergeOutcome> {
  const now = new Date().toISOString()
  return db.transaction('rw', [...SYNCED, db.local, db.snapshots], async () => {
    const history = (await getLocal<ImportHistory>('importHistory')) ?? {}
    const deviceId = (await getLocal<string>('deviceId')) ?? null
    const memberId = (await getLocal<string>('memberId')) ?? null
    if (isOwnFile(file, { deviceId, memberId })) throw new MergeBlockedError('own')
    if (isStale(file, history)) throw new MergeBlockedError('stale')
    const tables = await readTables()
    if (mergeBlocker(tables, file.tables)) throw new MergeBlockedError('currency')

    const result = applyMerge(tables, file.tables, choices, { by: memberId, now })
    // Знімок замінюється, лише коли є що скасовувати: порожній імпорт не стирає попередній знімок.
    if (result.changed) await takeSnapshot(tables, memberId, history)
    await putRecords(result.puts)
    await setLocal('importHistory', rememberImport(file, history))
    const { accepted, kept, duplicates, skipped, outgoing } = result
    return { accepted, kept, duplicates, skipped, outgoing }
  })
}

/**
 * Відновлення з файлу: усі таблиці замінюються вмістом файлу однією операцією.
 * Якщо база не порожня, перед цим зберігається знімок, і відновлення можна скасувати.
 * «Хто я» скидається, якщо такого персонажа у файлі немає.
 *
 * Файл другого телефона приймається цілком, тож `baseRev` кожного запису стає рівним `rev`.
 * Власна копія лишає свої `baseRev`. На новому телефоні ще невідомо, чия це копія:
 * записи зберігаються як у файлі, а вирішує вибір «хто я» (`settleRestore`).
 */
export async function restoreFromFile(file: ExportFile): Promise<void> {
  await db.transaction('rw', [...SYNCED, db.local, db.snapshots], async () => {
    const history = (await getLocal<ImportHistory>('importHistory')) ?? {}
    const deviceId = (await getLocal<string>('deviceId')) ?? null
    const memberId = (await getLocal<string>('memberId')) ?? null
    const fresh = (await db.household.count()) === 0 && memberId === null
    const tables = fresh || isOwnFile(file, { deviceId, memberId }) ? file.tables : prepareRestore(file.tables)

    if ((await db.household.count()) > 0) await takeSnapshot(await readTables(), memberId, history)
    await writeTables(tables)
    await setLocal('importHistory', rememberRestore(file, history))
    if (fresh) await setLocal('restoredFrom', file.memberId ?? '')
    else await db.local.delete('restoredFrom')
    const stillHere = tables.members.some((m) => m.id === memberId && !m.deleted)
    if (!stillHere) await db.local.delete('memberId')
  })
}

/**
 * Після відновлення на новому телефоні вибрано «хто я». Якщо це не той, хто створив файл,
 * то файл прийшов з другого телефона: усі записи прийнято, `baseRev` стає рівним `rev`.
 * Якщо той самий — це власна копія, і записи лишаються як у файлі.
 * Викликається всередині транзакції, що охоплює таблиці даних і локальні налаштування.
 */
export async function settleRestore(memberId: string): Promise<void> {
  const from = await getLocal<string>('restoredFrom')
  if (from === undefined) return
  if (from !== memberId) await writeTables(prepareRestore(await readTables()))
  await db.local.delete('restoredFrom')
}

/** Таблиці даних і локальні налаштування: те, що зачіпає `settleRestore`. */
export const SETTLE_SCOPE = [...SYNCED, db.local]

export async function getSnapshotTime(): Promise<string | null> {
  return (await db.snapshots.get('lastImport'))?.takenAt ?? null
}

/** Скасовує останній імпорт (злиття чи відновлення): повертає базу до знімка. */
export async function undoLastImport(): Promise<boolean> {
  return db.transaction('rw', [...SYNCED, db.local, db.snapshots], async () => {
    const snapshot = await db.snapshots.get('lastImport')
    if (!snapshot) return false
    await writeTables(snapshot.tables)
    await setLocal('importHistory', snapshot.importHistory)
    if (snapshot.memberId) await setLocal('memberId', snapshot.memberId)
    else await db.local.delete('memberId')
    await db.local.delete('restoredFrom')
    await db.snapshots.delete('lastImport')
    return true
  })
}
