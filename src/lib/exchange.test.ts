import { describe, expect, it } from 'vitest'
import {
  EXPORT_FORMAT,
  FORMAT_VERSION,
  buildExport,
  buildLegacyExport,
  countRecords,
  exportFileName,
  isStale,
  parseExport,
  prepareRestore,
  rememberImport,
  serializeExport,
  upgradeTablesToV2,
  upgradeTablesToV3,
  upgradeTablesToV4,
  upgradeTablesToV5,
  upgradeTablesToV6,
  type ExportFile,
} from './exchange'
import { generateFakeData } from './fakeData'
import { TABLE_NAMES, emptyTables, type Tables } from './model'

const data = generateFakeData({ today: '2026-12-05', months: 3 })
const meta = {
  appVersion: '0.2.0',
  exportedAt: '2026-12-05T14:42:00.000Z',
  deviceId: 'device-a',
  memberId: data.meId,
}
const file = buildExport(data.tables, meta)
const clone = (): ExportFile => JSON.parse(serializeExport(file)) as ExportFile
const parse = (value: unknown) => parseExport(typeof value === 'string' ? value : JSON.stringify(value))

type TablesV5 = Omit<Tables, 'planItems'> & { planItems: Omit<Tables['planItems'][number], 'loan'>[] }

/** Таблиці такими, якими вони були у форматі 5: планові платежі ще не мають поля кредиту. */
function toV5(tables: Tables): TablesV5 {
  return { ...tables, planItems: tables.planItems.map(({ loan: _loan, ...item }) => item) }
}

/** Планові платежі старого файлу такими, якими їх бачить ця версія: жоден не є кредитом із графіком. */
const withoutLoan = (rows: Tables['planItems']) => rows.map((item) => ({ ...item, loan: null }))

/** Таблиці такими, якими вони були у форматі 4: ще й без сценаріїв «Що якби». */
function toV4(tables: Tables): Omit<TablesV5, 'scenarios'> {
  const { scenarios: _scenarios, ...rest } = toV5(tables)
  return rest
}

/** Таблиці такими, якими вони були у форматі 3: ще й без зборів, записи ще не знають про збір. */
function toV3(tables: Tables): Record<string, unknown[]> {
  const { goals: _goals, goalEntries: _entries, transactions, ...rest } = toV4(tables)
  return { ...rest, transactions: transactions.map(({ goalId: _goal, ...t }) => t) }
}

/** Таблиці такими, якими вони були у форматі 2: ще й без плану й лімітів, записи не позначені платежами. */
function toV2(tables: Tables): Record<string, unknown[]> {
  const { planItems: _items, occurrences: _occurrences, budgets: _budgets, transactions, ...rest } = toV3(tables)
  return { ...rest, transactions: transactions!.map((t) => ({ ...(t as object), planItemId: null, dueDate: null })) }
}

/** Записи старого файлу такими, якими їх бачить ця версія: жоден не є витратою зі збору. */
const withoutGoal = (rows: unknown[] | undefined) => (rows ?? []).map((t) => ({ ...(t as object), goalId: null }))

/** Таблиці такими, якими вони були у форматі 1: ще й без звірок і без резервного фонду. */
function toV1(tables: Tables): Record<string, unknown[]> {
  const { balanceChecks: _checks, household, ...rest } = toV2(tables)
  return { ...rest, household: (household as Tables['household']).map(({ reserveFund: _fund, ...row }) => row) }
}

describe('buildExport', () => {
  it('має заголовок і всі таблиці', () => {
    expect(file.format).toBe(EXPORT_FORMAT)
    expect(file.formatVersion).toBe(FORMAT_VERSION)
    expect(file.appVersion).toBe('0.2.0')
    expect(file.deviceId).toBe('device-a')
    expect(file.memberId).toBe(data.meId)
    expect(Object.keys(file.tables).sort()).toEqual([...TABLE_NAMES].sort())
  })

  it('містить і видалені записи', () => {
    const tables = { ...data.tables, transactions: data.tables.transactions.map((t, i) => ({ ...t, deleted: i === 0 })) }
    const built = buildExport(tables, meta)
    expect(built.tables.transactions.filter((t) => t.deleted)).toHaveLength(1)
    expect(built.tables.transactions).toHaveLength(data.tables.transactions.length)
  })

  it('не ділить масиви з базою', () => {
    expect(file.tables.transactions).not.toBe(data.tables.transactions)
  })
})

