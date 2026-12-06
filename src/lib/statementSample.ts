import { addDays, parseIso, type IsoDate } from './date'

/**
 * Вигадана виписка для знайомства з імпортом: десять операцій за останні чотири тижні, у вигляді,
 * у якому їх віддає угорський банк. Усі назви й суми вигадані; «MINTA» угорською — «зразок».
 * Дати рахуються від сьогодні, тож приклад завжди свіжий і потрапляє в поточні місяці обліку.
 */

/** Скільки днів тому, отримувач, призначення й сума зі знаком (у цілих одиницях валюти). */
const SAMPLE_LINES: readonly (readonly [daysAgo: number, partner: string, note: string, amount: number])[] = [
  [1, 'MINTA KÁVÉZÓ', 'Kártyás vásárlás', -2100],
  [2, 'MINTA LAKÁS KFT', 'Lakbér', -185000],
  [3, 'MINTA BOLT 0123', 'Kártyás vásárlás', -6480],
  [6, 'MINTA KÁVÉZÓ', 'Kártyás vásárlás', -1850],
  [10, 'MINTA BOLT 0123', 'Kártyás vásárlás', -5310],
  [14, 'MINTA ÁRAMSZOLGÁLTATÓ', 'Csoportos beszedés', -12400],
  [17, 'MINTA BOLT 0123', 'Kártyás vásárlás', -7120],
  [21, 'MINTA PATIKA', 'Kártyás vásárlás', -3200],
  [24, 'MINTA BOLT 0123', 'Kártyás vásárlás', -4590],
  [27, 'MINTA MUNKAHELY ZRT', 'Munkabér', 450000],
]

const pad = (n: number) => String(n).padStart(2, '0')

/** Дата так, як її пише угорська виписка: `2026.12.05.`. */
function bankDate(iso: IsoDate): string {
  const { year, month, day } = parseIso(iso)
  return `${year}.${pad(month)}.${pad(day)}.`
}

/** Текст вигаданої виписки у форматі CSV: найновіші операції зверху, остання — учора. */
export function sampleStatement(today: IsoDate): string {
  const lines = SAMPLE_LINES.map(([daysAgo, partner, note, amount]) => [bankDate(addDays(today, -daysAgo)), partner, note, String(amount)].join(';'))
  return ['Könyvelés dátuma;Partner neve;Közlemény;Összeg', ...lines].join('\r\n') + '\r\n'
}
