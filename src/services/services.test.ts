import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, getLocal, setLocal } from '../db/db'
import { SEED_REV, presetKeys } from '../lib/categories'
import { parseExport } from '../lib/exchange'
import { generateFakeData } from '../lib/fakeData'
import { HOUSEHOLD_ID, TABLE_NAMES } from '../lib/model'
import { setMonthStart } from '../lib/month'
import {
  MAX_IMPORT_BYTES,
  checkImport,
  checkImportFile,
  getSnapshotTime,
  hasData,
  prepareExport,
  readTables,
  restoreFromFile,
  undoRestore,
} from './exchange'
import { chooseMe, createMe, startFresh, type FreshStart } from './onboarding'
import {
  NoRateError,
  addRate,
  deleteRate,
  deleteTransaction,
  moveCategory,
  removeCategory,
  removeMember,
  restoreCategory,
  restoreMember,
  saveCategory,
  saveMember,
  saveTransaction,
  updateHousehold,
  type TransactionInput,
} from './store'

const fresh: FreshStart = {
  me: { name: ' Адам ', kind: 'adult', emoji: '🧔', color: '#0f766e' },
  others: [
    { name: 'Єва', kind: 'adult', emoji: '👩', color: '#db2777' },
    { name: 'Мурчик', kind: 'pet', emoji: '🐱', color: '#ea580c' },
    { name: '   ', kind: 'child', emoji: '🧒', color: '#2563eb' },
  ],
  baseCurrency: 'HUF',
  monthStartDay: 10,
  openingBalance: 250_000,
  openingDate: '2026-12-01',
}

const expense = (over: Partial<TransactionInput> = {}): TransactionInput => ({
  date: '2026-12-05',
  kind: 'expense',
  amount: 12_500,
  currency: 'HUF',
  categoryId: 'preset.expense.food.groceries',
  rhythm: 'variable',
  memberId: null,
  note: '',
  ...over,
})

/** Порожня база, як на новому телефоні. */
async function wipe() {
  await db.delete()
  await db.open()
}

beforeEach(wipe)

describe('перший запуск', () => {
  it('створює мене, сім\'ю, налаштування й початкові типи', async () => {
    expect(await hasData()).toBe(false)
    await startFresh(fresh)
    expect(await hasData()).toBe(true)

    const meId = await getLocal<string>('memberId')
    const members = await db.members.toArray()
    expect(new Set(members.map((m) => m.name))).toEqual(new Set(['Адам', 'Єва', 'Мурчик']))
    const me = members.find((m) => m.id === meId)!
    expect(me.name).toBe('Адам')
    for (const m of members) expect(m.createdBy).toBe(meId)

    const household = (await db.household.get(HOUSEHOLD_ID))!
    expect(household.baseCurrency).toBe('HUF')
    expect(household.currencies).toEqual(['HUF', 'EUR', 'UAH'])
    expect(household.openingBalance).toBe(250_000)
    expect(household.openingDate).toBe('2026-12-01')
    expect(household.monthStarts).toEqual([{ fromMonth: '1970-01', day: 10 }])

    const categories = await db.categories.toArray()
    expect(categories).toHaveLength(presetKeys().length)
    expect(categories.every((c) => c.rev === SEED_REV)).toBe(true)
  })

  it('інша базова валюта стає першою в списку', async () => {
    await startFresh({ ...fresh, baseCurrency: 'EUR' })
    expect((await db.household.get(HOUSEHOLD_ID))!.currencies).toEqual(['EUR', 'HUF', 'UAH'])
  })

  it('не запускається вдруге поверх наявних даних', async () => {
    await startFresh(fresh)
    await expect(startFresh(fresh)).rejects.toThrow('already set up')
    expect(await db.members.count()).toBe(3)
  })
})