describe('parseExport', () => {
  it('приймає власний файл без втрат', () => {
    const result = parse(serializeExport(file))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.file).toEqual(file)
  })

  it('порожня база — теж правильний файл', () => {
    expect(parse(buildExport(emptyTables(), meta)).ok).toBe(true)
  })

  it('не JSON', () => {
    expect(parse('привіт')).toEqual({ ok: false, reason: 'not-json' })
    expect(parse('')).toEqual({ ok: false, reason: 'not-json' })
  })

  it('чужий JSON', () => {
    expect(parse({ hello: 'world' })).toEqual({ ok: false, reason: 'not-finance' })
    expect(parse([1, 2, 3])).toEqual({ ok: false, reason: 'not-finance' })
    expect(parse('null')).toEqual({ ok: false, reason: 'not-finance' })
    expect(parse({ ...clone(), format: 'other-app' })).toEqual({ ok: false, reason: 'not-finance' })
  })

  it('новіший формат відхиляється з проханням оновити застосунок', () => {
    expect(parse({ ...clone(), formatVersion: FORMAT_VERSION + 1, future: true })).toEqual({
      ok: false,
      reason: 'newer',
      formatVersion: FORMAT_VERSION + 1,
    })
  })

  const broken: [string, (f: ExportFile) => void, RegExp][] = [
    ['дробова сума', (f) => (f.tables.transactions[0]!.amount = 10.5), /tables\.transactions\.0\.amount/],
    ['від\'ємна сума', (f) => (f.tables.transactions[0]!.amount = -5), /tables\.transactions\.0\.amount/],
    ['неіснуюча дата', (f) => (f.tables.transactions[0]!.date = '2026-02-30'), /tables\.transactions\.0\.date/],
    ['невідомий ритм', (f) => ((f.tables.transactions[0] as { rhythm: string }).rhythm = 'daily'), /rhythm/],
    ['курс із комою', (f) => (f.tables.rates[0]!.rate = '385,5'), /tables\.rates\.0\.rate/],
    ['нульовий курс', (f) => (f.tables.rates[0]!.rate = '0'), /tables\.rates\.0\.rate/],
    ['запис без версії', (f) => delete (f.tables.members[0] as { rev?: string }).rev, /tables\.members\.0\.rev/],
    ['колір не кольором', (f) => (f.tables.members[0]!.color = 'red'), /tables\.members\.0\.color/],
    ['день початку місяця 31', (f) => (f.tables.household[0]!.monthStarts[0]!.day = 31), /monthStarts\.0\.day/],
    ['від\'ємний резервний фонд', (f) => (f.tables.household[0]!.reserveFund[0]!.amount = -1), /reserveFund\.0\.amount/],
    ['резервний фонд без місяця', (f) => (f.tables.household[0]!.reserveFund[0]!.fromMonth = '2026-13'), /reserveFund\.0\.fromMonth/],
    ['налаштування без резервного фонду', (f) => delete (f.tables.household[0] as { reserveFund?: unknown }).reserveFund, /reserveFund/],
    ['дробова сума звірки', (f) => (f.tables.balanceChecks[0]!.amount = 0.5), /tables\.balanceChecks\.0\.amount/],
    ['звірка з неіснуючою датою', (f) => (f.tables.balanceChecks[0]!.date = '2026-11-31'), /tables\.balanceChecks\.0\.date/],
    ['таблиці звірок немає', (f) => delete (f.tables as { balanceChecks?: unknown }).balanceChecks, /tables\.balanceChecks/],
    ['два записи налаштувань', (f) => f.tables.household.push(f.tables.household[0]!), /tables\.household/],
    ['таблиці немає', (f) => delete (f.tables as { rates?: unknown }).rates, /tables\.rates/],
    ['таблиці плану немає', (f) => delete (f.tables as { planItems?: unknown }).planItems, /tables\.planItems/],
    ['плановий платіж без суми', (f) => (f.tables.planItems[0]!.amounts = []), /tables\.planItems\.0\.amounts/],
    ['від\'ємна сума платежу', (f) => (f.tables.planItems[0]!.amounts[0]!.amount = -1), /planItems\.0\.amounts\.0\.amount/],
    ['розклад із нульовим кроком', (f) => (f.tables.planItems[0]!.schedule.every = 0), /planItems\.0\.schedule\.every/],
    [
      'розклад із невідомою одиницею',
      (f) => ((f.tables.planItems[0]!.schedule as { unit: string }).unit = 'day'),
      /planItems\.0\.schedule\.unit/,
    ],
    ['розклад із неіснуючою датою', (f) => (f.tables.planItems[0]!.schedule.anchorDate = '2026-02-30'), /schedule\.anchorDate/],
    ['нагадування за рік', (f) => (f.tables.planItems[0]!.remindDays = 365), /planItems\.0\.remindDays/],
    ['виняток із чужим id', (f) => (f.tables.occurrences[0]!.id = 'occ:other:2026-12-15'), /tables\.occurrences\.0/],
    ['виняток з іншою датою, ніж у id', (f) => (f.tables.occurrences[0]!.dueDate = '2026-01-01'), /tables\.occurrences\.0/],
    ['дробова сума винятку', (f) => (f.tables.occurrences[0]!.amount = 0.5), /tables\.occurrences\.0\.amount/],
    ['ліміт із чужим id', (f) => (f.tables.budgets[0]!.id = 'budget:other'), /tables\.budgets\.0/],
    ['ліміт без місяця', (f) => (f.tables.budgets[0]!.amounts[0]!.fromMonth = '2026-00'), /budgets\.0\.amounts\.0\.fromMonth/],
    ['немає телефона', (f) => delete (f as { deviceId?: string }).deviceId, /deviceId/],
    [
      'повторюваний id',
      (f) => (f.tables.transactions[1]!.id = f.tables.transactions[0]!.id),
      /tables\.transactions: record ids must be unique/,
    ],
  ]

  for (const [name, breakIt, where] of broken) {
    it(`пошкоджений файл: ${name}`, () => {
      const bad = clone()
      breakIt(bad)
      const result = parse(bad)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.reason).toBe('invalid')
        if (result.reason === 'invalid') expect(result.issues.join('\n')).toMatch(where)
      }
    })
  }

  it('показує не більше п\'яти проблем', () => {
    const bad = clone()
    for (const t of bad.tables.transactions) t.amount = -1
    const result = parse(bad)
    expect(!result.ok && result.reason === 'invalid' && result.issues.length).toBe(5)
  })

  it('зайві поля не ламають імпорт і не потрапляють у базу', () => {
    const extra = clone() as ExportFile & { note?: string }
    extra.note = 'x'
    ;(extra.tables.members[0] as { extra?: number }).extra = 1
    const result = parse(extra)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.file.tables.members[0]).not.toHaveProperty('extra')
  })
})

