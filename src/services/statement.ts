import { z } from 'zod'
import { db, getLocal, setLocal } from '../db/db'
import { HOUSEHOLD_ID, type Transaction } from '../lib/model'
import { isKnownCurrency } from '../lib/money'
import { toBaseAmount } from '../lib/rates'
import { createRecord, deleteRecord } from '../lib/record'
import {
  decodeStatement,
  isValidMapping,
  mappingKey,
  parseDelimited,
  readsFirstRow,
  statementWidth,
  type ColumnMapping,
  type StatementEncoding,
} from '../lib/statement'
import type { StatementDraft } from '../lib/statementReview'
import { NoRateError, checked, currentStamp } from './store'

/**
 * Імпорт банківської виписки: читання файлу, пам'ять про колонки знайомих банків і запис вибраних рядків.
 * Файл читається на телефоні й нікуди не надсилається; у базу потрапляють лише рядки, які користувач лишив.
 */

/* ---------- Файл ---------- */

/** Що пропонує вікно вибору файлу. Android називає CSV по-різному, тому перелік широкий: вміст перевіряється окремо. */
export const STATEMENT_ACCEPT =
  '.csv,.tsv,.txt,text/csv,text/comma-separated-values,text/tab-separated-values,text/plain,application/csv,application/vnd.ms-excel,application/octet-stream'

/** Найбільший файл виписки. Рік операцій однієї картки — це сотні кілобайтів. */
export const MAX_STATEMENT_BYTES = 5 * 1024 * 1024

/** Найбільше рядків: більше екран перегляду телефона не подужає. */
export const MAX_STATEMENT_ROWS = 5000

export interface StatementFile {
  name: string
  rows: string[][]
  encoding: StatementEncoding
  delimiter: string
}

/**
 * Чому файл не годиться: завеликий, порожній, це таблиця Excel чи PDF (потрібен CSV), це не таблиця
 * або файл не вдалося прочитати.
 */
export type StatementFileError = 'tooBig' | 'empty' | 'excel' | 'pdf' | 'notTable' | 'unreadable'

export type StatementFileCheck = { ok: true; file: StatementFile } | { ok: false; reason: StatementFileError }

const startsWith = (bytes: Uint8Array, ...signature: number[]) => signature.every((byte, i) => bytes[i] === byte)

/** Частка керівних знаків, після якої текст вважається двійковим файлом. */
const BINARY_SHARE = 0.01

function looksBinary(text: string): boolean {
  const sample = text.slice(0, 4096)
  let odd = 0
  for (let i = 0; i < sample.length; i++) {
    const code = sample.charCodeAt(i)
    if (code < 9 || (code > 13 && code < 32) || code === 0xfffd) odd++
  }
  return sample.length > 0 && odd / sample.length > BINARY_SHARE
}

/** Читає файл виписки: кодування й роздільник визначаються з нього самого. Бази не торкається. */
export async function openStatementFile(file: Blob, name = ''): Promise<StatementFileCheck> {
  if (file.size > MAX_STATEMENT_BYTES) return { ok: false, reason: 'tooBig' }
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
  if (bytes.length === 0) return { ok: false, reason: 'empty' }
  // XLSX — це архів ZIP, старий XLS — контейнер OLE: ні те, ні те текстом не прочитати.
  if (startsWith(bytes, 0x50, 0x4b, 0x03, 0x04) || startsWith(bytes, 0xd0, 0xcf, 0x11, 0xe0)) return { ok: false, reason: 'excel' }
  if (startsWith(bytes, 0x25, 0x50, 0x44, 0x46)) return { ok: false, reason: 'pdf' }
  let text: string
  let encoding: StatementEncoding
  try {
    ;({ text, encoding } = decodeStatement(bytes))
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
  if (looksBinary(text) || /^\s*</.test(text)) return { ok: false, reason: 'notTable' }
  const { delimiter, rows } = parseDelimited(text)
  if (rows.length === 0) return { ok: false, reason: 'empty' }
  if (rows.length > MAX_STATEMENT_ROWS) return { ok: false, reason: 'tooBig' }
  // Таблиця має щонайменше дві колонки: дату й суму.
  if (!rows.some((row) => row.length > 1)) return { ok: false, reason: 'notTable' }
  return { ok: true, file: { name, rows, encoding, delimiter } }
}

/* ---------- Знайомі виписки ---------- */

/** Як читати виписку: колонки, валюта рядків без своєї валюти й чи міняти місцями витрати з надходженнями. */
export interface StatementSetup {
  mapping: ColumnMapping
  /** Валюта всієї виписки, коли колонки валюти немає; `null` — базова. */
  currency: string | null
  /** Додатні суми — це витрати: так пише виписка кредитної картки. */
  flip: boolean
}

interface StoredSetup {
  /** Підпис формату виписки (`mappingKey`). */
  key: string
  setup: StatementSetup
  savedAt: string
}

/** Скільки різних виписок пам'ятає телефон: найдавніші забуваються. */
export const SETUPS_MAX = 12

const column = z.number().int().min(0)
const storedSchema = z.object({
  key: z.string().min(1).max(2000),
  savedAt: z.string(),
  setup: z.object({
    mapping: z.object({
      headerRows: column,
      date: column,
      dateFormat: z.enum(['ymd', 'dmy', 'mdy']),
      amount: column.nullable(),
      debit: column.nullable(),
      credit: column.nullable(),
      description: z.array(column).max(50),
      currency: column.nullable(),
    }),
    currency: z.string().refine(isKnownCurrency).nullable(),
    flip: z.boolean(),
  }),
})

/** Те, що лежить у сховищі телефона; зіпсовані записи пропускаються. Найновіші — першими. */
async function storedSetups(): Promise<StoredSetup[]> {
  const value = await getLocal<unknown>('statementSetups')
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => storedSchema.safeParse(entry))
    .flatMap((parsed) => (parsed.success ? [parsed.data] : []))
    .sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : 0))
}

