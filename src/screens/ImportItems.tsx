import { Fragment, useMemo, type ReactNode } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { usePlan } from '../app/plan'
import { scheduleText } from '../app/planText'
import { useScenarioText } from '../app/scenarios'
import { useFormat } from '../app/queries'
import { useToday } from '../app/today'
import { SHARED_EMOJI } from '../components/Avatar'
import { Icon } from '../components/Icon'
import type { MessageKey } from '../i18n/dictionaries'
import { latestAmount, normalizeAmounts } from '../lib/amounts'
import { UNRECORDED_EMOJI } from '../lib/balance'
import { indexById } from '../lib/categories'
import { formatRate, longDate, monthTitle, shortDate, shortDateTime } from '../lib/format'
import { DEFAULT_GOAL_EMOJI } from '../lib/goals'
import { GROUP_CHOICES, type AnyRecord, type MergeChoice, type MergeGroup, type MergeItem } from '../lib/merge'
import type {
  BalanceCheck,
  Budget,
  Category,
  Goal,
  GoalEntry,
  Member,
  Occurrence,
  PlanItem,
  Rate,
  Scenario,
  TableName,
  Tables,
  Transaction,
} from '../lib/model'
import { FIRST_MONTH } from '../lib/month'

/**
 * Показ записів плану злиття: рядок запису, дві версії поруч і вибір.
 * Розрахунків тут немає: групи, відмінні поля й наслідки вибору рахує `lib/merge.ts`.
 */

/** Чий бік показується: мій запис чи запис із файлу. */
export type SideName = 'mine' | 'file'

/** Довідники одного боку. Чого в ньому немає, береться з іншого, щоб назва не стала «Невідомо». */
interface Side {
  category: (id: string | null) => Category | undefined
  member: (id: string | null) => Member | undefined
  planItem: (id: string | null) => PlanItem | undefined
  goal: (id: string | null) => Goal | undefined
}

/** Запис одним рядком: значок, назва, підпис і сума. */
interface RecordView {
  emoji: string
  title: string
  sub: string
  amount?: ReactNode
  tone?: 'income' | 'expense'
}

/** Поле, яким відрізняються версії: значення в мене й у файлі. */
interface DiffRow {
  label: string
  mine: ReactNode
  theirs: ReactNode
}

interface FieldSpec<R> {
  /** Поля запису, які показує цей рядок. */
  fields: readonly (keyof R & string)[]
  label: MessageKey
  show: (record: R, side: Side) => ReactNode
  /** Рядок зайвий: те саме вже каже інший рядок. */
  skip?: (mine: R, theirs: R) => boolean
}

type Specs = { [T in TableName]: FieldSpec<Tables[T][number]>[] }

export interface RecordText {
  describe: (table: TableName, record: AnyRecord, side: SideName) => RecordView
  /** Рядки порівняння для запису, що є в обох версіях. */
  rows: (item: MergeItem) => DiffRow[]
  /** Хто й коли вніс запис. */
  created: (record: AnyRecord, side: SideName) => string
  /** Хто й коли зробив останню правку або видалив запис. */
  changed: (record: AnyRecord, side: SideName) => string
}

const EMPTY = '—'

