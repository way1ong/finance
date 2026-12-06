import { balanceEffect, isBeforeCheck, lastCheck } from './balance'
import { buildTree } from './categories'
import { diffDays, type IsoDate } from './date'
import type { BalanceCheck, Category, Household, Kind, Member, Rate, Rhythm, Transaction } from './model'
import { isOpen, type PlanOccurrence } from './plan'
import { toBaseAmount } from './rates'
import { descriptionKey, findStatementDuplicates, suggestStatementCategory, type SkipReason, type StatementLine, type StatementRead } from './statement'

/**
 * Перегляд виписки перед тим, як її рядки стануть записами: що вже внесено, що є оплатою планового платежу,
 * якого типу рядок і що з усього цього вибрав користувач. Сам файл читає `statement.ts`.
 */

/** На скільки днів дата у виписці може розійтися з датою, на якій платіж стоїть у плані. */
export const PLAN_MATCH_DAYS = 7

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Виписка кредитної картки пише покупки додатними числами: витрати й надходження міняються місцями. */
export function flipStatement(lines: readonly StatementLine[]): StatementLine[] {
  return lines.map((line) => ({ ...line, kind: line.kind === 'expense' ? 'income' : 'expense' }))
}

/** Перша й остання дата виписки; `null` для порожньої. */
export function statementRange(lines: readonly Pick<StatementLine, 'date'>[]): { from: IsoDate; to: IsoDate } | null {
  if (lines.length === 0) return null
  let from = lines[0]!.date
  let to = from
  for (const { date } of lines) {
    if (date < from) from = date
    if (date > to) to = date
  }
  return { from, to }
}

/** Скільки рядків файлу не стали рядками виписки, за причинами. */
export function skippedByReason(skipped: StatementRead['skipped']): Record<SkipReason, number> {
  const counts: Record<SkipReason, number> = { date: 0, amount: 0, zero: 0, short: 0 }
  for (const { reason } of skipped) counts[reason]++
  return counts
}

/**
 * Рядки виписки, схожі на оплату планового платежу: номер рядка → раз платежу. Схожий — це той самий вид, валюта
 * й точно та сама сума, а дата — не далі ніж за `days` днів від дати, на якій раз стоїть у плані.
 * Рази, що вже сплачені чи пропущені, не розглядаються. Кожен раз дістається одному рядку, а рядок — одному разу:
 * спершу найближчі за датою пари.
 */
export function matchStatementPlan(
  lines: readonly StatementLine[],
  occurrences: readonly PlanOccurrence[],
  baseCurrency: string,
  days = PLAN_MATCH_DAYS,
): Map<number, PlanOccurrence> {
  const open = occurrences.filter(isOpen)
  const pairs: { line: StatementLine; occurrence: PlanOccurrence; gap: number }[] = []
  for (const line of lines) {
    const currency = line.currency ?? baseCurrency
    for (const occurrence of open) {
      const { item } = occurrence
      if (item.kind !== line.kind || item.currency !== currency || occurrence.amount !== line.amount) continue
      const gap = Math.abs(diffDays(occurrence.date, line.date))
      if (gap <= days) pairs.push({ line, occurrence, gap })
    }
  }
  pairs.sort(
    (a, b) =>
      a.gap - b.gap ||
      byText(a.line.date, b.line.date) ||
      a.line.line - b.line.line ||
      byText(a.occurrence.dueDate, b.occurrence.dueDate) ||
      byText(a.occurrence.key, b.occurrence.key),
  )
  const matched = new Map<number, PlanOccurrence>()
  const taken = new Set<string>()
  for (const { line, occurrence } of pairs) {
    if (matched.has(line.line) || taken.has(occurrence.key)) continue
    matched.set(line.line, occurrence)
    taken.add(occurrence.key)
  }
  return matched
}

/* ---------- Стан рядків ---------- */

/**
 * `new` — запису ще немає; `duplicate` — схожий запис уже внесено; `currency` — валютою рядка облік не ведеться;
 * `rate` — для валюти ще немає курсу. Останні два додати не можна.
 */
export type ReviewState = 'new' | 'duplicate' | 'currency' | 'rate'

