import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, getLocal, setLocal } from '../db/db'
import { parseExport } from '../lib/exchange'
import { guessMapping, type ColumnMapping } from '../lib/statement'
import type { StatementDraft } from '../lib/statementReview'
import { prepareExport } from './exchange'
import { startFresh } from './onboarding'
import {
  MAX_STATEMENT_BYTES,
  MAX_STATEMENT_ROWS,
  SETUPS_MAX,
  importStatement,
  openStatementFile,
  recallStatementSetup,
  rememberStatementSetup,
  undoStatementImport,
  type StatementSetup,
} from './statement'
import { NoRateError, addRate, deleteTransaction, savePlanItem, saveTransaction, updateHousehold } from './store'

/* Виписки тут вигадані: банки, крамниці й суми не справжні. */

const HU = [
  'Kitalált Bank Zrt.',
  'Számlatörténet',
  '',
  'Könyvelés dátuma;Összeg;Devizanem;Partner neve;Közlemény',
  '2026.11.03.;-12 345;HUF;MINTA ÉLELMISZER KFT;Kártyás vásárlás',
  '2026.11.10.;450 000;HUF;MINTA MUNKÁLTATÓ ZRT;Munkabér',
].join('\r\n')

const blob = (text: string | Uint8Array) => new Blob([text as BlobPart])

async function wipe() {
  await db.delete()
  await db.open()
}

beforeEach(async () => {
  await wipe()
  await startFresh({
    me: { name: 'Адам', kind: 'adult', emoji: '🧑', color: '#2563eb' },
    others: [{ name: 'Єва', kind: 'adult', emoji: '👩', color: '#db2777' }],
    baseCurrency: 'HUF',
    monthStartDay: 1,
    openingBalance: 1_000_000,
    openingDate: null,
    reserveFund: 0,
  })
})

const draft = (over: Partial<StatementDraft> = {}): StatementDraft => ({
  line: 2,
  date: '2026-11-03',
  kind: 'expense',
  amount: 12_345,
  currency: 'HUF',
  categoryId: 'preset.expense.food.groceries',
  rhythm: 'variable',
  memberId: null,
  note: 'MINTA ÉLELMISZER KFT · Kártyás vásárlás',
  planItemId: null,
  dueDate: null,
  ...over,
})

describe('файл виписки', () => {
  it('CSV читається: кодування й роздільник — із самого файлу', async () => {
    const check = await openStatementFile(blob(HU), 'kivonat.csv')
    expect(check).toMatchObject({ ok: true, file: { name: 'kivonat.csv', encoding: 'utf-8', delimiter: ';' } })
    if (!check.ok) return
    expect(check.file.rows).toHaveLength(5)
    expect(check.file.rows[3]).toEqual(['2026.11.03.', '-12 345', 'HUF', 'MINTA ÉLELMISZER KFT', 'Kártyás vásárlás'])
  })

  it('те, що не є таблицею CSV, не читається', async () => {
    const reason = async (content: string | Uint8Array) => {
      const check = await openStatementFile(blob(content))
      return check.ok ? 'ok' : check.reason
    }
    expect(await reason('')).toBe('empty')
    expect(await reason('\r\n\r\n   \r\n')).toBe('empty')
    expect(await reason(Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]))).toBe('excel')
    expect(await reason(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toBe('excel')
    expect(await reason('%PDF-1.7\n1 0 obj')).toBe('pdf')
    expect(await reason('<html><body><table><tr><td>2026.11.03</td><td>-12 345</td></tr></table></body></html>')).toBe('notTable')
    expect(await reason('Просто текст без жодної таблиці.\nЩе один рядок.')).toBe('notTable')
    expect(await reason(Uint8Array.from({ length: 600 }, (_, i) => (i * 7) % 32))).toBe('notTable')
  })

  it('завеликий файл і задовга виписка не читаються', async () => {
    const big = { size: MAX_STATEMENT_BYTES + 1, arrayBuffer: () => Promise.reject(new Error('must not be read')) } as unknown as Blob
    expect(await openStatementFile(big)).toEqual({ ok: false, reason: 'tooBig' })
    const row = '2026.11.03;-1;HUF\n'
    expect((await openStatementFile(blob(row.repeat(MAX_STATEMENT_ROWS)))).ok).toBe(true)
    expect(await openStatementFile(blob(row.repeat(MAX_STATEMENT_ROWS + 1)))).toEqual({ ok: false, reason: 'tooBig' })
  })

  it('файл, який не вдалося прочитати', async () => {
    const broken = { size: 10, arrayBuffer: () => Promise.reject(new Error('gone')) } as unknown as Blob
    expect(await openStatementFile(broken)).toEqual({ ok: false, reason: 'unreadable' })
  })
})