/** Тексти для записів файлу й телефона мовою інтерфейсу. */
export function useRecordText(file: Tables): RecordText {
  const { t, tn, locale, categoryName } = useI18n()
  const { categoryById, memberById, household } = useData()
  const fmt = useFormat()
  const today = useToday()
  const plan = usePlan()
  const scenarioText = useScenarioText()
  const planItemById = plan?.index.itemById
  const goalById = plan?.goalIndex.goalById
  const base = household.baseCurrency

  return useMemo(() => {
    const fileCategories = indexById(file.categories)
    const fileMembers = indexById(file.members)
    const filePlanItems = indexById(file.planItems)
    const fileGoals = indexById(file.goals)
    const sides: Record<SideName, Side> = {
      mine: {
        category: (id) => (id ? (categoryById.get(id) ?? fileCategories.get(id)) : undefined),
        member: (id) => (id ? (memberById.get(id) ?? fileMembers.get(id)) : undefined),
        planItem: (id) => (id ? (planItemById?.get(id) ?? filePlanItems.get(id)) : undefined),
        goal: (id) => (id ? (goalById?.get(id) ?? fileGoals.get(id)) : undefined),
      },
      file: {
        category: (id) => (id ? (fileCategories.get(id) ?? categoryById.get(id)) : undefined),
        member: (id) => (id ? (fileMembers.get(id) ?? memberById.get(id)) : undefined),
        planItem: (id) => (id ? (filePlanItems.get(id) ?? planItemById?.get(id)) : undefined),
        goal: (id) => (id ? (fileGoals.get(id) ?? goalById?.get(id)) : undefined),
      },
    }

    const typeName = (category: Category | undefined, side: Side) => {
      const parent = category?.parentId ? side.category(category.parentId) : undefined
      return `${parent ? `${categoryName(parent)} · ` : ''}${categoryName(category)}`
    }
    const typeLabel = (id: string | null, side: Side) => {
      const category = side.category(id)
      return `${category?.emoji ? `${category.emoji} ` : ''}${typeName(category, side)}`
    }
    const memberLabel = (id: string | null, side: Side) => {
      if (!id) return `${SHARED_EMOJI} ${t('common.shared')}`
      const member = side.member(id)
      return member ? `${member.emoji} ${member.name}` : t('common.unknown')
    }
    const yesNo = (value: boolean) => t(value ? 'common.yes' : 'common.no')
    const sinceMonth = (month: string, value: string) => (month === FIRST_MONTH ? value : `${monthTitle(month, locale)}: ${value}`)
    /** Сума, що змінювалася з часом: «290 000 Ft; Вересень 2026: 310 000 Ft». */
    const amountHistory = (rules: readonly { fromMonth: string; amount: number }[], currency: string) =>
      normalizeAmounts(rules)
        .map((rule) => sinceMonth(rule.fromMonth, fmt.moneyIn(rule.amount, currency)))
        .join('; ') || EMPTY
    const planItemName = (id: string | null, side: Side) => side.planItem(id)?.name ?? t('common.unknown')
    /** Раз планового платежу: «Оренда квартири, 1 грудня 2026 р.». */
    const planLink = (id: string | null, dueDate: string | null, side: Side) =>
      id && dueDate ? `${planItemName(id, side)}, ${longDate(dueDate, locale)}` : t('import.field.noPlan')
    const goalLabel = (id: string | null, side: Side) => {
      if (!id) return t('import.field.noGoal')
      const goal = side.goal(id)
      return goal ? `${goal.emoji || DEFAULT_GOAL_EMOJI} ${goal.name}` : t('common.unknown')
    }
    /** Пункти сценарію, кожен своїм рядком. */
    const scenarioItems = (scenario: Scenario, side: Side) =>
      scenario.items.length === 0
        ? t('import.field.noItems')
        : scenario.items.map((item, index) => (
            <Fragment key={item.id}>
              {index > 0 && <br />}
              {scenarioText.sentence(item, { category: side.category, planItem: side.planItem })}
            </Fragment>
          ))
    const scheduleLine = (item: PlanItem) => {
      const text = scheduleText(item.schedule, t, tn, locale)
      const shift = item.schedule.weekendShift
      return shift === 'none' ? text : `${text}. ${t('plan.form.weekend')}: ${t(`plan.form.weekend.${shift}`).toLocaleLowerCase(locale)}`
    }

    const describe = (table: TableName, record: AnyRecord, sideName: SideName): RecordView => {
      const side = sides[sideName]
      switch (table) {
        case 'transactions': {
          const tx = record as Transaction
          const category = side.category(tx.categoryId)
          const income = tx.kind === 'income'
          const foreign = tx.currency !== base
          return {
            emoji: category?.emoji || '•',
            title: typeName(category, side),
            // Витрату зі збору видно одразу: вона зменшить відкладене у зборі.
            sub: [shortDate(tx.date, locale, today), memberLabel(tx.memberId, side), tx.goalId && goalLabel(tx.goalId, side), tx.note]
              .filter(Boolean)
              .join(' · '),
            amount: (
              <>
                <span>{fmt.money(income ? tx.baseAmount : -tx.baseAmount, income ? 'always' : 'auto')}</span>
                {foreign && <small>{fmt.moneyIn(tx.amount, tx.currency)}</small>}
              </>
            ),
            tone: tx.kind,
          }
        }
        case 'members': {
          const member = record as Member
          const kind = t(`memberKind.${member.kind}`)
          return { emoji: member.emoji || '🙂', title: member.name, sub: member.archived ? `${kind} · ${t('members.archive')}` : kind }
        }
        case 'categories': {
          const category = record as Category
          const kind = t(`kind.${category.kind}`)
          return {
            emoji: category.emoji || '•',
            title: typeName(category, side),
            sub: category.archived ? `${kind} · ${t('types.archive')}` : kind,
          }
        }
        case 'rates': {
          const rate = record as Rate
          return {
            emoji: '💱',
            title: t('currencies.rateLine', { currency: rate.currency, rate: formatRate(rate.rate, locale) }),
            sub: t('currencies.since', { date: longDate(rate.fromDate, locale) }),
          }
        }
        case 'balanceChecks': {
          const check = record as BalanceCheck
          return {
            emoji: UNRECORDED_EMOJI,
            title: t('check.title'),
            sub: [shortDate(check.date, locale, today), check.note].filter(Boolean).join(' · '),
            amount: <span>{fmt.money(check.amount)}</span>,
          }
        }
        case 'planItems': {
          const item = record as PlanItem
          const category = side.category(item.categoryId)
          const income = item.kind === 'income'
          const amount = latestAmount(item.amounts)
          return {
            emoji: category?.emoji || '•',
            title: item.name,
            sub: [
              t(`import.planItem.${item.kind}`),
              scheduleText(item.schedule, t, tn, locale),
              !item.active && t('import.planItem.paused'),
            ]
              .filter(Boolean)
              .join(' · '),
            amount: <span>{fmt.moneyIn(income ? amount : -amount, item.currency, income ? 'always' : 'auto')}</span>,
            tone: item.kind,
          }
        }
        case 'occurrences': {
          const occurrence = record as Occurrence
          const item = side.planItem(occurrence.planItemId)
          const category = item ? side.category(item.categoryId) : undefined
          return {
            emoji: category?.emoji || '📅',
            title: planItemName(occurrence.planItemId, side),
            sub: [
              t('import.occurrence'),
              shortDate(occurrence.dueDate, locale, today),
              occurrence.skipped && t('plan.status.skipped'),
              occurrence.date && t('import.occurrence.moved', { date: shortDate(occurrence.date, locale, today) }),
              occurrence.amount !== null &&
                t('import.occurrence.amount', { amount: fmt.moneyIn(occurrence.amount, item?.currency ?? base) }),
            ]
              .filter(Boolean)
              .join(' · '),
          }
        }
        case 'budgets': {
          const budget = record as Budget
          const category = side.category(budget.categoryId)
          return {
            emoji: category?.emoji || '•',
            title: t('limits.form.edit', { name: typeName(category, side) }),
            sub: t('import.field.limit'),
            amount: <span>{fmt.money(latestAmount(budget.amounts))}</span>,
          }
        }
        case 'goals': {
          const goal = record as Goal
          return {
            emoji: goal.emoji || DEFAULT_GOAL_EMOJI,
            title: goal.name,
            sub: [t('import.goal'), shortDate(goal.targetDate, locale, today), goal.closedDate !== null && t('import.goal.closed')]
              .filter(Boolean)
              .join(' · '),
            amount: <span>{fmt.money(goal.targetAmount)}</span>,
          }
        }
        case 'goalEntries': {
          const entry = record as GoalEntry
          const goal = side.goal(entry.goalId)
          return {
            emoji: goal?.emoji || DEFAULT_GOAL_EMOJI,
            title: goal?.name ?? t('common.unknown'),
            sub: [t(entry.amount > 0 ? 'import.goalEntry.add' : 'import.goalEntry.take'), shortDate(entry.date, locale, today), entry.note]
              .filter(Boolean)
              .join(' · '),
            amount: <span>{fmt.money(entry.amount, 'always')}</span>,
          }
        }
        case 'scenarios': {
          const scenario = record as Scenario
          return {
            emoji: '🔮',
            title: scenario.name,
            sub: [
              t('import.scenario'),
              tn('scenarios.changes', scenario.items.length),
              tn('scenarios.months', scenario.horizonMonths),
              scenario.appliedDate !== null && t('import.scenario.applied'),
            ]
              .filter(Boolean)
              .join(' · '),
          }
        }
        case 'household':
          return { emoji: '🏠', title: t('import.household'), sub: '' }
      }
    }

    const specs: Specs = {
      transactions: [
        { fields: ['date'], label: 'form.date', show: (r) => longDate(r.date, locale) },
        { fields: ['kind'], label: 'records.filterKind', show: (r) => t(`kind.${r.kind}`) },
        { fields: ['amount', 'currency'], label: 'form.amount', show: (r) => fmt.moneyIn(r.amount, r.currency) },
        {
          fields: ['baseAmount'],
          label: 'import.field.baseAmount',
          show: (r) => fmt.money(r.baseAmount),
          // У базовій валюті ця сума повторює попередній рядок.
          skip: (a, b) => a.currency === base && b.currency === base,
        },
        { fields: ['categoryId'], label: 'form.type', show: (r, side) => typeLabel(r.categoryId, side) },
        { fields: ['rhythm'], label: 'form.rhythm', show: (r) => t(`rhythm.${r.rhythm}`) },
        { fields: ['memberId'], label: 'form.member', show: (r, side) => memberLabel(r.memberId, side) },
        { fields: ['note'], label: 'form.note', show: (r) => r.note || EMPTY },
        {
          fields: ['planItemId', 'dueDate'],
          label: 'import.field.planLink',
          show: (r, side) => planLink(r.planItemId, r.dueDate, side),
        },
        { fields: ['goalId'], label: 'form.goal', show: (r, side) => goalLabel(r.goalId, side) },
      ],
      planItems: [
        { fields: ['name'], label: 'plan.form.name', show: (r) => r.name },
        { fields: ['kind'], label: 'records.filterKind', show: (r) => t(`kind.${r.kind}`) },
        { fields: ['amounts', 'currency'], label: 'form.amount', show: (r) => amountHistory(r.amounts, r.currency) },
        { fields: ['categoryId'], label: 'form.type', show: (r, side) => typeLabel(r.categoryId, side) },
        { fields: ['memberId'], label: 'form.member', show: (r, side) => memberLabel(r.memberId, side) },
        // Ритм випливає з розкладу, тож окремого рядка не має.
        { fields: ['schedule', 'rhythm'], label: 'import.field.schedule', show: (r) => scheduleLine(r) },
        {
          fields: ['startDate'],
          label: 'import.field.startDate',
          show: (r) => (r.startDate ? longDate(r.startDate, locale) : t('import.field.fromStart')),
        },
        {
          fields: ['endDate'],
          label: 'plan.form.endDate',
          show: (r) => (r.endDate ? longDate(r.endDate, locale) : t('import.field.noEnd')),
        },
        { fields: ['setAside'], label: 'plan.form.setAside', show: (r) => yesNo(r.setAside) },
        { fields: ['remindDays'], label: 'plan.form.remind', show: (r) => String(r.remindDays) },
        { fields: ['active'], label: 'import.field.active', show: (r) => yesNo(r.active) },
        {
          fields: ['loan'],
          label: 'loan.title',
          show: (r) =>
            r.loan
              ? t('loan.fieldValue', {
                  amount: fmt.moneyIn(r.loan.balance, r.currency),
                  date: longDate(r.loan.date, locale),
                  rate: formatRate(r.loan.rate, locale),
                })
              : yesNo(false),
        },
      ],
      occurrences: [
        {
          fields: ['planItemId', 'dueDate'],
          label: 'import.field.planLink',
          show: (r, side) => planLink(r.planItemId, r.dueDate, side),
        },
        {
          fields: ['date'],
          label: 'import.field.moved',
          show: (r) => (r.date ? longDate(r.date, locale) : t('import.field.bySchedule')),
        },
        {
          fields: ['amount'],
          label: 'import.field.occAmount',
          show: (r, side) =>
            r.amount === null ? t('import.field.asPlanned') : fmt.moneyIn(r.amount, side.planItem(r.planItemId)?.currency ?? base),
        },
        { fields: ['skipped'], label: 'import.field.skipped', show: (r) => yesNo(r.skipped) },
      ],
      budgets: [
        { fields: ['categoryId'], label: 'form.type', show: (r, side) => typeLabel(r.categoryId, side) },
        { fields: ['amounts'], label: 'import.field.limit', show: (r) => amountHistory(r.amounts, base) },
      ],
      goals: [
        { fields: ['name'], label: 'plan.form.name', show: (r) => r.name },
        { fields: ['emoji'], label: 'members.emoji', show: (r) => r.emoji || EMPTY },
        { fields: ['targetAmount'], label: 'goals.metric.target', show: (r) => fmt.money(r.targetAmount) },
        { fields: ['targetDate'], label: 'goals.metric.date', show: (r) => longDate(r.targetDate, locale) },
        { fields: ['categoryId'], label: 'form.type', show: (r, side) => typeLabel(r.categoryId, side) },
        { fields: ['memberId'], label: 'goals.form.member', show: (r, side) => memberLabel(r.memberId, side) },
        {
          fields: ['closedDate'],
          label: 'import.field.goalState',
          show: (r) => (r.closedDate ? t('import.field.goalClosed', { date: longDate(r.closedDate, locale) }) : t('import.field.goalOpen')),
        },
      ],
      goalEntries: [
        { fields: ['goalId'], label: 'form.goal', show: (r, side) => goalLabel(r.goalId, side) },
        { fields: ['date'], label: 'form.date', show: (r) => longDate(r.date, locale) },
        { fields: ['amount'], label: 'form.amount', show: (r) => fmt.money(r.amount, 'always') },
        { fields: ['note'], label: 'form.note', show: (r) => r.note || EMPTY },
      ],
      scenarios: [
        { fields: ['name'], label: 'plan.form.name', show: (r) => r.name },
        { fields: ['horizonMonths'], label: 'import.field.horizon', show: (r) => tn('scenarios.months', r.horizonMonths) },
        { fields: ['items'], label: 'import.field.scenarioItems', show: (r, side) => scenarioItems(r, side) },
        {
          fields: ['appliedDate'],
          label: 'import.field.scenarioState',
          show: (r) =>
            r.appliedDate ? t('import.field.scenarioApplied', { date: longDate(r.appliedDate, locale) }) : t('import.field.scenarioOpen'),
        },
      ],
      members: [
        { fields: ['name'], label: 'members.name', show: (r) => r.name },
        { fields: ['kind'], label: 'members.kind', show: (r) => t(`memberKind.${r.kind}`) },
        { fields: ['emoji'], label: 'members.emoji', show: (r) => r.emoji || EMPTY },
        { fields: ['color'], label: 'members.color', show: (r) => <span className="swatch" style={{ background: r.color }} /> },
        { fields: ['archived'], label: 'import.field.archived', show: (r) => yesNo(r.archived) },
      ],
      categories: [
        { fields: ['name', 'presetKey'], label: 'types.name', show: (r) => categoryName(r) },
        { fields: ['emoji'], label: 'types.emoji', show: (r) => r.emoji || EMPTY },
        {
          fields: ['parentId'],
          label: 'types.parent',
          show: (r, side) => (r.parentId ? categoryName(side.category(r.parentId)) : t('types.topLevel')),
        },
        { fields: ['kind'], label: 'records.filterKind', show: (r) => t(`kind.${r.kind}`) },
        { fields: ['defaultRhythm'], label: 'types.rhythm', show: (r) => t(`rhythm.${r.defaultRhythm}`) },
        { fields: ['defaultMemberId'], label: 'types.member', show: (r, side) => memberLabel(r.defaultMemberId, side) },
        { fields: ['order'], label: 'import.field.order', show: (r) => String(r.order) },
        { fields: ['archived'], label: 'import.field.archived', show: (r) => yesNo(r.archived) },
      ],
      rates: [
        { fields: ['currency'], label: 'form.currency', show: (r) => r.currency },
        { fields: ['fromDate'], label: 'currencies.from', show: (r) => longDate(r.fromDate, locale) },
        { fields: ['rate'], label: 'currencies.rate', show: (r) => formatRate(r.rate, locale) },
      ],
      balanceChecks: [
        { fields: ['date'], label: 'form.date', show: (r) => longDate(r.date, locale) },
        { fields: ['amount'], label: 'check.actual', show: (r) => fmt.money(r.amount) },
        { fields: ['note'], label: 'form.note', show: (r) => r.note || EMPTY },
      ],
      household: [
        { fields: ['baseCurrency'], label: 'currencies.base', show: (r) => r.baseCurrency },
        {
          fields: ['currencies'],
          label: 'currencies.list',
          show: (r) => r.currencies.filter((code) => code !== r.baseCurrency).join(', ') || EMPTY,
        },
        { fields: ['openingBalance'], label: 'household.openingBalance', show: (r) => fmt.money(r.openingBalance) },
        {
          fields: ['openingDate'],
          label: 'household.openingDate',
          show: (r) => (r.openingDate ? longDate(r.openingDate, locale) : t('household.noDate')),
        },
        {
          fields: ['monthStarts'],
          label: 'household.monthStartDay',
          show: (r) => r.monthStarts.map((rule) => sinceMonth(rule.fromMonth, String(rule.day))).join('; ') || EMPTY,
        },
        {
          fields: ['reserveFund'],
          label: 'household.reserve',
          show: (r) => r.reserveFund.map((rule) => sinceMonth(rule.fromMonth, fmt.money(rule.amount))).join('; ') || EMPTY,
        },
      ],
    }

    const state = (record: AnyRecord) => t(record.deleted ? 'import.state.deleted' : 'import.state.alive')

    const rows = (item: MergeItem): DiffRow[] => {
      const mine = item.local
      if (!mine) return []
      const theirs = item.incoming
      const left = new Set(item.diff)
      const out: DiffRow[] = []
      if (left.delete('deleted')) out.push({ label: t('import.field.state'), mine: state(mine), theirs: state(theirs) })
      // Видалену версію з чинною порівнювати по полях нема чого: вибір — між «є» та «немає».
      if (mine.deleted || theirs.deleted) return out
      for (const spec of specs[item.table] as unknown as FieldSpec<AnyRecord>[]) {
        if (!spec.fields.some((field) => left.has(field))) continue
        for (const field of spec.fields) left.delete(field)
        if (spec.skip?.(mine, theirs)) continue
        out.push({ label: t(spec.label), mine: spec.show(mine, sides.mine), theirs: spec.show(theirs, sides.file) })
      }
      // Поле, якого цей екран ще не знає: видно хоча б те, що воно змінилося.
      if (left.size) out.push({ label: t('import.field.other'), mine: EMPTY, theirs: t('import.changedValue') })
      return out
    }

    const authorOf = (id: string | null, side: Side) => (id ? (side.member(id)?.name ?? t('common.unknown')) : null)

    const created = (record: AnyRecord, sideName: SideName) => {
      const name = authorOf(record.createdBy, sides[sideName])
      const time = shortDateTime(record.createdAt, locale, today)
      return name ? t('form.createdBy', { name, time }) : t('import.createdAt', { time })
    }

    const changed = (record: AnyRecord, sideName: SideName) => {
      if (!record.deleted && record.updatedAt === record.createdAt) return created(record, sideName)
      const name = authorOf(record.updatedBy, sides[sideName])
      const time = shortDateTime(record.updatedAt, locale, today)
      if (record.deleted) return name ? t('import.deletedBy', { name, time }) : t('import.deletedAt', { time })
      return name ? t('form.updatedBy', { name, time }) : t('import.changedAt', { time })
    }

    return { describe, rows, created, changed }
  }, [file, categoryById, memberById, planItemById, goalById, base, t, tn, locale, categoryName, fmt, today, scenarioText])
}