describe('записи', () => {
  beforeEach(() => startFresh(fresh))

  it('зберігає запис із позначкою «хто вніс»', async () => {
    const meId = await getLocal<string>('memberId')
    const id = await saveTransaction(expense({ note: '  Lidl  ' }))
    const t = (await db.transactions.get(id))!
    expect(t.amount).toBe(12_500)
    expect(t.baseAmount).toBe(12_500)
    expect(t.note).toBe('Lidl')
    expect(t.createdBy).toBe(meId)
    expect(t.updatedBy).toBe(meId)
    expect(t.baseRev).toBeNull()
    expect(t.deleted).toBe(false)
  })

  it('правку з іншого телефона видно в «хто змінив», автор лишається', async () => {
    const meId = await getLocal<string>('memberId')
    const id = await saveTransaction(expense())
    const eve = (await db.members.toArray()).find((m) => m.name === 'Єва')!
    await chooseMe(eve.id)
    await saveTransaction(expense({ note: 'ринок' }), id)
    const t = (await db.transactions.get(id))!
    expect(t.createdBy).toBe(meId)
    expect(t.updatedBy).toBe(eve.id)
  })

  it('без курсу іншу валюту зберегти не можна', async () => {
    await expect(saveTransaction(expense({ currency: 'EUR', amount: 2500 }))).rejects.toBeInstanceOf(NoRateError)
    expect(await db.transactions.count()).toBe(0)
  })

  it('фіксує суму в базовій валюті за курсом на дату запису', async () => {
    await addRate('EUR', '2026-01-01', '380')
    await addRate('EUR', '2026-12-01', '395,5')
    const old = await saveTransaction(expense({ currency: 'EUR', amount: 2500, date: '2026-06-10' }))
    const now = await saveTransaction(expense({ currency: 'EUR', amount: 2500 }))
    expect((await db.transactions.get(old))!.baseAmount).toBe(9500)
    expect((await db.transactions.get(now))!.baseAmount).toBe(9888)
  })

  it('історія не перераховується: новий курс не чіпає збережені записи', async () => {
    await addRate('EUR', '2026-01-01', '380')
    const id = await saveTransaction(expense({ currency: 'EUR', amount: 2500 }))
    await addRate('EUR', '2026-11-01', '400')
    await saveTransaction(expense({ currency: 'EUR', amount: 2500, note: 'лише примітка' }), id)
    expect((await db.transactions.get(id))!.baseAmount).toBe(9500)
    // Зміна суми — це вже нова сума: береться курс, чинний на дату запису.
    await saveTransaction(expense({ currency: 'EUR', amount: 3000, note: 'лише примітка' }), id)
    expect((await db.transactions.get(id))!.baseAmount).toBe(12000)
  })

  it('явний перерахунок бере чинний курс для тих самих суми й дати', async () => {
    const wrong = await addRate('EUR', '2026-01-01', '3800')
    const id = await saveTransaction(expense({ currency: 'EUR', amount: 2500 }))
    expect((await db.transactions.get(id))!.baseAmount).toBe(95000)
    // Помилку в курсі виправлено: запис лишається зі старою сумою, доки не попросять перерахувати.
    await deleteRate(wrong)
    await addRate('EUR', '2026-01-01', '380')
    await saveTransaction(expense({ currency: 'EUR', amount: 2500 }), id)
    expect((await db.transactions.get(id))!.baseAmount).toBe(95000)
    await saveTransaction(expense({ currency: 'EUR', amount: 2500 }), id, { recalculate: true })
    expect((await db.transactions.get(id))!.baseAmount).toBe(9500)
  })

  it('запис із зафіксованою сумою можна правити й без курсу', async () => {
    const rate = await addRate('EUR', '2026-01-01', '380')
    const id = await saveTransaction(expense({ currency: 'EUR', amount: 2500 }))
    await deleteRate(rate)
    await saveTransaction(expense({ currency: 'EUR', amount: 2500, note: 'корм' }), id)
    const saved = (await db.transactions.get(id))!
    expect(saved.note).toBe('корм')
    expect(saved.baseAmount).toBe(9500)
    await expect(saveTransaction(expense({ currency: 'EUR', amount: 2500 }), id, { recalculate: true })).rejects.toBeInstanceOf(NoRateError)
  })

  it('порожня правка не змінює версію', async () => {
    const id = await saveTransaction(expense())
    const before = (await db.transactions.get(id))!
    await saveTransaction(expense(), id)
    expect((await db.transactions.get(id))!.rev).toBe(before.rev)
  })

  it('видалення лишає запис із позначкою', async () => {
    const id = await saveTransaction(expense())
    await deleteTransaction(id)
    const t = (await db.transactions.get(id))!
    expect(t.deleted).toBe(true)
    expect(t.amount).toBe(12_500)
  })

  it('не пропускає в базу неправильний запис', async () => {
    await expect(saveTransaction(expense({ amount: 0 }))).rejects.toThrow()
    await expect(saveTransaction(expense({ amount: 10.5 }))).rejects.toThrow()
    await expect(saveTransaction(expense({ date: '2026-02-30' }))).rejects.toThrow()
    await expect(saveTransaction(expense({ note: 'x'.repeat(501) }))).rejects.toThrow()
    expect(await db.transactions.count()).toBe(0)
  })

  it('видалений курс перестає діяти', async () => {
    await addRate('EUR', '2026-01-01', '380')
    const wrong = await addRate('EUR', '2026-12-01', '3955')
    await deleteRate(wrong)
    const id = await saveTransaction(expense({ currency: 'EUR', amount: 100 }))
    expect((await db.transactions.get(id))!.baseAmount).toBe(380)
    await expect(addRate('EUR', '2026-12-01', 'нуль')).rejects.toThrow('invalid rate')
  })
})

