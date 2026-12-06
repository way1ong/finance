/**
 * Вісь графіка: «круглі» поділки й сталі кольори рядів.
 * Геометрію (пікселі) рахує сам графік, а тут — лише числа, які можна перевірити тестом.
 */

export interface Scale {
  min: number
  max: number
  step: number
  /** Поділки від `min` до `max` включно. */
  ticks: number[]
}

const STEPS = [1, 2, 2.5, 5, 10]

/** Прибирає хвости на кшталт 0,30000000000000004. */
const tidy = (value: number) => Number(value.toPrecision(12))

/**
 * Межі й поділки осі, що охоплюють `min…max`: крок — 1, 2, 2,5 або 5 × 10ⁿ, поділок не більше ніж `maxTicks` + 1.
 * Однакові межі розсуваються, щоб вісь не стала точкою. Без даних (усе нуль) на осі лишається сам нуль:
 * вигадані поділки на кшталт «0,25» нічого б не означали.
 */
export function niceScale(min: number, max: number, maxTicks = 4): Scale {
  let low = Math.min(min, max)
  let high = Math.max(min, max)
  if (!Number.isFinite(low) || !Number.isFinite(high)) {
    low = 0
    high = 0
  }
  if (low === high) {
    if (low === 0) return { min: 0, max: 1, step: 1, ticks: [0] }
    if (low > 0) low = 0
    else high = 0
  }
  const rough = (high - low) / Math.max(1, maxTicks)
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  let step = magnitude * 10
  for (const factor of STEPS) {
    const candidate = tidy(factor * magnitude)
    // Поділок має вийти не більше, ніж просили: інакше беремо наступний, більший крок.
    if (Math.ceil(tidy(high / candidate)) - Math.floor(tidy(low / candidate)) <= maxTicks) {
      step = candidate
      break
    }
  }
  const first = Math.floor(tidy(low / step))
  const last = Math.ceil(tidy(high / step))
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => tidy((first + i) * step))
  return { min: ticks[0]!, max: ticks[ticks.length - 1]!, step, ticks }
}

/** Скільки сталих кольорів має палітра рядів. */
export const SERIES_SLOTS = 8

/**
 * Кольори рядів: ряд отримує колір за своїм сталим місцем (`rank`), тож той самий тип має той самий колір
 * у будь-якому періоді й перегляді. Якщо місце зайняте або виходить за палітру, береться перший вільний колір;
 * ряд, якому кольору не вистачило, отримує `-1` (на графіку такі складені в «Інше»).
 */
export function assignSlots(items: readonly { key: string; rank: number }[], slots = SERIES_SLOTS): Map<string, number> {
  const out = new Map<string, number>()
  const taken = new Set<number>()
  const ordered = [...items].sort((a, b) => a.rank - b.rank || (a.key < b.key ? -1 : 1))
  const waiting: string[] = []
  for (const item of ordered) {
    if (Number.isInteger(item.rank) && item.rank >= 0 && item.rank < slots && !taken.has(item.rank)) {
      out.set(item.key, item.rank)
      taken.add(item.rank)
    } else {
      waiting.push(item.key)
    }
  }
  for (const key of waiting) {
    let slot = 0
    while (slot < slots && taken.has(slot)) slot++
    if (slot < slots) {
      out.set(key, slot)
      taken.add(slot)
    } else {
      out.set(key, -1)
    }
  }
  return out
}
