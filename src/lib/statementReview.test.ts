import { describe, expect, it } from 'vitest'
import type { Category, Kind, Member } from './model'
import { buildPlanIndex, listOccurrences, type PlanOccurrence } from './plan'
import type { StatementLine } from './statement'
import {
  NO_CHOICES,
  chooseCategory,
  fallbackCategory,
  flipStatement,
  includeAll,
  learnKey,
  matchStatementPlan,
  resolveStatement,
  reviewStatement,
  skippedByReason,
  statementDrafts,
  statementImpact,
  statementRange,
  statementTotals,
  type ReviewInput,
  type StatementChoices,
} from './statementReview'
import { check, exception, household, payment, plainContext, planItem, rate, tx, type PlanItemOver } from './testkit'

/* Усі рядки виписок тут вигадані. */

const TODAY = '2026-12-06'

let lineNo = 1
const line = (date: string, amount: number, description = '', over: Partial<StatementLine> = {}): StatementLine => ({
  line: ++lineNo,
  date,
  kind: amount < 0 ? 'expense' : 'income',
  amount: Math.abs(amount),
  currency: null,
  description,
  ...over,
})

const stamp = { rev: 'r', baseRev: null, createdAt: '2026-01-01T08:00:00.000Z', updatedAt: '2026-01-01T08:00:00.000Z', createdBy: null, updatedBy: null }

const category = (id: string, kind: Kind, over: Partial<Category> = {}): Category => ({
  ...stamp,
  id,
  deleted: false,
  name: id,
  presetKey: null,
  emoji: '',
  parentId: null,
  kind,
  defaultRhythm: 'variable',
  defaultMemberId: null,
  order: 10,
  archived: false,
  ...over,
})

const member = (id: string, over: Partial<Member> = {}): Member => ({
  ...stamp,
  id,
  deleted: false,
  name: id,
  kind: 'adult',
  emoji: '',
  color: '#000000',
  archived: false,
  ...over,
})

const CATEGORIES = [
  category('food', 'expense', { order: 10 }),
  category('groceries', 'expense', { parentId: 'food', order: 10 }),
  category('pets', 'expense', { order: 20, defaultMemberId: 'dog' }),
  category('petfood', 'expense', { parentId: 'pets', order: 10 }),
  category('rent', 'expense', { order: 30, defaultRhythm: 'fixed' }),
  category('old', 'expense', { order: 40, archived: true }),
  category('other', 'expense', { order: 90, presetKey: 'expense.other' }),
  category('salary', 'income', { order: 10, defaultRhythm: 'fixed' }),
  category('income-other', 'income', { order: 90, presetKey: 'income.other' }),
]
const categories = new Map(CATEGORIES.map((c) => [c.id, c]))
const FALLBACK = { expense: 'other', income: 'income-other' } as const
const members = new Map([member('adam'), member('eva'), member('dog', { kind: 'pet' }), member('gone', { archived: true })].map((m) => [m.id, m]))

/** Рази планових платежів листопада й грудня 2026. */
function occurrencesOf(items: PlanItemOver[], extra: Parameters<typeof buildPlanIndex>[1] = [], paid: Parameters<typeof buildPlanIndex>[2] = []) {
  const built = items.map((over, i) => planItem(over.id ?? `item${i}`, over))
  const index = buildPlanIndex(built, extra, paid)
  return { items: built, list: listOccurrences(index, plainContext, '2026-10-20', '2026-12-31', TODAY) }
}

const input = (lines: StatementLine[], over: Partial<ReviewInput> = {}): ReviewInput => ({
  lines,
  currency: 'HUF',
  baseCurrency: 'HUF',
  currencies: ['HUF'],
  rates: [],
  transactions: [],
  occurrences: [],
  categories,
  ...over,
})

describe('вид і проміжок виписки', () => {
  it('кредитна картка: витрати й надходження міняються місцями', () => {
    const lines = [line('2026-11-03', 4590, 'BOLT'), line('2026-11-10', -100000, 'TORLESZTES')]
    expect(flipStatement(lines).map((l) => [l.kind, l.amount])).toEqual([
      ['expense', 4590],
      ['income', 100000],
    ])
    expect(lines[0]!.kind).toBe('income')
  })

  it('перша й остання дата, хоч би в якому порядку йшли рядки', () => {
    expect(statementRange([line('2026-11-12', -1), line('2026-11-03', -1), line('2026-11-28', -1)])).toEqual({ from: '2026-11-03', to: '2026-11-28' })
    expect(statementRange([line('2026-11-12', -1)])).toEqual({ from: '2026-11-12', to: '2026-11-12' })
    expect(statementRange([])).toBeNull()
  })
})