describe('персонажі', () => {
  beforeEach(() => startFresh(fresh))

  it('додає й перейменовує', async () => {
    const id = await saveMember({ name: 'Марко', kind: 'child', emoji: '👦', color: '#2563eb' })
    await saveMember({ name: 'Марко-молодший', kind: 'child', emoji: '👦', color: '#2563eb' }, id)
    expect((await db.members.get(id))!.name).toBe('Марко-молодший')
    await expect(saveMember({ name: '  ', kind: 'child', emoji: '', color: '#2563eb' })).rejects.toThrow()
  })

  it('без записів видаляється, із записами — в архів і назад', async () => {
    const members = await db.members.toArray()
    const cat = members.find((m) => m.name === 'Мурчик')!
    const eve = members.find((m) => m.name === 'Єва')!
    await saveTransaction(expense({ categoryId: 'preset.expense.pets.petfood', memberId: cat.id }))

    expect(await removeMember(eve.id)).toBe('remove')
    expect((await db.members.get(eve.id))!.deleted).toBe(true)

    expect(await removeMember(cat.id)).toBe('archive')
    const archived = (await db.members.get(cat.id))!
    expect(archived.archived).toBe(true)
    expect(archived.deleted).toBe(false)

    await restoreMember(cat.id)
    expect((await db.members.get(cat.id))!.archived).toBe(false)
  })

  it('автор записів теж лишається в архіві, щоб було видно, хто вніс', async () => {
    const eve = (await db.members.toArray()).find((m) => m.name === 'Єва')!
    const adamId = (await getLocal<string>('memberId'))!
    await chooseMe(eve.id)
    await saveTransaction(expense())
    await chooseMe(adamId)
    expect(await removeMember(eve.id)).toBe('archive')
  })

  it('прибраний персонаж зникає з типів, де був за замовчуванням', async () => {
    const cat = (await db.members.toArray()).find((m) => m.name === 'Мурчик')!
    const petfood = (await db.categories.get('preset.expense.pets.petfood'))!
    await saveCategory({ ...petfood, defaultMemberId: cat.id }, petfood.id)
    await removeMember(cat.id)
    expect((await db.categories.get(petfood.id))!.defaultMemberId).toBeNull()
  })

  it('другий телефон додає себе', async () => {
    const id = await createMe({ name: 'Єва-2', kind: 'adult', emoji: '👩', color: '#7c3aed' })
    expect(await getLocal('memberId')).toBe(id)
    expect((await db.members.get(id))!.createdBy).toBe(id)
  })
})