describe('файл формату 5', () => {
  const old = buildLegacyExport(toV5(data.tables), 5, meta)

  it('вигадані дані мають кредит із боргом, датою й ставкою', () => {
    const loans = data.tables.planItems.filter((item) => item.loan !== null)
    expect(loans.map((item) => item.name)).toEqual(['Кредит за авто'])
    expect(loans[0]!.loan).toMatchObject({ date: '2026-10-01', rate: '9.9' })
    expect(loans[0]!.loan!.balance).toBeGreaterThan(0)
  })

  it('копія перед оновленням має ті самі таблиці, а планові платежі — без поля кредиту', () => {
    expect(old.formatVersion).toBe(5)
    expect(Object.keys(old.tables).sort()).toEqual([...TABLE_NAMES].sort())
    expect(old.tables.planItems!.length).toBeGreaterThan(0)
    for (const item of old.tables.planItems!) expect(item).not.toHaveProperty('loan')
  })

  it('відкривається: жоден платіж не є кредитом, версії записів ті самі, решта без змін', () => {
    const result = parse(old)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.file.formatVersion).toBe(FORMAT_VERSION)
    expect(result.file.tables).toEqual({ ...data.tables, planItems: withoutLoan(data.tables.planItems) })
    expect(result.file.tables.planItems.map((item) => item.rev)).toEqual(data.tables.planItems.map((item) => item.rev))
  })

  it('файл формату 6 без поля кредиту не добудовується', () => {
    const result = parse({ ...old, formatVersion: 6 })
    expect(!result.ok && result.reason).toBe('invalid')
    if (!result.ok && result.reason === 'invalid') expect(result.issues.join('\n')).toMatch(/tables\.planItems\.0\.loan/)
  })

  it('upgradeTablesToV6 не чіпає вже оновлених платежів і чужих значень', () => {
    const upgraded = upgradeTablesToV6(data.tables as unknown as Record<string, unknown>)
    expect(upgraded.planItems).toEqual(data.tables.planItems)
    expect(upgraded.transactions).toBe(data.tables.transactions)
    expect(upgradeTablesToV6({ planItems: 'x' })).toEqual({ planItems: 'x' })
    expect(upgradeTablesToV6({ members: [] })).toEqual({ members: [] })
    expect(upgradeTablesToV6({ planItems: [null, { id: 'a' }, { id: 'b', loan: { balance: 1 } }] })).toEqual({
      planItems: [null, { id: 'a', loan: null }, { id: 'b', loan: { balance: 1 } }],
    })
  })
})