function RecordLine({ view, note }: { view: RecordView; note?: string }) {
  return (
    <>
      <span className="tx-emoji">{view.emoji}</span>
      <span className="tx-main">
        <span className="tx-title">{view.title}</span>
        {(note ?? view.sub) && <span className="tx-sub">{note ?? view.sub}</span>}
      </span>
      {view.amount && <span className={`tx-amount ${view.tone ?? ''}`}>{view.amount}</span>}
    </>
  )
}

/** Як називаються варіанти в кожній групі: «Прийняти» для видаленого запису — це «Видалити». */
const CHOICE_LABELS: Record<MergeGroup, Record<MergeChoice, MessageKey>> = {
  new: { accept: 'import.choice.accept', keep: 'import.choice.keep', skip: 'import.choice.skip' },
  changed: { accept: 'import.choice.accept', keep: 'import.choice.keep', skip: 'import.choice.skip' },
  conflict: { accept: 'import.choice.accept', keep: 'import.choice.keep', skip: 'import.choice.skip' },
  deleted: { accept: 'import.choice.delete', keep: 'import.choice.keepRecord', skip: 'import.choice.skip' },
  duplicate: { accept: 'import.choice.both', keep: 'import.choice.duplicate', skip: 'import.choice.skip' },
}

interface DecisionCardProps {
  item: MergeItem
  text: RecordText
  /** Зроблений вибір; `null` — ще не вирішено. */
  choice: MergeChoice | null
  onChoose: (choice: MergeChoice) => void
}