describe('пропущені рядки', () => {
  it('рахуються за причинами', () => {
    expect(
      skippedByReason([
        { line: 1, reason: 'date' },
        { line: 9, reason: 'date' },
        { line: 4, reason: 'zero' },
        { line: 5, reason: 'short' },
      ]),
    ).toEqual({ date: 2, amount: 0, zero: 1, short: 1 })
    expect(skippedByReason([])).toEqual({ date: 0, amount: 0, zero: 0, short: 0 })
  })
})

describe('збіг із плановими платежами', () => {
  const rent = { id: 'rent', amount: 185000 }
  const keys = (matched: Map<number, PlanOccurrence>) => [...matched].map(([n, o]) => [n, o.key])

  it('той самий вид, валюта й сума, а дата — не далі ніж за сім днів', () => {
    const { list } = occurrencesOf([rent])
    const at = (date: string) => keys(matchStatementPlan([line(date, -185000, 'LAKBER', { line: 5 })], list, 'HUF'))
    expect(at('2026-11-10')).toEqual([[5, 'rent|2026-11-10']])
    expect(at('2026-11-03')).toEqual([[5, 'rent|2026-11-10']])
    expect(at('2026-11-17')).toEqual([[5, 'rent|2026-11-10']])
    expect(at('2026-11-18')).toEqual([])
    expect(at('2026-11-02')).toEqual([])
    // Межу можна задати.
    expect(keys(matchStatementPlan([line('2026-11-18', -185000, '', { line: 5 })], list, 'HUF', 8))).toEqual([[5, 'rent|2026-11-10']])
  })

  it('інша сума, вид чи валюта — не збіг', () => {
    const { list } = occurrencesOf([rent])
    const none = (l: StatementLine, base = 'HUF') => expect(matchStatementPlan([l], list, base).size).toBe(0)
    none(line('2026-11-10', -185001))
    none(line('2026-11-10', 185000))
    none(line('2026-11-10', -185000, '', { currency: 'EUR' }))
    // Рядок без валюти порівнюється у валюті виписки.
    none(line('2026-11-10', -185000), 'EUR')
  })

  it('сплачений і пропущений раз більше нічого не чекають', () => {
    const item = planItem('rent', rent)
    const index = buildPlanIndex([item], [exception('rent', '2026-12-10', { skipped: true })], [payment(item, '2026-11-10')])
    const list = listOccurrences(index, plainContext, '2026-10-20', '2026-12-31', TODAY)
    const lines = [line('2026-11-10', -185000), line('2026-12-10', -185000)]
    expect(matchStatementPlan(lines, list, 'HUF').size).toBe(0)
  })

  it('кожен раз дістається одному рядку — найближчому за датою', () => {
    const { list } = occurrencesOf([rent])
    const lines = [line('2026-11-05', -185000, '', { line: 2 }), line('2026-11-11', -185000, '', { line: 3 }), line('2026-12-09', -185000, '', { line: 4 })]
    expect(keys(matchStatementPlan(lines, list, 'HUF')).sort()).toEqual([
      [3, 'rent|2026-11-10'],
      [4, 'rent|2026-12-10'],
    ])
  })

  it('два платежі з однаковою сумою розходяться по найближчих рядках', () => {
    const { list } = occurrencesOf([
      { id: 'music', amount: 2990, schedule: { unit: 'month', every: 1, anchorDate: '2026-01-05', weekendShift: 'none' } },
      { id: 'films', amount: 2990, schedule: { unit: 'month', every: 1, anchorDate: '2026-01-08', weekendShift: 'none' } },
    ])
    const lines = [line('2026-11-08', -2990, 'FILMS', { line: 2 }), line('2026-11-06', -2990, 'MUSIC', { line: 3 })]
    expect(keys(matchStatementPlan(lines, list, 'HUF')).sort()).toEqual([
      [2, 'films|2026-11-08'],
      [3, 'music|2026-11-05'],
    ])
  })

  it('раз з іншою сумою чи перенесеною датою порівнюється вже з ними', () => {
    const item = planItem('rent', rent)
    const index = buildPlanIndex(
      [item],
      [exception('rent', '2026-11-10', { amount: 190000 }), exception('rent', '2026-12-10', { date: '2026-12-22' })],
      [],
    )
    const list = listOccurrences(index, plainContext, '2026-10-20', '2026-12-31', TODAY)
    expect(keys(matchStatementPlan([line('2026-11-10', -185000, '', { line: 2 })], list, 'HUF'))).toEqual([])
    expect(keys(matchStatementPlan([line('2026-11-10', -190000, '', { line: 2 })], list, 'HUF'))).toEqual([[2, 'rent|2026-11-10']])
    expect(keys(matchStatementPlan([line('2026-12-10', -185000, '', { line: 3 })], list, 'HUF'))).toEqual([])
    expect(keys(matchStatementPlan([line('2026-12-20', -185000, '', { line: 3 })], list, 'HUF'))).toEqual([[3, 'rent|2026-12-10']])
  })
})