describe('кредит у файлі', () => {
  const withLoan = (loan: unknown): ExportFile => {
    const copy = clone()
    const item = copy.tables.planItems.find((p) => p.loan !== null)!
    ;(item as { loan: unknown }).loan = loan
    return copy
  }
  const good = { balance: 1_000_000, date: '2026-12-06', rate: '8.49' }
  const issues = (loan: unknown) => {
    const result = parse(withLoan(loan))
    return !result.ok && result.reason === 'invalid' ? result.issues.join('\n') : null
  }

  it('файл із кредитом проходить перевірку й повертається таким самим', () => {
    const result = parse(file)
    expect(result.ok && result.file.tables.planItems).toEqual(data.tables.planItems)
    const other = parse(withLoan(good))
    expect(other.ok && other.file.tables.planItems.find((p) => p.loan !== null)!.loan).toEqual(good)
    expect(parse(withLoan(null)).ok).toBe(true)
    for (const rate of ['0', '100', '7.5', '0.0001', '12']) expect(issues({ ...good, rate })).toBeNull()
  })

  it('борг — ціле число, більше за нуль', () => {
    for (const balance of [0, -1, 1000.5, '1000', null]) expect(issues({ ...good, balance })).toMatch(/planItems\.\d+\.loan\.balance/)
  })

  it('дата боргу — календарна', () => {
    for (const date of ['2026-02-30', '06.12.2026', '', null]) expect(issues({ ...good, date })).toMatch(/planItems\.\d+\.loan\.date/)
  })

  it('ставка — десятковий рядок від 0 до 100 без зайвих нулів і коми', () => {
    for (const rate of ['8,49', '8.490', '08.49', '-1', '100.01', '1.23456', '', 'abc', 8.49, null]) {
      expect(issues({ ...good, rate })).toMatch(/planItems\.\d+\.loan\.rate/)
    }
  })

  it('кредит без якогось поля відхиляється', () => {
    expect(issues({ balance: 1, date: '2026-12-06' })).toMatch(/loan\.rate/)
    expect(issues({ date: '2026-12-06', rate: '5' })).toMatch(/loan\.balance/)
    expect(issues('yes')).toMatch(/planItems\.\d+\.loan/)
  })
})

describe('файл формату 4', () => {
  const old = buildLegacyExport(toV4(data.tables), 4, meta)

  it('вигадані дані мають сценарії з усіма видами змін', () => {
    const types = new Set(data.tables.scenarios.flatMap((s) => s.items.map((item) => item.type)))
    expect(data.tables.scenarios.length).toBeGreaterThan(1)
    expect([...types].sort()).toEqual(['add', 'amount', 'stop'])
  })

  it('копія перед оновленням не має сценаріїв', () => {
    expect(old.formatVersion).toBe(4)
    expect(Object.keys(old.tables).sort()).toEqual([
      'balanceChecks',
      'budgets',
      'categories',
      'goalEntries',
      'goals',
      'household',
      'members',
      'occurrences',
      'planItems',
      'rates',
      'transactions',
    ])
  })

  it('відкривається: сценаріїв немає, решта без змін', () => {
    const result = parse(old)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.file.formatVersion).toBe(FORMAT_VERSION)
    expect(result.file.tables).toEqual({ ...data.tables, planItems: withoutLoan(data.tables.planItems), scenarios: [] })
  })

  it('файл формату 5 без таблиці сценаріїв не добудовується', () => {
    const result = parse({ ...old, formatVersion: 5 })
    expect(!result.ok && result.reason).toBe('invalid')
  })

  it('upgradeTablesToV5 не чіпає вже оновлених таблиць і чужих значень', () => {
    const upgraded = upgradeTablesToV5(data.tables as unknown as Record<string, unknown>)
    expect(upgraded.scenarios).toBe(data.tables.scenarios)
    expect(upgraded.planItems).toBe(data.tables.planItems)
    expect(upgradeTablesToV5({ members: 'x' })).toEqual({ members: 'x', scenarios: [] })
  })
})