describe('типи надходжень і витрат', () => {
  beforeEach(() => startFresh(fresh))

  const input = (over = {}) => ({
    name: 'Спорт',
    emoji: '🏃',
    kind: 'expense' as const,
    parentId: null,
    defaultRhythm: 'variable' as const,
    defaultMemberId: null,
    ...over,
  })

  it('додає тип у кінець і підтип під ним', async () => {
    const id = await saveCategory(input())
    const sub = await saveCategory(input({ name: 'Басейн', parentId: id }))
    const top = (await db.categories.get(id))!
    expect(top.order).toBe(120)
    expect(top.presetKey).toBeNull()
    expect((await db.categories.get(sub))!.parentId).toBe(id)
    expect((await db.categories.get(sub))!.order).toBe(10)
  })

  it('перейменований початковий тип зберігає ключ, а порожня назва повертає переклад', async () => {
    const food = (await db.categories.get('preset.expense.food'))!
    await saveCategory({ ...food, name: 'Харчі' }, food.id)
    expect((await db.categories.get(food.id))!.name).toBe('Харчі')
    expect((await db.categories.get(food.id))!.presetKey).toBe('expense.food')
    expect((await db.categories.get(food.id))!.rev).not.toBe(SEED_REV)
    await saveCategory({ ...food, name: '  ' }, food.id)
    expect((await db.categories.get(food.id))!.name).toBeNull()
  })

  it('власний тип без назви не зберігається', async () => {
    await expect(saveCategory(input({ name: ' ' }))).rejects.toThrow('category name is required')
  })

  it('тримає два рівні й один вид', async () => {
    await expect(saveCategory(input({ parentId: 'preset.expense.food.cafe' }))).rejects.toThrow('invalid parent')
    await expect(saveCategory(input({ parentId: 'preset.income.salary' }))).rejects.toThrow('invalid parent')
    const food = (await db.categories.get('preset.expense.food'))!
    await expect(saveCategory({ ...food, parentId: 'preset.expense.car' }, food.id)).rejects.toThrow('subcategories')
  })

  it('переносить підтип під інший тип, записи не змінюються', async () => {
    const txId = await saveTransaction(expense({ categoryId: 'preset.expense.food.cafe' }))
    const cafe = (await db.categories.get('preset.expense.food.cafe'))!
    await saveCategory({ ...cafe, parentId: 'preset.expense.leisure' }, cafe.id)
    const moved = (await db.categories.get(cafe.id))!
    expect(moved.parentId).toBe('preset.expense.leisure')
    expect(moved.order).toBe(10)
    expect((await db.transactions.get(txId))!.categoryId).toBe(cafe.id)
  })

  it('прибирає: без записів — видалення, із записами — архів; повертає з архіву', async () => {
    await saveTransaction(expense({ categoryId: 'preset.expense.food.cafe' }))
    expect(await removeCategory('preset.expense.clothes')).toEqual({ remove: ['preset.expense.clothes'], archive: [] })
    expect((await db.categories.get('preset.expense.clothes'))!.deleted).toBe(true)

    const plan = await removeCategory('preset.expense.food')
    expect(plan.archive.sort()).toEqual(['preset.expense.food', 'preset.expense.food.cafe'])
    expect(plan.remove).toEqual(['preset.expense.food.groceries'])
    expect((await db.categories.get('preset.expense.food'))!.archived).toBe(true)
    expect((await db.categories.get('preset.expense.food.groceries'))!.deleted).toBe(true)

    await restoreCategory('preset.expense.food.cafe')
    expect((await db.categories.get('preset.expense.food.cafe'))!.archived).toBe(false)
    expect((await db.categories.get('preset.expense.food'))!.archived).toBe(false)
  })

  it('пересуває тип серед сусідів', async () => {
    await moveCategory('preset.expense.food', -1)
    const food = (await db.categories.get('preset.expense.food'))!
    const housing = (await db.categories.get('preset.expense.housing'))!
    expect(food.order).toBeLessThan(housing.order)
    expect(food.rev).not.toBe(SEED_REV)
    const loans = (await db.categories.get('preset.expense.loans'))!
    expect(loans.rev).toBe(SEED_REV)
  })
})

