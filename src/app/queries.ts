import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'
import { db, type LocalSettingKey } from '../db/db'
import { formatMoney, type SignDisplay } from '../lib/money'
import { alive, type Transaction } from '../lib/model'
import { formatPercent, type PercentSign } from '../lib/percent'
import { useData } from './data'
import { useI18n } from './i18n'

/** Усі записи без видалених; `undefined`, доки база читається. Оновлюється при кожній зміні. */
export function useTransactions(): Transaction[] | undefined {
  const all = useLiveQuery(() => db.transactions.toArray(), [])
  return useMemo(() => (all ? alive(all) : undefined), [all])
}

export function useTransaction(id: string | undefined): Transaction | null | undefined {
  return useLiveQuery(async () => (id ? ((await db.transactions.get(id)) ?? null) : null), [id])
}

/** Локальне налаштування з IndexedDB; `undefined`, доки читається, `null`, якщо його немає. */
export function useLocal<T>(key: LocalSettingKey): T | null | undefined {
  return useLiveQuery(async () => ((await db.local.get(key))?.value as T | undefined) ?? null, [key])
}

/** Суми й відсотки за правилами вибраної мови. */
export function useFormat() {
  const { locale } = useI18n()
  const { household } = useData()
  return useMemo(
    () => ({
      /** Сума в базовій валюті. */
      money: (minor: number, sign: SignDisplay = 'auto') => formatMoney(minor, household.baseCurrency, locale, sign),
      /** Сума в довільній валюті. */
      moneyIn: (minor: number, currency: string, sign: SignDisplay = 'auto') => formatMoney(minor, currency, locale, sign),
      percent: (value: number | null, sign: PercentSign = 'auto') => formatPercent(value, locale, sign),
    }),
    [locale, household.baseCurrency],
  )
}