describe('сценарії у файлі', () => {
  const first = () => {
    const copy = clone()
    return { copy, scenario: copy.tables.scenarios[0]! }
  }
  const itemOf = <T extends 'add' | 'stop' | 'amount'>(copy: ExportFile, type: T) => {
    for (const scenario of copy.tables.scenarios) {
      const found = scenario.items.find((item) => item.type === type)
      if (found) return found as Extract<(typeof scenario.items)[number], { type: T }>
    }
    throw new Error(`немає зміни ${type}`)
  }

  it('файл із вигаданими сценаріями проходить перевірку й повертається таким самим', () => {
    const result = parse(serializeExport(file))
    expect(result.ok && result.file.tables.scenarios).toEqual(data.tables.scenarios)
  })

  it('горизонт — лише 3, 6 або 12 місяців', () => {
    for (const months of [3, 6, 12]) {
      const { copy, scenario } = first()
      ;(scenario as { horizonMonths: number }).horizonMonths = months
      expect(parse(copy).ok).toBe(true)
    }
    for (const months of [0, 1, 4, 24, 6.5]) {
      const { copy, scenario } = first()
      ;(scenario as { horizonMonths: number }).horizonMonths = months
      expect(parse(copy).ok).toBe(false)
    }
  })

  it('назва сценарію не порожня', () => {
    const { copy, scenario } = first()
    scenario.name = ''
    expect(parse(copy).ok).toBe(false)
  })

  it('зміна має відомий вид і всі свої поля', () => {
    const unknown = clone()
    ;(itemOf(unknown, 'stop') as { type: string }).type = 'pause'
    expect(parse(unknown).ok).toBe(false)
    const noMonth = clone()
    delete (itemOf(noMonth, 'stop') as { fromMonth?: string }).fromMonth
    expect(parse(noMonth).ok).toBe(false)
    const badMonth = clone()
    itemOf(badMonth, 'amount').fromMonth = '2027-13'
    expect(parse(badMonth).ok).toBe(false)
  })

  it('сума нового платежу й нова сума — цілі й більші за нуль', () => {
    for (const amount of [0, -100, 10.5]) {
      const added = clone()
      itemOf(added, 'add').amount = amount
      expect(parse(added).ok).toBe(false)
      const changed = clone()
      itemOf(changed, 'amount').amount = amount
      expect(parse(changed).ok).toBe(false)
    }
  })

  it('дати нового платежу — календарні', () => {
    const bad = clone()
    itemOf(bad, 'add').schedule.anchorDate = '2027-02-30'
    expect(parse(bad).ok).toBe(false)
    const end = clone()
    itemOf(end, 'add').endDate = '2027-04-31'
    expect(parse(end).ok).toBe(false)
  })

  it('дві зміни сценарію не можуть мати той самий ідентифікатор', () => {
    const { copy, scenario } = first()
    expect(scenario.items.length).toBeGreaterThan(1)
    scenario.items[1]!.id = scenario.items[0]!.id
    expect(parse(copy).ok).toBe(false)
  })

  it('дата перенесення в план — календарна дата або її немає', () => {
    const { copy, scenario } = first()
    scenario.appliedDate = '2026-12-05'
    expect(parse(copy).ok).toBe(true)
    scenario.appliedDate = '2026-12-32'
    expect(parse(copy).ok).toBe(false)
  })
})