describe('знайомі виписки', () => {
  const rowsOf = async (text: string) => {
    const check = await openStatementFile(blob(text))
    if (!check.ok) throw new Error(check.reason)
    return check.file.rows
  }
  const setupOf = (mapping: ColumnMapping, over: Partial<StatementSetup> = {}): StatementSetup => ({ mapping, currency: null, flip: false, ...over })

  it('виписка того самого вигляду читається так, як її виправили минулого разу', async () => {
    const rows = await rowsOf(HU)
    expect(await recallStatementSetup(rows)).toBeNull()
    const fixed = setupOf({ ...guessMapping(rows)!, description: [3] }, { flip: true })
    await rememberStatementSetup(rows, fixed)
    expect(await recallStatementSetup(rows)).toEqual(fixed)
    // Наступного місяця ті самі колонки, інші рядки.
    const next = await rowsOf(HU.replace('2026.11.03.;-12 345', '2026.12.04.;-9 990').replace('2026.11.10.', '2026.12.10.'))
    expect(await recallStatementSetup(next)).toEqual(fixed)
    // Інший банк — інші колонки: запам'ятане не підходить.
    expect(await recallStatementSetup(await rowsOf('Date,Amount,Description\n2026-11-03,-4.50,Sample Coffee'))).toBeNull()
  })

  it('нове виправлення заступає старе, а інші виписки лишаються', async () => {
    const rows = await rowsOf(HU)
    const other = await rowsOf('Date,Amount,Description\n2026-11-03,-4.50,Sample Coffee')
    const guess = guessMapping(rows)!
    await rememberStatementSetup(rows, setupOf(guess))
    await rememberStatementSetup(other, setupOf(guessMapping(other)!, { currency: 'EUR' }))
    await rememberStatementSetup(rows, setupOf({ ...guess, description: [4] }))
    expect((await recallStatementSetup(rows))!.mapping.description).toEqual([4])
    expect((await recallStatementSetup(other))!.currency).toBe('EUR')
    expect(await getLocal<unknown[]>('statementSetups')).toHaveLength(2)
  })

  it('виписка без заголовка впізнається за кількістю колонок, якщо колонки підходять', async () => {
    const rows = await rowsOf('2026.11.03;-12 345;MINTA BOLT\n2026.11.10;450 000;MUNKABER')
    const setup = setupOf(guessMapping(rows)!)
    await rememberStatementSetup(rows, setup)
    expect(await recallStatementSetup(await rowsOf('2026.12.03;-1 000;PELDA\n2026.12.10;2 000;MINTA'))).toEqual(setup)
    expect(await recallStatementSetup(await rowsOf('2026.12.03;-1 000\n2026.12.10;2 000'))).toBeNull()
  })

  it('колонки виписки без заголовка не чіпляються до файлу з заголовком і тією самою кількістю колонок', async () => {
    const bare = await rowsOf('05/11/2026|Sample shop|-4590\nnote|card ending 0000|\n06/11/2026|Other shop|-1200')
    const setup = setupOf({ headerRows: 0, date: 0, dateFormat: 'dmy', amount: 2, debit: null, credit: null, description: [1], currency: null })
    await rememberStatementSetup(bare, setup)
    expect(await recallStatementSetup(bare)).toEqual(setup)
    // Три колонки, але перший рядок — назви колонок: це інша виписка, її застосунок читає сам.
    const withHeader = await rowsOf('Date,Merchant,Amount\n2026-12-01,Sample Bookstore,5400\n2026-12-03,Sample Bakery,1290')
    expect(await recallStatementSetup(withHeader)).toBeNull()
    expect(guessMapping(withHeader)!.headerRows).toBe(1)
  })

  it('телефон пам\'ятає обмежену кількість виписок', async () => {
    for (let i = 0; i <= SETUPS_MAX; i++) {
      const rows = await rowsOf(`Date,Amount,${'x,'.repeat(i)}Note\n2026-11-03,-4.50,${'1,'.repeat(i)}Sample`)
      await rememberStatementSetup(rows, setupOf(guessMapping(rows)!))
      // Час запису — з точністю до мілісекунди: наступний запис має бути пізнішим.
      await new Promise((resolve) => setTimeout(resolve, 2))
    }
    expect(await getLocal<unknown[]>('statementSetups')).toHaveLength(SETUPS_MAX)
    // Найдавніша забулась, найновіша на місці.
    expect(await recallStatementSetup(await rowsOf('Date,Amount,Note\n2026-11-03,-4.50,Sample'))).toBeNull()
    const last = `Date,Amount,${'x,'.repeat(SETUPS_MAX)}Note\n2026-11-03,-4.50,${'1,'.repeat(SETUPS_MAX)}Sample`
    expect(await recallStatementSetup(await rowsOf(last))).not.toBeNull()
  })

  it('зіпсоване у сховищі телефона пропускається, непридатне не запам\'ятовується', async () => {
    const rows = await rowsOf(HU)
    const good = setupOf(guessMapping(rows)!)
    await rememberStatementSetup(rows, good)
    const [stored] = (await getLocal<Record<string, unknown>[]>('statementSetups'))!
    await setLocal('statementSetups', [{ ...stored, setup: { mapping: { date: 'x' } } }, 'сміття', null, stored])
    expect(await recallStatementSetup(rows)).toEqual(good)
    await setLocal('statementSetups', 'сміття')
    expect(await recallStatementSetup(rows)).toBeNull()
    await expect(rememberStatementSetup(rows, setupOf(good.mapping, { currency: 'XXX' }))).rejects.toThrow()
    // Колонки, яких у цьому файлі немає: запам'ятане не застосовується.
    await rememberStatementSetup(rows, setupOf({ ...good.mapping, description: [9] }))
    expect(await recallStatementSetup(rows)).toBeNull()
  })

  it('запам\'ятані колонки у файл обміну не потрапляють', async () => {
    const rows = await rowsOf(HU)
    await rememberStatementSetup(rows, setupOf(guessMapping(rows)!))
    const { text } = await prepareExport('0.12.0')
    expect(text).not.toContain('statementSetups')
    expect(text).not.toContain('Könyvelés')
    expect(parseExport(text).ok).toBe(true)
  })
})

