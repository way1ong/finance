import { useSyncExternalStore } from 'react'
import type { ExportFile } from '../lib/exchange'
import type { MergeChoice } from '../lib/merge'
import type { MergeOutcome } from '../services/exchange'

/**
 * Імпорт, що триває: вибраний файл, вибір по записах і підсумок після застосування.
 * Живе лише в пам'яті: у базу файл потрапляє тільки після «Застосувати» чи «Замінити».
 */

/** Чим закінчився імпорт: злиттям чи заміною всіх даних. */
export type ImportOutcome = { kind: 'merged'; result: MergeOutcome } | { kind: 'restored' }

export interface ImportSession {
  /** Перевірений файл, який зараз розглядають; `null` — імпорт не розпочато або вже завершено. */
  file: ExportFile | null
  /** Вибір користувача за ключем запису плану (`MergeItem.key`). */
  choices: Readonly<Record<string, MergeChoice>>
  /** Підсумок останнього імпорту для екрана «Обмін файлом». */
  outcome: ImportOutcome | null
}

let session: ImportSession = { file: null, choices: {}, outcome: null }
const listeners = new Set<() => void>()

function set(next: ImportSession): void {
  session = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useImportSession(): ImportSession {
  return useSyncExternalStore(subscribe, () => session)
}

/** Новий файл: попередній вибір і підсумок забуваються. */
export function beginImport(file: ExportFile): void {
  set({ file, choices: {}, outcome: null })
}

export function setChoice(key: string, choice: MergeChoice): void {
  set({ ...session, choices: { ...session.choices, [key]: choice } })
}

export function setChoices(choices: Readonly<Record<string, MergeChoice>>): void {
  set({ ...session, choices })
}

/** Імпорт застосовано: файл більше не потрібен, лишається підсумок. */
export function finishImport(outcome: ImportOutcome): void {
  set({ file: null, choices: {}, outcome })
}

/** Підсумок прочитано або він застарів (новий експорт, скасування імпорту). */
export function dismissOutcome(): void {
  if (session.outcome) set({ ...session, outcome: null })
}