describe('файл формату 3', () => {
  const old = buildLegacyExport(toV3(data.tables), 3, meta)

  it('вигадані дані мають збори, внески й витрати зі зборів', () => {
    expect(data.tables.goals.length).toBeGreaterThan(0)
    expect(data.tables.goalEntries.length).toBeGreaterThan(0)
    expect(data.tables.transactions.some((t) => t.goalId !== null)).toBe(true)
  })

  it('копія перед оновленням не має зборів, а записи — поля goalId', () => {
    expect(old.formatVersion).toBe(3)
    expect(Object.keys(old.tables).sort()).toEqual([
      'balanceChecks',
      'budgets',
      'categories',
      'household',
      'members',
      'occurrences',
      'planItems',
      'rates',
      'transactions',
    ])
    expect(old.tables.transactions![0]).not.toHaveProperty('goalId')
  })

  it('відкривається: зборів немає, записи не є витратами зі зборів і не отримують нової версії', () => {
    const result = parse(old)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.file.formatVersion).toBe(FORMAT_VERSION)
    expect(result.file.tables.goals).toEqual([])
    expect(result.file.tables.goalEntries).toEqual([])
    expect(result.file.tables.transactions.every((t) => t.goalId === null)).toBe(true)
    expect(result.file.tables.transactions).toEqual(withoutGoal(old.tables.transactions))
    expect(result.file.tables.transactions.map((t) => t.rev)).toEqual(data.tables.transactions.map((t) => t.rev))
    expect(result.file.tables.planItems).toEqual(withoutLoan(data.tables.planItems))
    expect(result.file.tables.budgets).toEqual(data.tables.budgets)
  })

  it('файл формату 4 без таблиць зборів чи без goalId не добудовується', () => {
    expect(parse({ ...old, formatVersion: 4 }).ok).toBe(false)
    const noField = { ...file, tables: { ...file.tables, transactions: old.tables.transactions } }
    const result = parse(noField)
    expect(!result.ok && result.reason).toBe('invalid')
  })

  it('upgradeTablesToV4 не чіпає вже оновлених записів і чужих значень', () => {
    const upgraded = upgradeTablesToV4(data.tables as unknown as Record<string, unknown>)
    expect(upgraded.goals).toBe(data.tables.goals)
    expect(upgraded.goalEntries).toBe(data.tables.goalEntries)
    expect(upgraded.transactions).toEqual(data.tables.transactions)
    expect(upgradeTablesToV4({ transactions: 'x' })).toEqual({ transactions: 'x', goals: [], goalEntries: [] })
    expect(upgradeTablesToV4({ transactions: [null, { id: 'a' }] })).toEqual({
      transactions: [null, { id: 'a', goalId: null }],
      goals: [],
      goalEntries: [],
    })
  })
})

describe('збори у файлі', () => {
  it('сума збору має бути більшою за нуль, а внесок — не нульовим', () => {
    const zeroGoal = clone()
    zeroGoal.tables.goals[0]!.targetAmount = 0
    expect(parse(zeroGoal).ok).toBe(false)
    const zeroEntry = clone()
    zeroEntry.tables.goalEntries[0]!.amount = 0
    expect(parse(zeroEntry).ok).toBe(false)
    const negative = clone()
    negative.tables.goalEntries[0]!.amount = -500
    expect(parse(negative).ok).toBe(true)
  })

  it('дата збору й дата закриття — календарні дати', () => {
    const bad = clone()
    bad.tables.goals[0]!.targetDate = '2027-02-30'
    expect(parse(bad).ok).toBe(false)
    const closed = clone()
    closed.tables.goals[0]!.closedDate = '2026-12-01'
    expect(parse(closed).ok).toBe(true)
  })
})