describe('запис рядків виписки', () => {
  it('рядки стають звичайними записами в порядку виписки', async () => {
    const ids = await importStatement([
      draft(),
      draft({ line: 3, date: '2026-11-03', amount: 990, note: '  PELDA PEKSEG  ' }),
      draft({ line: 4, date: '2026-11-10', kind: 'income', amount: 450_000, categoryId: 'preset.income.salary', rhythm: 'fixed', note: 'Munkabér' }),
    ])
    expect(ids).toHaveLength(3)
    const records = await db.transactions.bulkGet(ids)
    const meId = await getLocal<string>('memberId')
    expect(records.map((r) => [r!.date, r!.kind, r!.amount, r!.baseAmount, r!.currency, r!.categoryId, r!.rhythm, r!.note])).toEqual([
      ['2026-11-03', 'expense', 12_345, 12_345, 'HUF', 'preset.expense.food.groceries', 'variable', 'MINTA ÉLELMISZER KFT · Kártyás vásárlás'],
      ['2026-11-03', 'expense', 990, 990, 'HUF', 'preset.expense.food.groceries', 'variable', 'PELDA PEKSEG'],
      ['2026-11-10', 'income', 450_000, 450_000, 'HUF', 'preset.income.salary', 'fixed', 'Munkabér'],
    ])
    for (const record of records) {
      expect(record).toMatchObject({ createdBy: meId, updatedBy: meId, deleted: false, baseRev: null, planItemId: null, dueDate: null, goalId: null })
    }
    // Час створення зростає разом із номером рядка: записи одного дня не міняються місцями.
    const created = records.map((r) => r!.createdAt)
    expect([...created].sort()).toEqual(created)
    expect(new Set(created).size).toBe(3)
    expect(new Set(records.map((r) => r!.rev)).size).toBe(3)
  })

  it('чужа валюта перераховується за курсом на дату рядка, а без курсу не записується нічого', async () => {
    await updateHousehold({ currencies: ['HUF', 'EUR'] })
    await expect(importStatement([draft(), draft({ line: 3, currency: 'EUR', amount: 1250 })])).rejects.toBeInstanceOf(NoRateError)
    expect(await db.transactions.count()).toBe(0)
    await addRate('EUR', '2026-01-01', '400')
    await addRate('EUR', '2026-11-05', '410')
    const ids = await importStatement([
      draft({ line: 3, date: '2026-11-04', currency: 'EUR', amount: 1250 }),
      draft({ line: 4, date: '2026-11-06', currency: 'EUR', amount: 1250 }),
    ])
    expect((await db.transactions.bulkGet(ids)).map((r) => r!.baseAmount)).toEqual([5000, 5125])
  })

  it('оплата планового платежу позначає раз сплаченим', async () => {
    const itemId = await savePlanItem({
      name: 'Оренда',
      kind: 'expense',
      categoryId: 'preset.expense.housing.rent',
      memberId: null,
      currency: 'HUF',
      amount: 185_000,
      amountFrom: null,
      schedule: { unit: 'month', every: 1, anchorDate: '2026-11-10', weekendShift: 'none' },
      endDate: null,
      setAside: false,
      remindDays: 3,
      loan: null,
    })
    const [id] = await importStatement([
      draft({ date: '2026-11-12', amount: 185_000, categoryId: 'preset.expense.housing.rent', rhythm: 'fixed', note: 'LAKBER', planItemId: itemId, dueDate: '2026-11-10' }),
    ])
    expect(await db.transactions.get(id!)).toMatchObject({ planItemId: itemId, dueDate: '2026-11-10', date: '2026-11-12' })
    expect(await db.transactions.where('planItemId').equals(itemId).count()).toBe(1)
  })

  it('непридатний рядок зупиняє весь імпорт', async () => {
    const good = draft()
    const cases: [string, StatementDraft][] = [
      ['типу немає', draft({ line: 3, categoryId: 'nope' })],
      ['тип іншого виду', draft({ line: 3, categoryId: 'preset.income.salary' })],
      ['планового платежу немає', draft({ line: 3, planItemId: 'nope', dueDate: '2026-11-10' })],
      ['сума нульова', draft({ line: 3, amount: 0 })],
      ['дата не дата', draft({ line: 3, date: '2026-13-40' })],
      ['примітка задовга', draft({ line: 3, note: 'x'.repeat(501) })],
    ]
    for (const [name, bad] of cases) {
      await expect(importStatement([good, bad]), name).rejects.toThrow()
      expect(await db.transactions.count(), name).toBe(0)
    }
    expect(await importStatement([])).toEqual([])
  })

  it('видалений тип чи плановий платіж теж не годяться', async () => {
    const itemId = await savePlanItem({
      name: 'Оренда',
      kind: 'expense',
      categoryId: 'preset.expense.housing.rent',
      memberId: null,
      currency: 'HUF',
      amount: 185_000,
      amountFrom: null,
      schedule: { unit: 'month', every: 1, anchorDate: '2026-11-10', weekendShift: 'none' },
      endDate: null,
      setAside: false,
      remindDays: 3,
      loan: null,
    })
    const item = (await db.planItems.get(itemId))!
    await db.planItems.put({ ...item, deleted: true })
    await expect(importStatement([draft({ planItemId: itemId, dueDate: '2026-11-10' })])).rejects.toThrow()
    const category = (await db.categories.get('preset.expense.food.groceries'))!
    await db.categories.put({ ...category, deleted: true })
    await expect(importStatement([draft()])).rejects.toThrow()
    expect(await db.transactions.count()).toBe(0)
  })

  it('скасування прибирає записи з виписки й не чіпає інших', async () => {
    const own = await saveTransaction({ date: '2026-11-02', kind: 'expense', amount: 500, currency: 'HUF', categoryId: 'preset.expense.food.groceries', rhythm: 'variable', memberId: null, note: '' })
    const ids = await importStatement([draft(), draft({ line: 3, amount: 990 }), draft({ line: 4, amount: 700 })])
    // Один із записів користувач уже видалив сам.
    await deleteTransaction(ids[2]!)
    const before = (await db.transactions.get(ids[0]!))!
    expect(await undoStatementImport(ids)).toBe(2)
    const after = await db.transactions.bulkGet(ids)
    expect(after.map((r) => r!.deleted)).toEqual([true, true, true])
    // Запис не зникає фізично: він позначений видаленим і має нову версію, тож видалення дійде й до другого телефона.
    expect(after[0]!.rev).not.toBe(before.rev)
    expect((await db.transactions.get(own))!.deleted).toBe(false)
    expect(await undoStatementImport(ids)).toBe(0)
    expect(await undoStatementImport(['nope'])).toBe(0)
  })
})
