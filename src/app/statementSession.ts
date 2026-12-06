import { useSyncExternalStore } from 'react'
import { NO_CHOICES, type StatementChoices } from '../lib/statementReview'
import type { StatementFile, StatementSetup } from '../services/statement'

/**
 * Виписка, яку зараз розглядають: файл, як його читати, вибір по рядках і підсумок після додавання.
 * Живе лише в пам'яті: записами стають тільки рядки, які користувач лишив і підтвердив.
 */

/** Звідки колонки: здогадка застосунку, пам'ять про таку саму виписку чи ручний вибір. */
export type SetupSource = 'guessed' | 'remembered' | 'manual'

/** Чим закінчилося останнє додавання: які записи створено й чи їх уже прибрали. */
export interface StatementOutcome {
  ids: readonly string[]
  /** Скільки записів прибрано кнопкою «Прибрати додані»; `null` — їх не прибирали. */
  undone: number | null
}

export interface StatementSession {
  /** Прочитаний файл; `null` — виписку не вибрано або її вже додано. */
  file: StatementFile | null
  /** Як читати файл; `null` — колонки ще треба вказати вручну. */
  setup: StatementSetup | null
  source: SetupSource
  choices: StatementChoices
  /** Підсумок останнього додавання для екрана «Виписка з банку». */
  outcome: StatementOutcome | null
}

let session: StatementSession = { file: null, setup: null, source: 'guessed', choices: NO_CHOICES, outcome: null }
const listeners = new Set<() => void>()

function set(next: StatementSession): void {
  session = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useStatementSession(): StatementSession {
  return useSyncExternalStore(subscribe, () => session)
}

/**
 * Новий файл: попередній вибір забувається. Підсумок останнього додавання лишається, доки додане ще можна прибрати:
 * файл, який лише відкрили подивитися, цієї можливості не забирає.
 */
export function beginStatement(file: StatementFile, setup: StatementSetup | null, source: SetupSource): void {
  set({ file, setup, source, choices: NO_CHOICES, outcome: session.outcome?.undone === null ? session.outcome : null })
}

/**
 * Колонки вказано вручну. Рядки читаються наново, тож вибір по них уже ні до чого не прив'язаний:
 * лишається тільки те, що стосується всієї виписки, — чиї це записи.
 */
export function setStatementSetup(setup: StatementSetup): void {
  set({ ...session, setup, source: 'manual', choices: { ...NO_CHOICES, memberId: session.choices.memberId } })
}

export function setStatementChoices(choices: StatementChoices): void {
  set({ ...session, choices })
}

/** Рядки додано: файл більше не потрібен, лишається підсумок. */
export function finishStatement(ids: readonly string[]): void {
  set({ file: null, setup: null, source: 'guessed', choices: NO_CHOICES, outcome: { ids, undone: null } })
}

/** Додані записи прибрано; `removed` — скільки їх було. */
export function markStatementUndone(removed: number): void {
  if (session.outcome) set({ ...session, outcome: { ...session.outcome, undone: removed } })
}