/** Запис, який треба розглянути: змінений, видалений, конфлікт або можливий дубль. */
export function DecisionCard({ item, text, choice, onChoose }: DecisionCardProps) {
  const { t } = useI18n()
  const rows = text.rows(item)
  const title = text.describe(item.table, item.local ?? item.incoming, item.local ? 'mine' : 'file').title

  return (
    <div className={`merge-item${choice === null ? ' undecided' : ''}`}>
      {item.group === 'duplicate' && item.twin ? (
        <>
          <span className="merge-caption">{t('import.theirs')}</span>
          <div className="merge-line">
            <RecordLine view={text.describe(item.table, item.incoming, 'file')} />
          </div>
          <p className="merge-meta">{text.created(item.incoming, 'file')}</p>
          <span className="merge-caption">{t('import.mine')}</span>
          <div className="merge-line">
            <RecordLine view={text.describe(item.table, item.twin, 'mine')} />
          </div>
          <p className="merge-meta">{text.created(item.twin, 'mine')}</p>
        </>
      ) : (
        item.local && (
          <>
            <div className="merge-line">
              <RecordLine view={text.describe(item.table, item.local, 'mine')} />
            </div>
            {item.group === 'deleted' ? (
              <p className="merge-meta">{text.changed(item.incoming, 'file')}</p>
            ) : (
              <div className="merge-diff">
                <span className="merge-diff-head">{t('import.mine')}</span>
                <span className="merge-diff-head">{t('import.theirs')}</span>
                <span className="merge-diff-meta">{text.changed(item.local, 'mine')}</span>
                <span className="merge-diff-meta">{text.changed(item.incoming, 'file')}</span>
                {rows.map((row) => (
                  <Fragment key={row.label}>
                    <span className="merge-diff-label">{row.label}</span>
                    <span className="merge-diff-value">{row.mine}</span>
                    <span className="merge-diff-value theirs">{row.theirs}</span>
                  </Fragment>
                ))}
              </div>
            )}
          </>
        )
      )}

      <div className="segmented" role="radiogroup" aria-label={title}>
        {GROUP_CHOICES[item.group].map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={choice === option}
            className={choice === option ? 'active' : ''}
            onClick={() => onChoose(option)}
          >
            {t(CHOICE_LABELS[item.group][option])}
          </button>
        ))}
      </div>
    </div>
  )
}

interface NewRowProps {
  item: MergeItem
  text: RecordText
  accepted: boolean
  /** Запис приймається разом із тим, який на нього посилається: зняти позначку не можна. */
  needed: boolean
  onToggle: () => void
}

/** Новий запис із файлу: дотик перемикає «прийняти» й «пропустити». */
export function NewRow({ item, text, accepted, needed, onToggle }: NewRowProps) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      className={`tx-row merge-new${accepted ? '' : ' skipped'}`}
      aria-pressed={accepted}
      disabled={needed}
      onClick={onToggle}
    >
      <RecordLine view={text.describe(item.table, item.incoming, 'file')} note={needed ? t('import.needed') : undefined} />
      <span className="merge-check">{accepted && <Icon name="check" size={20} />}</span>
    </button>
  )
}