describe('файл формату 2', () => {
  const old = buildLegacyExport(toV2(data.tables), 2, meta)

  it('копія перед оновленням не має таблиць плану', () => {
    expect(old.formatVersion).toBe(2)
    expect(Object.keys(old.tables).sort()).toEqual(['balanceChecks', 'categories', 'household', 'members', 'rates', 'transactions'])
  })

  it('відкривається: плану й лімітів немає, решта без змін', () => {
    const result = parse(old)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.file.formatVersion).toBe(FORMAT_VERSION)
    expect(result.file.tables.planItems).toEqual([])
    expect(result.file.tables.occurrences).toEqual([])
    expect(result.file.tables.budgets).toEqual([])
    expect(result.file.tables.transactions).toEqual(withoutGoal(old.tables.transactions))
    expect(result.file.tables.balanceChecks).toEqual(data.tables.balanceChecks)
    expect(result.file.tables.household).toEqual(data.tables.household)
  })

  it('файл формату 3 без таблиць плану не добудовується', () => {
    const result = parse({ ...old, formatVersion: 3 })
    expect(!result.ok && result.reason).toBe('invalid')
  })

  it('upgradeTablesToV3 не чіпає вже оновлених таблиць', () => {
    const upgraded = upgradeTablesToV3(data.tables as unknown as Record<string, unknown>)
    expect(upgraded.planItems).toBe(data.tables.planItems)
    expect(upgraded.occurrences).toBe(data.tables.occurrences)
    expect(upgraded.budgets).toBe(data.tables.budgets)
    expect(upgraded.transactions).toBe(data.tables.transactions)
    expect(upgradeTablesToV3({ members: 'x' })).toEqual({ members: 'x', planItems: [], occurrences: [], budgets: [] })
  })
})

describe('файл формату 1', () => {
  const old = buildLegacyExport(toV1(data.tables), 1, meta)

  it('копія перед оновленням має таблиці як є й версію старого формату', () => {
    expect(old.format).toBe(EXPORT_FORMAT)
    expect(old.formatVersion).toBe(1)
    expect(old.deviceId).toBe('device-a')
    expect(Object.keys(old.tables).sort()).toEqual(['categories', 'household', 'members', 'rates', 'transactions'])
    expect(old.tables.household![0]).not.toHaveProperty('reserveFund')
  })

  it('відкривається: звірок немає, резервного фонду немає, решта без змін', () => {
    const result = parse(old)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.file.formatVersion).toBe(FORMAT_VERSION)
    expect(result.file.tables.balanceChecks).toEqual([])
    expect(result.file.tables.planItems).toEqual([])
    expect(result.file.tables.household[0]!.reserveFund).toEqual([])
    expect(result.file.tables.transactions).toEqual(withoutGoal(old.tables.transactions))
    expect(result.file.tables.members).toEqual(data.tables.members)
    // Версія запису налаштувань не змінюється: на обох телефонах перетворення однакове.
    expect(result.file.tables.household[0]!.rev).toBe(data.tables.household[0]!.rev)
    expect(result.file.tables.household[0]!.updatedAt).toBe(data.tables.household[0]!.updatedAt)
  })

  it('порожній файл формату 1 теж відкривається', () => {
    const result = parse(buildLegacyExport(toV1(emptyTables()), 1, meta))
    expect(result.ok && result.file.tables).toEqual(emptyTables())
  })

  it('пошкоджений файл формату 1 відхиляється так само', () => {
    const bad = JSON.parse(JSON.stringify(old)) as { tables: { transactions: { amount: number }[]; rates?: unknown } }
    bad.tables.transactions[0]!.amount = -5
    const result = parse(bad)
    expect(!result.ok && result.reason).toBe('invalid')
    delete bad.tables.rates
    expect(parse(bad).ok).toBe(false)
  })

  it('файл формату 2 без нових полів не добудовується', () => {
    const half = { ...old, formatVersion: 2 }
    const result = parse(half)
    expect(!result.ok && result.reason).toBe('invalid')
  })

  it('upgradeTablesToV2 не чіпає вже оновлених таблиць і чужих значень', () => {
    const upgraded = upgradeTablesToV2(data.tables as unknown as Record<string, unknown>)
    expect(upgraded.balanceChecks).toBe(data.tables.balanceChecks)
    expect(upgraded.household).toEqual(data.tables.household)
    expect(upgradeTablesToV2({ household: 'x' })).toEqual({ household: 'x', balanceChecks: [] })
    expect(upgradeTablesToV2({ household: [null, 5] })).toEqual({ household: [null, 5], balanceChecks: [] })
  })
})