export interface ReviewLine {
  line: StatementLine
  /** Валюта запису: з рядка, а якщо її там немає — валюта всієї виписки. */
  currency: string
  state: ReviewState
  /** Сума в базовій валюті за курсом на дату рядка; `null`, коли рядок додати не можна. */
  baseAmount: number | null
  /** Дата схожого запису, який уже внесено. */
  duplicateOf: IsoDate | null
  /** Раз планового платежу, який цей рядок, імовірно, оплачує. */
  occurrence: PlanOccurrence | null
  /** Тип, підказаний попередніми записами зі схожою приміткою. */
  suggested: string | null
}

export interface ReviewInput {
  lines: readonly StatementLine[]
  /** Валюта рядків, у яких своєї немає: валюта всієї виписки. */
  currency: string
  baseCurrency: string
  /** Валюти, якими ведеться облік. */
  currencies: readonly string[]
  rates: readonly Rate[]
  /** Усі записи: з них видно дублі й береться підказка типу. */
  transactions: readonly Transaction[]
  /** Рази планових платежів на датах виписки із запасом у `PLAN_MATCH_DAYS` днів. */
  occurrences: readonly PlanOccurrence[]
  categories: ReadonlyMap<string, Category>
}

/** Чи тип можна поставити в новий запис цього виду. */
function usable(categories: ReadonlyMap<string, Category>, id: string | null | undefined, kind: Kind): id is string {
  const category = id ? categories.get(id) : undefined
  return Boolean(category && !category.deleted && !category.archived && category.kind === kind)
}

/**
 * Розкладає рядки виписки: які вже внесено, які оплачують плановий платіж і який тип їм підказують попередні записи.
 * Дублі не шукають собі планового платежу: якщо запис уже є, то й оплату вже позначено.
 */
export function reviewStatement(input: ReviewInput): ReviewLine[] {
  const { baseCurrency, categories } = input
  const drafts = input.lines.map((line) => {
    const currency = line.currency ?? input.currency
    const known = input.currencies.includes(currency)
    const base = known ? toBaseAmount(line.amount, currency, line.date, baseCurrency, input.rates) : null
    return { line: { ...line, currency }, source: line, currency, known, baseAmount: base?.baseAmount ?? null }
  })
  const addable = drafts.filter((draft) => draft.baseAmount !== null).map((draft) => draft.line)
  const duplicates = findStatementDuplicates(addable, input.transactions, baseCurrency)
  const fresh = addable.filter((line) => !duplicates.has(line.line))
  const planned = matchStatementPlan(fresh, input.occurrences, baseCurrency)
  return drafts.map(({ line, source, currency, known, baseAmount }) => {
    const duplicateOf = duplicates.get(line.line) ?? null
    const state: ReviewState = !known ? 'currency' : baseAmount === null ? 'rate' : duplicateOf ? 'duplicate' : 'new'
    const suggested = suggestStatementCategory(line.description, line.kind, input.transactions)
    return {
      line: source,
      currency,
      state,
      baseAmount,
      duplicateOf,
      occurrence: planned.get(line.line) ?? null,
      suggested: usable(categories, suggested, line.kind) ? suggested : null,
    }
  })
}

/* ---------- Вибір користувача ---------- */

export interface StatementChoices {
  /** Явне «додати» чи «не додавати» за номером рядка; без нього нові рядки додаються, а можливі дублі — ні. */
  include: Readonly<Record<number, boolean>>
  /** Тип, вибраний для рядка. */
  category: Readonly<Record<number, string>>
  /** Тип, вибраний для опису (`learnKey`): він переходить на інші рядки з таким самим описом. */
  learned: Readonly<Record<string, string>>
  /** Рядки, які користувач не вважає оплатою планового платежу. */
  unlinked: Readonly<Record<number, boolean>>
  /** Чиї записи, коли тип свого персонажа не має; `null` — «Спільне». */
  memberId: string | null
}

export const NO_CHOICES: StatementChoices = { include: {}, category: {}, learned: {}, unlinked: {}, memberId: null }

/** За чим тип переходить на схожі рядки: вид і значущі слова опису; `null` — в описі немає за що зачепитися. */
export function learnKey(line: Pick<StatementLine, 'kind' | 'description'>): string | null {
  const key = descriptionKey(line.description)
  return key ? `${line.kind}|${key}` : null
}