describe('стан рядків', () => {
  it('новий рядок, можливий дубль, валюта без обліку й валюта без курсу', () => {
    const lines = [
      line('2026-11-03', -4590, 'MINTA BOLT', { line: 2 }),
      line('2026-11-05', -12990, 'PELDA BENZINKUT', { line: 3 }),
      line('2026-11-06', -1250, 'Sample Coffee', { line: 4, currency: 'EUR' }),
      line('2026-11-07', -900, 'Invented Shop', { line: 5, currency: 'USD' }),
      line('2026-11-08', -700, 'Kitalalt Sklep', { line: 6, currency: 'PLN' }),
    ]
    const review = reviewStatement(
      input(lines, {
        currencies: ['HUF', 'EUR', 'PLN'],
        rates: [rate('EUR', '2026-01-01', '400')],
        transactions: [tx({ date: '2026-11-04', amount: 12990 })],
      }),
    )
    expect(review.map((r) => [r.line.line, r.state, r.currency, r.baseAmount, r.duplicateOf])).toEqual([
      [2, 'new', 'HUF', 4590, null],
      [3, 'duplicate', 'HUF', 12990, '2026-11-04'],
      [4, 'new', 'EUR', 5000, null],
      [5, 'currency', 'USD', null, null],
      [6, 'rate', 'PLN', null, null],
    ])
    // Рядок лишається таким, як у виписці: валюта всієї виписки стоїть окремо.
    expect(review[0]!.line).toBe(lines[0])
  })

  it('рядки без валюти беруть валюту всієї виписки', () => {
    const lines = [line('2026-11-06', -1250, 'Sample Coffee', { line: 2 })]
    const euro = { currency: 'EUR', currencies: ['HUF', 'EUR'], rates: [rate('EUR', '2026-01-01', '400')] }
    expect(reviewStatement(input(lines, euro))[0]).toMatchObject({ currency: 'EUR', state: 'new', baseAmount: 5000 })
    // Дубль шукається теж у цій валюті.
    const same = reviewStatement(input(lines, { ...euro, transactions: [tx({ date: '2026-11-06', amount: 1250, currency: 'EUR', baseAmount: 5000 })] }))
    expect(same[0]).toMatchObject({ state: 'duplicate', duplicateOf: '2026-11-06' })
    const forints = reviewStatement(input(lines, { ...euro, transactions: [tx({ date: '2026-11-06', amount: 1250 })] }))
    expect(forints[0]!.state).toBe('new')
  })

  it('новий рядок шукає собі плановий платіж, а можливий дубль — ні', () => {
    const { list } = occurrencesOf([{ id: 'rent', amount: 185000 }])
    const lines = [line('2026-11-12', -185000, 'LAKBER', { line: 2 }), line('2026-12-11', -185000, 'LAKBER', { line: 3 })]
    const fresh = reviewStatement(input(lines, { occurrences: list }))
    expect(fresh.map((r) => r.occurrence?.key ?? null)).toEqual(['rent|2026-11-10', 'rent|2026-12-10'])
    // Оплату за листопад уже внесено звичайним записом: рядок — дубль, і раз за листопад лишається за ним.
    const known = reviewStatement(input(lines, { occurrences: list, transactions: [tx({ date: '2026-11-12', amount: 185000 })] }))
    expect(known.map((r) => [r.state, r.occurrence?.key ?? null])).toEqual([
      ['duplicate', null],
      ['new', 'rent|2026-12-10'],
    ])
  })

  it('тип підказують попередні записи, але не архівний і не чужого виду', () => {
    const lines = [line('2026-11-03', -4590, 'MINTA MARKET BUDAPEST', { line: 2 }), line('2026-11-05', -990, 'REGI HELY', { line: 3 })]
    const history = [
      tx({ date: '2026-10-03', note: 'Minta market', categoryId: 'groceries' }),
      tx({ date: '2026-10-05', note: 'Regi hely', categoryId: 'old' }),
    ]
    expect(reviewStatement(input(lines, { transactions: history })).map((r) => r.suggested)).toEqual(['groceries', null])
    const wrongKind = [tx({ date: '2026-10-03', note: 'Minta market', categoryId: 'salary' })]
    expect(reviewStatement(input(lines, { transactions: wrongKind })).map((r) => r.suggested)).toEqual([null, null])
  })
})

