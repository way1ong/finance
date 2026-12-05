import type { SyncFields } from './model'

/** Хто й коли робить правку. `uid` і `rev` підміняються в тестах і генераторі даних. */
export interface Stamp {
  /** Персонаж «хто я» на цьому телефоні. */
  by: string | null
  /** Час у UTC, ISO 8601. */
  now: string
  uid?: () => string
  rev?: () => string
}

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'

/** Випадковий ідентифікатор версії: 12 символів, близько 62 бітів. */
export function newRev(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  let out = ''
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length]
  return out
}

const makeId = (stamp: Stamp) => (stamp.uid ?? (() => crypto.randomUUID()))()
const makeRev = (stamp: Stamp) => (stamp.rev ?? newRev)()

export type Data<R extends SyncFields> = Omit<R, keyof SyncFields>

/** Новий запис зі спільними полями. `id` можна задати наперед (сталі `id` початкових типів). */
export function createRecord<R extends SyncFields>(data: Data<R>, stamp: Stamp, id?: string): R {
  return {
    ...data,
    id: id ?? makeId(stamp),
    rev: makeRev(stamp),
    baseRev: null,
    createdAt: stamp.now,
    updatedAt: stamp.now,
    createdBy: stamp.by,
    updatedBy: stamp.by,
    deleted: false,
  } as R
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

/**
 * Правка запису: нова версія `rev`, `baseRev` не змінюється.
 * Якщо жодне поле не змінилося, повертається той самий об'єкт: порожня правка
 * не має виглядати зміною на другому телефоні.
 */
export function updateRecord<R extends SyncFields>(record: R, patch: Partial<Data<R>>, stamp: Stamp): R {
  const keys = Object.keys(patch) as (keyof Data<R>)[]
  if (keys.every((key) => same(record[key as keyof R], patch[key]))) return record
  return { ...record, ...patch, rev: makeRev(stamp), updatedAt: stamp.now, updatedBy: stamp.by }
}

/** Видалення — це позначка: запис лишається, інакше він повернувся б з наступним імпортом. */
export function deleteRecord<R extends SyncFields>(record: R, stamp: Stamp): R {
  if (record.deleted) return record
  return { ...record, deleted: true, rev: makeRev(stamp), updatedAt: stamp.now, updatedBy: stamp.by }
}

/**
 * Нова версія без зміни вмісту: «Лишити мою» при злитті. Хто й коли змінив запис,
 * лишається як було: вміст той самий, новий лише ідентифікатор версії.
 */
export function bumpRev<R extends SyncFields>(record: R, stamp: Stamp): R {
  return { ...record, rev: makeRev(stamp) }
}

/** Повернення видаленого запису. */
export function undeleteRecord<R extends SyncFields>(record: R, stamp: Stamp): R {
  if (!record.deleted) return record
  return { ...record, deleted: false, rev: makeRev(stamp), updatedAt: stamp.now, updatedBy: stamp.by }
}