/**
 * Чи телефон уже читав виписку такого самого вигляду: той самий рядок заголовка на тому самому місці.
 * Повертає запам'ятані колонки, якщо вони підходять і до цього файлу.
 *
 * У виписки без заголовка підпис — лише кількість колонок, а стільки ж колонок може мати й зовсім інший файл.
 * Тому такі запам'ятані колонки підходять лише файлу, чий перший рядок справді читається як операція.
 */
export async function recallStatementSetup(rows: readonly (readonly string[])[]): Promise<StatementSetup | null> {
  for (const { key, setup } of await storedSetups()) {
    const { headerRows } = setup.mapping
    if (headerRows > rows.length || mappingKey(rows, headerRows) !== key) continue
    if (!isValidMapping(setup.mapping, statementWidth(rows, headerRows))) continue
    if (headerRows === 0 && !readsFirstRow(rows, setup.mapping)) continue
    return setup
  }
  return null
}

/** Запам'ятовує, як читати виписку такого вигляду. Телефон пам'ятає `SETUPS_MAX` останніх. */
export async function rememberStatementSetup(rows: readonly (readonly string[])[], setup: StatementSetup): Promise<void> {
  const key = mappingKey(rows, setup.mapping.headerRows)
  const entry: StoredSetup = storedSchema.parse({ key, setup, savedAt: new Date().toISOString() })
  await db.transaction('rw', db.local, async () => {
    const others = (await storedSetups()).filter((stored) => stored.key !== key)
    await setLocal('statementSetups', [entry, ...others].slice(0, SETUPS_MAX))
  })
}

/* ---------- Запис ---------- */

/**
 * Створює записи з вибраних рядків виписки одним кроком: або всі, або жодного. Повертає їхні `id` у порядку рядків.
 * Сума в базовій валюті фіксується за курсом на дату рядка, як і в записі, внесеному вручну.
 */
export async function importStatement(drafts: readonly StatementDraft[]): Promise<string[]> {
  if (drafts.length === 0) return []
  const stamp = await currentStamp()
  const started = Date.parse(stamp.now)
  return db.transaction('rw', db.transactions, db.household, db.rates, db.categories, db.planItems, async () => {
    const household = await db.household.get(HOUSEHOLD_ID)
    if (!household) throw new Error('household is not set up')
    const rates = await db.rates.toArray()
    const records: Transaction[] = []
    for (const [i, draft] of drafts.entries()) {
      const base = toBaseAmount(draft.amount, draft.currency, draft.date, household.baseCurrency, rates)
      if (!base) throw new NoRateError(draft.currency)
      const category = await db.categories.get(draft.categoryId)
      if (!category || category.deleted || category.kind !== draft.kind) throw new Error(`category ${draft.categoryId} does not fit line ${draft.line}`)
      const linked = draft.planItemId !== null && draft.dueDate !== null
      if (linked) {
        const item = await db.planItems.get(draft.planItemId!)
        if (!item || item.deleted || item.kind !== draft.kind) throw new Error(`plan item ${draft.planItemId} does not fit line ${draft.line}`)
      }
      // Записи одного дня лишаються в порядку виписки: час створення кожного наступного на мить пізніший.
      const at = { by: stamp.by, now: new Date(started + i).toISOString() }
      records.push(
        checked(
          'transactions',
          createRecord<Transaction>(
            {
              date: draft.date,
              kind: draft.kind,
              amount: draft.amount,
              currency: draft.currency,
              baseAmount: base.baseAmount,
              categoryId: draft.categoryId,
              rhythm: draft.rhythm,
              memberId: draft.memberId,
              note: draft.note.trim(),
              planItemId: linked ? draft.planItemId : null,
              dueDate: linked ? draft.dueDate : null,
              goalId: null,
            },
            at,
          ),
        ),
      )
    }
    await db.transactions.bulkPut(records)
    return records.map((record) => record.id)
  })
}

/** Скасовує імпорт: записи, створені з виписки, позначаються видаленими. Повертає, скільки їх прибрано. */
export async function undoStatementImport(ids: readonly string[]): Promise<number> {
  const stamp = await currentStamp()
  return db.transaction('rw', db.transactions, async () => {
    let removed = 0
    for (const id of ids) {
      const existing = await db.transactions.get(id)
      if (!existing || existing.deleted) continue
      await db.transactions.put(deleteRecord(existing, stamp))
      removed++
    }
    return removed
  })
}