describe('вибір користувача', () => {
  const lines = [
    line('2026-11-03', -4590, 'MINTA MARKET 0123 · Kártyás vásárlás 2026.11.02', { line: 2 }),
    line('2026-11-09', -7120, 'MINTA MARKET 0456 · Kártyás vásárlás 2026.11.08', { line: 3 }),
    line('2026-11-10', 450000, 'MUNKABER', { line: 4 }),
    line('2026-11-12', -185000, 'LAKBER', { line: 5 }),
    line('2026-11-14', -990, 'UJ HELY', { line: 6 }),
    line('2026-11-15', -500, '', { line: 7, currency: 'USD' }),
  ]
  const { list } = occurrencesOf([{ id: 'rent', amount: 185000, categoryId: 'rent' }])
  const history = [tx({ date: '2026-10-10', kind: 'income', amount: 450000, note: 'Munkaber', categoryId: 'salary' }), tx({ date: '2026-11-13', amount: 990 })]
  const review = reviewStatement(input(lines, { occurrences: list, transactions: history }))
  const resolve = (choices: StatementChoices = NO_CHOICES) => resolveStatement(review, choices, categories, FALLBACK)
  const table = (choices?: StatementChoices) => resolve(choices).map((r) => [r.line.line, r.included, r.categoryId, r.categoryFrom])

  it('без вибору: нові рядки додаються, дублі — ні; тип — із плану, з попередніх записів або запасний', () => {
    expect(table()).toEqual([
      [2, true, 'other', 'fallback'],
      [3, true, 'other', 'fallback'],
      [4, true, 'salary', 'history'],
      [5, true, 'rent', 'plan'],
      [6, false, 'other', 'fallback'],
      [7, false, 'other', 'fallback'],
    ])
    expect(resolve().map((r) => r.addable)).toEqual([true, true, true, true, true, false])
    expect(resolve()[3]!.linked?.key).toBe('rent|2026-11-10')
  })

  it('тип, вибраний для рядка, переходить на рядки з таким самим описом', () => {
    const chosen = chooseCategory(NO_CHOICES, lines[0]!, 'groceries')
    expect(table(chosen).slice(0, 3)).toEqual([
      [2, true, 'groceries', 'chosen'],
      [3, true, 'groceries', 'learned'],
      [4, true, 'salary', 'history'],
    ])
    // Власний вибір рядка сильніший за перенесений, а пізніший вибір для опису заступає раніший.
    const both = chooseCategory(chosen, lines[1]!, 'food')
    expect(table(both).slice(0, 2)).toEqual([
      [2, true, 'groceries', 'chosen'],
      [3, true, 'food', 'chosen'],
    ])
    expect(both.learned).toEqual({ 'expense|market minta': 'food' })
  })

  it('вибір сильніший за підказку з попередніх записів', () => {
    expect(table(chooseCategory(NO_CHOICES, lines[2]!, 'income-other'))[2]).toEqual([4, true, 'income-other', 'chosen'])
  })

  it('«Інше» з попередніх записів — це досі «тип не впізнано», а вибране самим користувачем — ні', () => {
    const lazy = [tx({ date: '2026-10-01', amount: 100, note: 'Uj hely', categoryId: 'other' })]
    const again = reviewStatement(input([line('2026-11-14', -990, 'UJ HELY', { line: 2 })], { transactions: lazy }))
    expect(again[0]!.suggested).toBe('other')
    const [guessed] = resolveStatement(again, NO_CHOICES, categories, FALLBACK)
    expect([guessed!.categoryId, guessed!.categoryFrom]).toEqual(['other', 'fallback'])
    const [picked] = resolveStatement(again, chooseCategory(NO_CHOICES, again[0]!.line, 'other'), categories, FALLBACK)
    expect([picked!.categoryId, picked!.categoryFrom]).toEqual(['other', 'chosen'])
  })

  it('тип, якого вже не вибрати, пропускається', () => {
    const stale: StatementChoices = { ...NO_CHOICES, category: { 2: 'old', 3: 'salary', 6: 'nope' } }
    expect(table(stale).map((row) => row[3])).toEqual(['fallback', 'fallback', 'history', 'plan', 'fallback', 'fallback'])
  })

  it('без опису типу немає з чого переносити', () => {
    expect(learnKey(lines[5]!)).toBeNull()
    expect(learnKey({ kind: 'expense', description: 'Kártyás vásárlás 2026.11.02 **** 0000' })).toBeNull()
    expect(learnKey(lines[0]!)).toBe('expense|market minta')
    expect(learnKey({ kind: 'income', description: 'Minta Market' })).toBe('income|market minta')
    const blank = chooseCategory(NO_CHOICES, lines[5]!, 'food')
    expect(blank.learned).toEqual({})
    expect(blank.category).toEqual({ 7: 'food' })
  })

  it('рядок, відв\'язаний від плану, стає звичайним записом зі своїм типом', () => {
    const free = resolve({ ...NO_CHOICES, unlinked: { 5: true } })[3]!
    expect([free.linked, free.categoryId, free.categoryFrom, free.included]).toEqual([null, 'other', 'fallback', true])
    // Зв'язок можна повернути.
    expect(resolve({ ...NO_CHOICES, unlinked: { 5: false } })[3]!.linked?.key).toBe('rent|2026-11-10')
  })

  it('дубль можна додати, новий рядок — зняти, а рядок у чужій валюті не додається ніяк', () => {
    const picked = resolve({ ...NO_CHOICES, include: { 2: false, 6: true, 7: true } })
    expect(picked.map((r) => r.included)).toEqual([false, true, true, true, true, false])
  })

  it('без жодного типу цього виду рядок не додається', () => {
    const onlyIncome = new Map([...categories].filter(([, c]) => c.kind === 'income'))
    const bare = resolveStatement(review, NO_CHOICES, onlyIncome, { expense: null, income: 'income-other' })
    expect(bare.map((r) => [r.included, r.categoryId])).toEqual([
      [false, null],
      [false, null],
      [true, 'salary'],
      [false, null],
      [false, null],
      [false, null],
    ])
  })

  it('записи: оплата за планом бере тип, ритм і персонажа з платежу', () => {
    const planned = occurrencesOf([{ id: 'rent', amount: 185000, categoryId: 'rent', memberId: 'eva', name: 'Оренда' }]).list
    const withPlan = reviewStatement(input([lines[3]!, line('2026-12-10', -185000, '', { line: 9 })], { occurrences: planned }))
    const drafts = statementDrafts(resolveStatement(withPlan, NO_CHOICES, categories, FALLBACK), categories, members, 'adam')
    expect(drafts).toEqual([
      {
        line: 5,
        date: '2026-11-12',
        kind: 'expense',
        amount: 185000,
        currency: 'HUF',
        categoryId: 'rent',
        rhythm: 'fixed',
        memberId: 'eva',
        note: 'LAKBER',
        planItemId: 'rent',
        dueDate: '2026-11-10',
      },
      // Без опису приміткою стає назва платежу.
      expect.objectContaining({ line: 9, note: 'Оренда', planItemId: 'rent', dueDate: '2026-12-10' }),
    ])
  })

  it('записи: ритм — із типу, персонаж — із типу або вибраний для всієї виписки', () => {
    const pets = [
      line('2026-11-03', -8900, 'ALLATORVOS', { line: 2 }),
      line('2026-11-04', -4500, 'KUTYATAP', { line: 3 }),
      line('2026-11-05', -185000, 'LAKBER', { line: 4 }),
      line('2026-11-06', -1250, 'Sample Coffee', { line: 5, currency: 'EUR' }),
      line('2026-11-07', -990, 'KIHAGYOTT', { line: 6 }),
    ]
    const choices: StatementChoices = { ...NO_CHOICES, category: { 2: 'pets', 3: 'petfood', 4: 'rent' }, include: { 6: false } }
    const review2 = reviewStatement(input(pets, { currencies: ['HUF', 'EUR'], rates: [rate('EUR', '2026-01-01', '400')] }))
    const resolved = resolveStatement(review2, choices, categories, FALLBACK)
    const drafts = statementDrafts(resolved, categories, members, 'eva')
    expect(drafts.map((d) => [d.line, d.categoryId, d.rhythm, d.memberId, d.currency, d.note, d.planItemId])).toEqual([
      [2, 'pets', 'variable', 'dog', 'HUF', 'ALLATORVOS', null],
      // Підтип без свого персонажа бере батьківського.
      [3, 'petfood', 'variable', 'dog', 'HUF', 'KUTYATAP', null],
      [4, 'rent', 'fixed', 'eva', 'HUF', 'LAKBER', null],
      [5, 'other', 'variable', 'eva', 'EUR', 'Sample Coffee', null],
    ])
    // Архівного чи невідомого персонажа записи не отримують.
    expect(statementDrafts(resolved, categories, members, 'gone').map((d) => d.memberId)).toEqual(['dog', 'dog', null, null])
    expect(statementDrafts(resolved, categories, members, null).map((d) => d.memberId)).toEqual(['dog', 'dog', null, null])
    const noDog = new Map([...members].filter(([id]) => id !== 'dog'))
    expect(statementDrafts(resolved, categories, noDog, 'adam').map((d) => d.memberId)).toEqual(['adam', 'adam', 'adam', 'adam'])
  })

  it('підсумок: скільки буде додано й на які суми в базовій валюті', () => {
    expect(statementTotals(resolve())).toEqual({
      count: 4,
      expense: 4590 + 7120 + 185000,
      income: 450000,
      planned: 1,
      untyped: 2,
      fresh: 4,
      duplicates: 1,
      blocked: 1,
    })
    expect(statementTotals(resolve({ ...NO_CHOICES, include: { 2: false, 6: true }, unlinked: { 5: true } }))).toEqual({
      count: 4,
      expense: 7120 + 185000 + 990,
      income: 450000,
      planned: 0,
      untyped: 3,
      fresh: 4,
      duplicates: 1,
      blocked: 1,
    })
    expect(statementTotals([])).toEqual({ count: 0, expense: 0, income: 0, planned: 0, untyped: 0, fresh: 0, duplicates: 0, blocked: 0 })
  })

  it('тип, вибраний для опису, знімає «тип не впізнано» з усіх таких рядків', () => {
    const chosen = chooseCategory(NO_CHOICES, lines[0]!, 'groceries')
    expect(statementTotals(resolve(chosen)).untyped).toBe(0)
  })

  it('усю групу можна зняти й позначити одним рухом', () => {
    const fresh = review.filter((entry) => entry.state === 'new').map((entry) => entry.line)
    const none = includeAll(NO_CHOICES, fresh, false)
    expect(resolve(none).map((r) => r.included)).toEqual([false, false, false, false, false, false])
    // Попередній вибір по інших рядках лишається.
    const again = includeAll({ ...none, include: { ...none.include, 6: true } }, fresh, true)
    expect(resolve(again).map((r) => r.included)).toEqual([true, true, true, true, true, false])
    expect(NO_CHOICES.include).toEqual({})
  })
})

