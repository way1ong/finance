import { describe, expect, it } from 'vitest'
import { balanceOn, unrecorded } from './balance'
import { buildExport, parseExport, serializeExport } from './exchange'
import { generateFakeData } from './fakeData'
import { RHYTHMS } from './model'
import { addMonths, budgetMonthOf } from './month'
import { toBaseAmount } from './rates'
import { reserveFor } from './reserve'
import { totals } from './transactions'

const today = '2026-12-05'
const data = generateFakeData({ today })

describe('генератор вигаданих даних', () => {
  it('той самий seed дає ті самі дані, інший — інші', () => {
    expect(generateFakeData({ today })).toEqual(data)
    const other = generateFakeData({ today, seed: 7 })
    expect(other.tables.transactions.length).toBeGreaterThan(100)
    expect(other.tables.transactions).not.toEqual(data.tables.transactions)
  })

  it('покриває 14 місяців, у кожному є надходження й витрати', () => {
    const rules = data.tables.household[0]!.monthStarts
    const byMonth = new Map<string, typeof data.tables.transactions>()
    for (const t of data.tables.transactions) {
      const month = budgetMonthOf(t.date, rules)
      byMonth.set(month, [...(byMonth.get(month) ?? []), t])
    }
    const expected = Array.from({ length: 14 }, (_, i) => addMonths('2025-11', i))
    expect([...byMonth.keys()].sort()).toEqual(expected)
    for (const [month, list] of byMonth) {
      const sum = totals(list)
      expect(sum.income, month).toBeGreaterThan(0)
      expect(sum.expense, month).toBeGreaterThan(0)
    }
  })

  it('не має записів із майбутнього й до початку обліку', () => {
    const household = data.tables.household[0]!
    for (const t of data.tables.transactions) {
      expect(t.date <= today).toBe(true)
      expect(t.date >= household.openingDate!).toBe(true)
    }
  })

  it('має всі ритми, персонажів усіх видів і записи в іншій валюті', () => {
    const tx = data.tables.transactions
    for (const rhythm of RHYTHMS) expect(tx.some((t) => t.rhythm === rhythm), rhythm).toBe(true)
    expect(new Set(data.tables.members.map((m) => m.kind))).toEqual(new Set(['adult', 'child', 'pet']))
    const pets = data.tables.members.filter((m) => m.kind === 'pet').map((m) => m.id)
    expect(tx.some((t) => t.memberId && pets.includes(t.memberId))).toBe(true)
    expect(tx.some((t) => t.memberId === null)).toBe(true)
    expect(tx.some((t) => t.currency === 'EUR')).toBe(true)
    expect(tx.some((t) => t.currency === 'UAH')).toBe(true)
  })

  it('суми — додатні цілі, базова сума відповідає курсу на дату', () => {
    const { rates, household } = data.tables
    for (const t of data.tables.transactions) {
      expect(Number.isInteger(t.amount) && t.amount > 0, t.id).toBe(true)
      expect(t.baseAmount).toBe(toBaseAmount(t.amount, t.currency, t.date, household[0]!.baseCurrency, rates)!.baseAmount)
    }
  })

  it('посилається лише на наявні типи й персонажів', () => {
    const categoryIds = new Set(data.tables.categories.map((c) => c.id))
    const memberIds = new Set(data.tables.members.map((m) => m.id))
    for (const t of data.tables.transactions) {
      expect(categoryIds.has(t.categoryId), t.categoryId).toBe(true)
      if (t.memberId) expect(memberIds.has(t.memberId)).toBe(true)
      expect(memberIds.has(t.createdBy!)).toBe(true)
    }
    expect(memberIds.has(data.meId)).toBe(true)
  })

  it('проходить перевірку файлу обміну', () => {
    const file = buildExport(data.tables, {
      appVersion: '0.0.0',
      exportedAt: '2026-12-05T12:00:00.000Z',
      deviceId: 'fake-device',
      memberId: data.meId,
    })
    const parsed = parseExport(serializeExport(file))
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.file.tables).toEqual(data.tables)
  })

  it('залишок сходиться з ручним підрахунком: записи плюс незареєстровані', () => {
    const household = data.tables.household[0]!
    const { transactions, balanceChecks } = data.tables
    const sum = totals(transactions)
    const hidden = unrecorded(household, transactions, balanceChecks).reduce((acc, item) => acc + item.delta, 0)
    expect(balanceOn(household, transactions, balanceChecks, today)).toBe(
      household.openingBalance + sum.income - sum.expense + hidden,
    )
    expect(balanceOn(household, transactions, [], today)).toBe(household.openingBalance + sum.income - sum.expense)
  })

  it('має звірки залишку: з нестачею, із зайвим і без різниці, остання — цього місяця', () => {
    const household = data.tables.household[0]!
    const { transactions, balanceChecks } = data.tables
    const memberIds = new Set(data.tables.members.map((m) => m.id))
    for (const check of balanceChecks) {
      expect(check.date <= today && check.date >= household.openingDate!, check.date).toBe(true)
      expect(Number.isInteger(check.amount)).toBe(true)
      expect(memberIds.has(check.createdBy!)).toBe(true)
    }
    const deltas = unrecorded(household, transactions, balanceChecks).map((item) => item.delta)
    expect(deltas).toHaveLength(5)
    expect(deltas.some((delta) => delta < 0)).toBe(true)
    expect(deltas.some((delta) => delta > 0)).toBe(true)
    expect(deltas.some((delta) => delta === 0)).toBe(true)
    // Різниці дрібні проти місячного обігу.
    for (const delta of deltas) expect(Math.abs(delta)).toBeLessThan(20_000)
    expect(balanceChecks[balanceChecks.length - 1]!.date).toBe('2026-12-03')
  })

  it('має резервний фонд, і залишок на сьогодні більший за нього', () => {
    const household = data.tables.household[0]!
    const reserve = reserveFor('2026-12', household.reserveFund)
    expect(reserve).toBe(500_000)
    expect(balanceOn(household, data.tables.transactions, data.tables.balanceChecks, today)).toBeGreaterThan(reserve)
  })

  it('коротка історія теж має звірку', () => {
    const short = generateFakeData({ today, months: 2 })
    expect(short.tables.balanceChecks).toHaveLength(1)
  })

  it('день початку бюджетного місяця можна задати', () => {
    const tenth = generateFakeData({ today, monthStartDay: 10 })
    expect(tenth.tables.household[0]!.monthStarts).toEqual([{ fromMonth: '1970-01', day: 10 }])
  })
})