describe('спільні налаштування', () => {
  beforeEach(() => startFresh(fresh))

  it('змінює залишок, дату й список валют; базова валюта завжди перша', async () => {
    await updateHousehold({ openingBalance: 1_000_000, openingDate: '2026-11-01', currencies: ['USD', 'EUR', 'USD'] })
    const household = (await db.household.get(HOUSEHOLD_ID))!
    expect(household.openingBalance).toBe(1_000_000)
    expect(household.openingDate).toBe('2026-11-01')
    expect(household.currencies).toEqual(['HUF', 'USD', 'EUR'])
    expect(household.baseCurrency).toBe('HUF')
  })

  it('зберігає правило початку бюджетного місяця з вибраного місяця', async () => {
    const household = (await db.household.get(HOUSEHOLD_ID))!
    await updateHousehold({ monthStarts: setMonthStart(household.monthStarts, '2027-01', 1) })
    expect((await db.household.get(HOUSEHOLD_ID))!.monthStarts).toEqual([
      { fromMonth: '1970-01', day: 10 },
      { fromMonth: '2027-01', day: 1 },
    ])
    await expect(updateHousehold({ monthStarts: [{ fromMonth: '2027-01', day: 31 }] })).rejects.toThrow()
  })
})

describe('експорт і відновлення', () => {
  /** Телефон А з вигаданими даними за три місяці й видаленим записом. */
  async function phoneA() {
    const fake = generateFakeData({ today: '2026-12-05', months: 3 })
    for (const name of TABLE_NAMES) {
      await (db[name] as { bulkPut: (rows: unknown[]) => Promise<unknown> }).bulkPut(fake.tables[name])
    }
    await setLocal('memberId', fake.meId)
    await setLocal('deviceId', 'device-a')
    const id = await saveTransaction(expense({ note: 'видалений' }))
    await deleteTransaction(id)
    return fake
  }

  it('файл містить усе, зокрема видалені записи, і проходить перевірку', async () => {
    const fake = await phoneA()
    const prepared = await prepareExport('0.2.0')
    expect(prepared.name).toMatch(/^finance-\d{4}-\d\d-\d\d-\d{4}-Адам\.json$/)
    const parsed = parseExport(prepared.text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.file.deviceId).toBe('device-a')
    expect(parsed.file.memberId).toBe(fake.meId)
    expect(parsed.file.tables.transactions).toHaveLength(fake.tables.transactions.length + 1)
    expect(parsed.file.tables.transactions.filter((t) => t.deleted)).toHaveLength(1)
  })

  it('експорт з одного телефона відновлюється на другому без втрат', async () => {
    await phoneA()
    const before = await readTables()
    const prepared = await prepareExport('0.2.0')

    await wipe()
    await setLocal('deviceId', 'device-b')
    const check = await checkImport(prepared.text)
    expect(check.ok).toBe(true)
    if (!check.ok) return
    await restoreFromFile(check.file)

    const after = await readTables()
    for (const name of TABLE_NAMES) {
      const sort = (rows: readonly { id: string; rev: string }[]) => [...rows].sort((a, b) => (a.id < b.id ? -1 : 1))
      expect(sort(after[name])).toEqual(sort(before[name]).map((r) => ({ ...r, baseRev: r.rev })))
    }
    // Порожня база: знімка немає, «хто я» ще не вибрано — телефон спитає.
    expect(await getSnapshotTime()).toBeNull()
    expect(await getLocal('memberId')).toBeUndefined()
    expect(await getLocal('importHistory')).toEqual({ 'device-a': prepared.exportedAt })
  })

  it('старіший файл із того самого телефона відхиляється', async () => {
    await phoneA()
    const older = await prepareExport('0.2.0')
    await new Promise((r) => setTimeout(r, 5))
    const newer = await prepareExport('0.2.0')
    await wipe()
    const first = await checkImport(newer.text)
    if (!first.ok) throw new Error('expected ok')
    await restoreFromFile(first.file)
    expect(await checkImport(older.text)).toEqual({ ok: false, reason: 'stale', lastImportedAt: newer.exportedAt })
    expect((await checkImport(newer.text)).ok).toBe(true)
  })

  it('відновлення поверх наявних даних робить знімок і скасовується', async () => {
    await phoneA()
    const prepared = await prepareExport('0.2.0')

    await wipe()
    await startFresh(fresh)
    const mine = await saveTransaction(expense({ note: 'моє' }))
    const meId = await getLocal<string>('memberId')
    const before = await readTables()

    const check = await checkImport(prepared.text)
    if (!check.ok) throw new Error('expected ok')
    await restoreFromFile(check.file)
    expect(await db.transactions.get(mine)).toBeUndefined()
    expect(await getLocal('memberId')).toBeUndefined()
    expect(await getSnapshotTime()).not.toBeNull()

    expect(await undoRestore()).toBe(true)
    expect(await readTables()).toEqual(before)
    expect(await getLocal('memberId')).toBe(meId)
    expect(await getLocal('importHistory')).toEqual({})
    expect(await getSnapshotTime()).toBeNull()
    expect(await undoRestore()).toBe(false)
  })

  it('«хто я» зберігається, якщо такий персонаж є у файлі (власна копія)', async () => {
    const fake = await phoneA()
    const prepared = await prepareExport('0.2.0')
    await saveTransaction(expense({ note: 'після копії' }))
    const check = await checkImport(prepared.text)
    if (!check.ok) throw new Error('expected ok')
    await restoreFromFile(check.file)
    expect(await getLocal('memberId')).toBe(fake.meId)
    expect((await db.transactions.toArray()).some((t) => t.note === 'після копії')).toBe(false)
  })

  it('пошкоджений файл нічого не змінює', async () => {
    await phoneA()
    const before = await readTables()
    const check = await checkImport('{"format":"finance.way1ong.eu","formatVersion":1}')
    expect(check.ok).toBe(false)
    expect(await readTables()).toEqual(before)
  })

  it('вибраний файл читається й перевіряється; тип файлу значення не має', async () => {
    await phoneA()
    const prepared = await prepareExport('0.2.0')
    for (const type of ['application/json', 'text/plain', 'application/octet-stream', '']) {
      const check = await checkImportFile(new Blob([prepared.text], { type }))
      expect(check.ok).toBe(true)
    }
    expect(await checkImportFile(new Blob(['це фото, а не експорт']))).toEqual({ ok: false, reason: 'not-json' })
  })

  it('завеликий файл не читається взагалі', async () => {
    let read = false
    const huge = {
      size: MAX_IMPORT_BYTES + 1,
      text: async () => {
        read = true
        return ''
      },
    } as unknown as Blob
    expect(await checkImportFile(huge)).toEqual({ ok: false, reason: 'not-finance' })
    expect(read).toBe(false)
  })

  it('файл, який телефон не дав прочитати, дає окрему помилку', async () => {
    const broken = { size: 10, text: () => Promise.reject(new Error('gone')) } as unknown as Blob
    expect(await checkImportFile(broken)).toEqual({ ok: false, reason: 'unreadable' })
  })
})