/** Вибір типу для рядка: він запам'ятовується і для інших рядків із таким самим описом, де типу ще не вибирали. */
export function chooseCategory(choices: StatementChoices, line: StatementLine, categoryId: string): StatementChoices {
  const key = learnKey(line)
  return {
    ...choices,
    category: { ...choices.category, [line.line]: categoryId },
    learned: key ? { ...choices.learned, [key]: categoryId } : choices.learned,
  }
}

/** Позначає або знімає одразу всі названі рядки: «додати всі» й «не додавати жодного» для групи. */
export function includeAll(choices: StatementChoices, lines: readonly Pick<StatementLine, 'line'>[], included: boolean): StatementChoices {
  const include = { ...choices.include }
  for (const { line } of lines) include[line] = included
  return { ...choices, include }
}

/** Тип «Інше» цього виду, а якщо його прибрали — перший тип верхнього рівня; `null`, коли типів немає зовсім. */
export function fallbackCategory(categories: readonly Category[], kind: Kind): string | null {
  const tree = buildTree(categories, kind)
  const other = tree.find((node) => node.category.presetKey === `${kind}.other`)
  return (other ?? tree[0])?.category.id ?? null
}

/**
 * Звідки в рядка тип: з планового платежу, вибір для рядка, вибір для такого самого опису, попередні записи чи запасний.
 * Запасний — це й «Інше», яке підказали попередні записи: такий рядок і далі просить вибрати тип.
 */
export type CategorySource = 'plan' | 'chosen' | 'learned' | 'history' | 'fallback'

export interface ResolvedLine extends ReviewLine {
  /** Чи рядок можна додати взагалі: валютою ведеться облік і курс є. */
  addable: boolean
  /** Чи рядок стане записом. */
  included: boolean
  /** Раз планового платежу, оплатою якого стане запис; `null`, якщо збігу немає або користувач його зняв. */
  linked: PlanOccurrence | null
  categoryId: string | null
  categoryFrom: CategorySource | null
}

/** Зводить перегляд і вибір користувача: що буде додано, з яким типом і чи як оплату планового платежу. */
export function resolveStatement(
  review: readonly ReviewLine[],
  choices: StatementChoices,
  categories: ReadonlyMap<string, Category>,
  fallback: Readonly<Record<Kind, string | null>>,
): ResolvedLine[] {
  return review.map((entry) => {
    const { line } = entry
    const addable = entry.state === 'new' || entry.state === 'duplicate'
    const linked = entry.occurrence && !choices.unlinked[line.line] ? entry.occurrence : null
    const key = learnKey(line)
    const candidates: [CategorySource, string | null | undefined][] = linked
      ? [['plan', linked.item.categoryId]]
      : [
          ['chosen', choices.category[line.line]],
          ['learned', key ? choices.learned[key] : null],
          ['history', entry.suggested],
          ['fallback', fallback[line.kind]],
        ]
    // Тип планового платежу береться як є, навіть архівний: так само робить «Сплачено».
    const found = candidates.find(([source, id]) => (source === 'plan' ? Boolean(id && categories.has(id)) : usable(categories, id, line.kind)))
    const categoryId = found?.[1] ?? null
    // «Інше», підказане попередніми записами, — це не впізнаний тип: колись такий рядок просто лишили як був.
    const categoryFrom = found?.[0] === 'history' && categoryId === fallback[line.kind] ? 'fallback' : (found?.[0] ?? null)
    const wanted = choices.include[line.line] ?? entry.state === 'new'
    return {
      ...entry,
      addable,
      included: addable && wanted && categoryId !== null,
      linked,
      categoryId,
      categoryFrom,
    }
  })
}

/* ---------- Записи ---------- */

/** Те, з чого буде створено запис. */
export interface StatementDraft {
  /** Номер рядка у виписці. */
  line: number
  date: IsoDate
  kind: Kind
  amount: number
  currency: string
  categoryId: string
  rhythm: Rhythm
  memberId: string | null
  note: string
  planItemId: string | null
  dueDate: IsoDate | null
}

const activeMember = (members: ReadonlyMap<string, Member>, id: string | null | undefined): string | null => {
  const member = id ? members.get(id) : undefined
  return member && !member.deleted && !member.archived ? member.id : null
}

/**
 * Записи з рядків, які користувач лишив. Оплата планового платежу бере тип, ритм і персонажа з платежу, як кнопка
 * «Сплачено»; решта — ритм із типу, а персонажа з типу (свого чи батьківського) або того, кого вибрано для всієї виписки.
 * Примітка — опис із виписки; для оплати без опису — назва платежу.
 */
