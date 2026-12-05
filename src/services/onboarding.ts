import { db, setLocal } from '../db/db'
import { seedCategories } from '../lib/categories'
import type { IsoDate } from '../lib/date'
import { HOUSEHOLD_ID, type Household, type Member } from '../lib/model'
import { FIRST_MONTH } from '../lib/month'
import { createRecord, type Stamp } from '../lib/record'
import { setReserveFund } from '../lib/reserve'
import { SETTLE_SCOPE, settleRestore } from './exchange'
import { checked, type MemberInput } from './store'

/** Перший запуск: «хто я», сім'я й тварини, спільні налаштування, початкові типи. */
export interface FreshStart {
  me: MemberInput
  /** Інші члени сім'ї й тварини; їх можна додати й пізніше. */
  others: MemberInput[]
  baseCurrency: string
  monthStartDay: number
  /** У мінімальних одиницях базової валюти. */
  openingBalance: number
  openingDate: IsoDate | null
  /** Резервний фонд у мінімальних одиницях базової валюти; 0 — без фонду. */
  reserveFund: number
}

export async function startFresh(input: FreshStart): Promise<void> {
  const started = Date.now()
  const meId = crypto.randomUUID()
  const stamp: Stamp = { by: meId, now: new Date(started).toISOString() }
  // Списки показують персонажів за часом створення: кожен наступний на мілісекунду пізніший,
  // тож порядок лишається таким, як їх вводили, і я стою першим.
  const member = (data: MemberInput, index: number, id?: string) =>
    checked(
      'members',
      createRecord<Member>(
        { ...data, name: data.name.trim(), archived: false },
        { by: meId, now: new Date(started + index).toISOString() },
        id,
      ),
    )

  const members = [
    member(input.me, 0, meId),
    ...input.others.filter((m) => m.name.trim()).map((m, i) => member(m, i + 1)),
  ]
  const household = checked(
    'household',
    createRecord<Household>(
      {
        baseCurrency: input.baseCurrency,
        // Інші валюти додаються в «Ще → Валюти й курси», коли з'являється запис не в базовій.
        currencies: [input.baseCurrency],
        openingBalance: input.openingBalance,
        openingDate: input.openingDate,
        monthStarts: [{ fromMonth: FIRST_MONTH, day: input.monthStartDay }],
        reserveFund: setReserveFund([], FIRST_MONTH, input.reserveFund),
      },
      stamp,
      HOUSEHOLD_ID,
    ),
  )

  await db.transaction('rw', db.members, db.categories, db.household, db.local, async () => {
    if ((await db.household.count()) > 0) throw new Error('already set up')
    await db.members.bulkPut(members)
    await db.categories.bulkPut(seedCategories().map((c) => checked('categories', c)))
    await db.household.put(household)
    await setLocal('memberId', meId)
  })
}

/**
 * Вибір «хто я» серед наявних персонажів: після відновлення з файлу або в «Ще → Облік».
 * Після відновлення на новому телефоні вибір ще й вирішує, чия це була копія (`settleRestore`).
 */
export async function chooseMe(memberId: string): Promise<void> {
  await db.transaction('rw', SETTLE_SCOPE, async () => {
    await settleRestore(memberId)
    await setLocal('memberId', memberId)
  })
}

/** Новий персонаж «я» в уже наявній базі: другий телефон після відновлення з файлу. */
export async function createMe(input: MemberInput): Promise<string> {
  const id = crypto.randomUUID()
  const stamp: Stamp = { by: id, now: new Date().toISOString() }
  const record = checked('members', createRecord<Member>({ ...input, name: input.name.trim(), archived: false }, stamp, id))
  await db.transaction('rw', SETTLE_SCOPE, async () => {
    await settleRestore(id)
    await db.members.put(record)
    await setLocal('memberId', id)
  })
  return id
}
