import { useLiveQuery } from 'dexie-react-hooks'
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { db } from '../db/db'
import { indexById } from '../lib/categories'
import { isPerson } from '../lib/members'
import { HOUSEHOLD_ID, alive, type Category, type Household, type Member, type Rate } from '../lib/model'
import { normalizeMonthStarts, type MonthStartRule } from '../lib/month'
import { normalizeReserveFund, type ReserveRule } from '../lib/reserve'

/** Малі таблиці, які потрібні всім екранам, і «хто я» на цьому телефоні. */
export interface Data {
  household: Household
  /** Усі персонажі без видалених; архівні позначені `archived`. */
  members: Member[]
  /** Усі типи без видалених; архівні позначені `archived`. */
  categories: Category[]
  rates: Rate[]
  me: Member
  memberById: Map<string, Member>
  categoryById: Map<string, Category>
  /** Правила початку бюджетного місяця. */
  monthStarts: MonthStartRule[]
  /** Правила резервного фонду; порожній список — фонду немає. */
  reserveFund: ReserveRule[]
}

/** Стан до завершення першого запуску. */
export interface SetupState {
  household: Household | null
  members: Member[]
}

const DataContext = createContext<Data | null>(null)

interface DataGateProps {
  /** Що показати, доки немає спільних налаштувань або не вибрано «хто я». */
  setup: (state: SetupState) => ReactNode
  children: ReactNode
}

/** Читає дані з IndexedDB і стежить за змінами; без них показує перший запуск. */
export function DataGate({ setup, children }: DataGateProps) {
  const raw = useLiveQuery(async () => {
    const [household, members, categories, rates, me] = await Promise.all([
      db.household.get(HOUSEHOLD_ID),
      db.members.toArray(),
      db.categories.toArray(),
      db.rates.toArray(),
      db.local.get('memberId'),
    ])
    return { household: household ?? null, members, categories, rates, meId: (me?.value as string | undefined) ?? null }
  }, [])

  const data = useMemo<Data | null>(() => {
    if (!raw?.household || raw.household.deleted) return null
    const members = alive(raw.members)
    const me = members.find((m) => m.id === raw.meId && isPerson(m))
    if (!me) return null
    const categories = alive(raw.categories)
    return {
      household: raw.household,
      members,
      categories,
      rates: alive(raw.rates),
      me,
      memberById: indexById(members),
      categoryById: indexById(categories),
      monthStarts: normalizeMonthStarts(raw.household.monthStarts),
      reserveFund: normalizeReserveFund(raw.household.reserveFund),
    }
  }, [raw])

  if (!raw) return null
  if (!data) {
    const household = raw.household && !raw.household.deleted ? raw.household : null
    return <>{setup({ household, members: alive(raw.members) })}</>
  }
  return <DataContext.Provider value={data}>{children}</DataContext.Provider>
}

export function useData(): Data {
  const ctx = useContext(DataContext)
  if (!ctx) throw new Error('useData outside DataGate')
  return ctx
}