describe('exportFileName', () => {
  it('finance-РРРР-ММ-ДД-ГГХХ-<учасник>.json за місцевим часом', () => {
    expect(exportFileName(new Date(2026, 11, 5, 15, 42), 'Адам')).toBe('finance-2026-12-05-1542-Адам.json')
    expect(exportFileName(new Date(2026, 0, 9, 7, 5), 'Eve')).toBe('finance-2026-01-09-0705-Eve.json')
  })

  it('прибирає з імені все, крім літер і цифр', () => {
    expect(exportFileName(new Date(2026, 11, 5, 15, 42), 'Анна-Марія / №2 🙂')).toBe(
      'finance-2026-12-05-1542-Анна-Марія-2.json',
    )
    expect(exportFileName(new Date(2026, 11, 5, 15, 42), '../../etc')).toBe('finance-2026-12-05-1542-etc.json')
    expect(exportFileName(new Date(2026, 11, 5, 15, 42), '🙂')).toBe('finance-2026-12-05-1542-export.json')
    expect(exportFileName(new Date(2026, 11, 5, 15, 42), 'x'.repeat(80))).toHaveLength('finance-2026-12-05-1542-.json'.length + 24)
  })
})

describe('історія обмінів', () => {
  const history = { 'device-a': '2026-12-05T10:00:00.000Z' }

  it('файл, старіший за вже імпортований із того самого телефона, відхиляється', () => {
    expect(isStale({ deviceId: 'device-a', exportedAt: '2026-12-04T10:00:00.000Z' }, history)).toBe(true)
  })

  it('той самий або новіший файл і файл з іншого телефона приймаються', () => {
    expect(isStale({ deviceId: 'device-a', exportedAt: '2026-12-05T10:00:00.000Z' }, history)).toBe(false)
    expect(isStale({ deviceId: 'device-a', exportedAt: '2026-12-06T10:00:00.000Z' }, history)).toBe(false)
    expect(isStale({ deviceId: 'device-b', exportedAt: '2020-01-01T00:00:00.000Z' }, history)).toBe(false)
    expect(isStale({ deviceId: 'device-a', exportedAt: '2020-01-01T00:00:00.000Z' }, {})).toBe(false)
  })

  it('порівнює час, а не рядки', () => {
    expect(isStale({ deviceId: 'device-a', exportedAt: '2026-12-05T12:30:00+03:00' }, history)).toBe(true)
    expect(isStale({ deviceId: 'device-a', exportedAt: '2026-12-05T13:30:00+03:00' }, history)).toBe(false)
  })

  it('запам\'ятовує найновіший імпорт кожного телефона', () => {
    const next = rememberImport({ deviceId: 'device-b', exportedAt: '2026-12-01T00:00:00.000Z' }, history)
    expect(next).toEqual({ ...history, 'device-b': '2026-12-01T00:00:00.000Z' })
    expect(rememberImport({ deviceId: 'device-a', exportedAt: '2026-12-09T00:00:00.000Z' }, history)['device-a']).toBe(
      '2026-12-09T00:00:00.000Z',
    )
    expect(rememberImport({ deviceId: 'device-a', exportedAt: '2026-01-01T00:00:00.000Z' }, history)).toBe(history)
  })
})

describe('prepareRestore', () => {
  it('кожен запис стає копією з файлу: baseRev дорівнює rev', () => {
    const restored = prepareRestore(file.tables)
    for (const name of TABLE_NAMES) {
      expect(restored[name]).toHaveLength(file.tables[name].length)
      for (const record of restored[name]) expect(record.baseRev).toBe(record.rev)
    }
    expect(file.tables.transactions[0]!.baseRev).toBeNull()
    expect(restored.transactions[0]).toEqual({ ...file.tables.transactions[0], baseRev: file.tables.transactions[0]!.rev })
  })
})

describe('countRecords', () => {
  it('рахує записи без видалених', () => {
    const tables = { ...data.tables, members: data.tables.members.map((m, i) => ({ ...m, deleted: i < 2 })) }
    const counts = countRecords(tables)
    expect(counts.members).toBe(data.tables.members.length - 2)
    expect(counts.transactions).toBe(data.tables.transactions.length)
    expect(counts.balanceChecks).toBe(1)
    expect(counts.household).toBe(1)
    expect(counts.planItems).toBe(data.tables.planItems.length)
    expect(counts.budgets).toBe(data.tables.budgets.length)
  })
})