describe('залишок після додавання', () => {
  // Рядки приходять у записи «зараз»: пізніше за будь-яку вже зроблену звірку.
  const NOW = '2026-12-06T09:00:00.000Z'
  const lines = [
    line('2026-11-09', 450000, 'MUNKABER', { line: 2 }),
    line('2026-11-28', -7120, 'MINTA MARKET', { line: 3 }),
    line('2026-12-01', -4590, 'MINTA MARKET', { line: 4 }),
    line('2026-12-03', -185000, 'LAKBER', { line: 5 }),
    line('2026-12-05', -2100, 'MINTA KAVEZO', { line: 6 }),
    line('2026-12-05', -500, 'Sample', { line: 7, currency: 'USD' }),
  ]
  const resolvedWith = (choices: StatementChoices = NO_CHOICES) => resolveStatement(reviewStatement(input(lines)), choices, categories, FALLBACK)
  const impact = (home: Parameters<typeof statementImpact>[1], checks: Parameters<typeof statementImpact>[2] = [], choices?: StatementChoices) =>
    statementImpact(resolvedWith(choices), home, checks, TODAY, NOW)

  it('без дати початку й без звірок рахується кожен доданий рядок', () => {
    expect(impact(household())).toEqual({ change: 450000 - 7120 - 4590 - 185000 - 2100, beforeOpening: 0, beforeCheck: 0, checkDate: null })
  })

  it('рядки до початку обліку залишку не змінюють; день початку вже рахується', () => {
    expect(impact(household({ openingBalance: 1000000, openingDate: '2026-12-01' }))).toEqual({
      change: -4590 - 185000 - 2100,
      beforeOpening: 2,
      beforeCheck: 0,
      checkDate: null,
    })
    expect(impact(household({ openingDate: TODAY }))).toEqual({ change: 0, beforeOpening: 5, beforeCheck: 0, checkDate: null })
  })

  it('рядки, вже враховані в останній звірці, теж; рядок із днем звірки, доданий після неї, рахується', () => {
    expect(impact(household(), [check('2026-11-20', 900000), check('2026-12-03', 700000)])).toEqual({
      change: -185000 - 2100,
      beforeOpening: 0,
      beforeCheck: 3,
      checkDate: '2026-12-03',
    })
    // Звірка, зроблена пізніше за додавання в той самий день, такий рядок уже бачила б.
    expect(impact(household(), [check('2026-12-03', 700000, { createdAt: '2026-12-06T10:00:00.000Z' })]).change).toBe(-2100)
  })

  it('початок обліку й звірка разом: кожен рядок потрапляє лише в одну з причин', () => {
    expect(impact(household({ openingDate: '2026-11-20' }), [check('2026-11-10', 5), check('2026-12-02', 700000)])).toEqual({
      change: -185000 - 2100,
      beforeOpening: 1,
      beforeCheck: 2,
      checkDate: '2026-12-02',
    })
  })

  it('видалена звірка і звірка до початку обліку не рахуються', () => {
    expect(impact(household(), [check('2026-12-03', 700000, { deleted: true })]).beforeCheck).toBe(0)
    expect(impact(household({ openingDate: '2026-12-04' }), [check('2026-12-03', 700000)])).toEqual({
      change: -2100,
      beforeOpening: 4,
      beforeCheck: 0,
      checkDate: null,
    })
  })

  it('рахуються лише рядки, які стануть записами', () => {
    const some = { ...NO_CHOICES, include: { 2: false, 5: false } }
    expect(impact(household({ openingDate: '2026-12-01' }), [], some)).toEqual({ change: -4590 - 2100, beforeOpening: 1, beforeCheck: 0, checkDate: null })
    expect(statementImpact([], household(), [], TODAY, NOW)).toEqual({ change: 0, beforeOpening: 0, beforeCheck: 0, checkDate: null })
  })

  it('рядок із датою після сьогодні залишку ще не змінює', () => {
    const later = resolveStatement(reviewStatement(input([line('2026-12-09', -3000, 'Later', { line: 2 })])), NO_CHOICES, categories, FALLBACK)
    expect(statementImpact(later, household(), [check('2026-12-03', 1)], TODAY, NOW)).toEqual({ change: 0, beforeOpening: 0, beforeCheck: 0, checkDate: '2026-12-03' })
  })
})

describe('запасний тип', () => {
  it('«Інше» цього виду, а без нього — перший тип верхнього рівня', () => {
    expect(fallbackCategory(CATEGORIES, 'expense')).toBe('other')
    expect(fallbackCategory(CATEGORIES, 'income')).toBe('income-other')
    const withoutOther = CATEGORIES.filter((c) => c.id !== 'other')
    expect(fallbackCategory(withoutOther, 'expense')).toBe('food')
    const archived = CATEGORIES.map((c) => (c.id === 'other' ? { ...c, archived: true } : c))
    expect(fallbackCategory(archived, 'expense')).toBe('food')
    expect(fallbackCategory([], 'expense')).toBeNull()
  })
})