export function statementDrafts(
  resolved: readonly ResolvedLine[],
  categories: ReadonlyMap<string, Category>,
  members: ReadonlyMap<string, Member>,
  memberId: string | null,
): StatementDraft[] {
  const drafts: StatementDraft[] = []
  for (const entry of resolved) {
    const category = entry.categoryId ? categories.get(entry.categoryId) : undefined
    if (!entry.included || !category) continue
    const { line, linked } = entry
    const same = { line: line.line, date: line.date, kind: line.kind, amount: line.amount, currency: entry.currency, categoryId: category.id }
    if (linked) {
      const { item } = linked
      drafts.push({
        ...same,
        rhythm: item.rhythm,
        memberId: item.memberId,
        note: line.description || item.name,
        planItemId: item.id,
        dueDate: linked.dueDate,
      })
      continue
    }
    const parent = category.parentId ? categories.get(category.parentId) : undefined
    drafts.push({
      ...same,
      rhythm: category.defaultRhythm,
      memberId: activeMember(members, category.defaultMemberId ?? parent?.defaultMemberId) ?? activeMember(members, memberId),
      note: line.description,
      planItemId: null,
      dueDate: null,
    })
  }
  return drafts
}

export interface StatementTotals {
  /** Скільки рядків стане записами. */
  count: number
  /** Суми доданих рядків у базовій валюті. */
  expense: number
  income: number
  /** Скільки з доданих — оплати планових платежів. */
  planned: number
  /** Скільки з доданих лишилися із запасним типом: ні вибір, ні попередні записи типу не підказали. */
  untyped: number
  /** Рядки за станом, скільки їх у виписці всього. */
  fresh: number
  duplicates: number
  blocked: number
}

export function statementTotals(resolved: readonly ResolvedLine[]): StatementTotals {
  const totals: StatementTotals = { count: 0, expense: 0, income: 0, planned: 0, untyped: 0, fresh: 0, duplicates: 0, blocked: 0 }
  for (const entry of resolved) {
    if (entry.state === 'new') totals.fresh++
    else if (entry.state === 'duplicate') totals.duplicates++
    else totals.blocked++
    if (!entry.included) continue
    totals.count++
    totals[entry.line.kind] += entry.baseAmount ?? 0
    if (entry.linked) totals.planned++
    if (entry.categoryFrom === 'fallback') totals.untyped++
  }
  return totals
}

/* ---------- Залишок ---------- */

/**
 * Що додані рядки зроблять із залишком. Виписка часто сягає раніше, ніж облік: рядок до початку обліку
 * не рахує ні залишок, ні звірка, а рядок, уже врахований в останній звірці, змінює суму
 * незареєстрованих транзакцій, а не залишок. Про обидва випадки перегляд каже до додавання.
 */
export interface StatementImpact {
  /** На скільки зміниться залишок на сьогодні: у базовій валюті, зі знаком. */
  change: number
  /** Скільки доданих рядків раніші за початок обліку. */
  beforeOpening: number
  /** Скільки доданих рядків уже враховано в останній звірці. */
  beforeCheck: number
  /** День останньої звірки; `null`, якщо залишку ще не звіряли. */
  checkDate: IsoDate | null
}

/**
 * `createdAt` — мить, коли записи буде створено: рядок із датою звірки, внесений після неї,
 * рахується вже після звірки, як і запис, доданий уручну.
 */
export function statementImpact(
  resolved: readonly ResolvedLine[],
  household: Pick<Household, 'openingBalance' | 'openingDate'>,
  checks: readonly BalanceCheck[],
  today: IsoDate,
  createdAt: string,
): StatementImpact {
  const last = lastCheck(household, checks, today)
  const impact: StatementImpact = { change: 0, beforeOpening: 0, beforeCheck: 0, checkDate: last?.date ?? null }
  for (const entry of resolved) {
    if (!entry.included || entry.baseAmount === null) continue
    const point = { date: entry.line.date, createdAt }
    if (household.openingDate && point.date < household.openingDate) impact.beforeOpening++
    else if (last && isBeforeCheck(point, last)) impact.beforeCheck++
    impact.change += balanceEffect(household, checks, { ...point, kind: entry.line.kind, baseAmount: entry.baseAmount }, today)
  }
  return impact
}
