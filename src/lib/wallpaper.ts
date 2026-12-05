/**
 * Обої застосунку: без обоїв, одні для всіх місяців або окремі для кожного
 * з 12 місяців року. Налаштування локальне й у файл експорту не потрапляє.
 */

export type WallpaperRef =
  | { type: 'preset'; id: string }
  /** Власне фото: `id` — ключ у таблиці `wallpapers` IndexedDB. */
  | { type: 'photo'; id: string }

export type WallpaperMode = 'none' | 'single' | 'monthly'

export interface WallpaperSettings {
  mode: WallpaperMode
  single: WallpaperRef | null
  /** Рівно 12 елементів: індекс 0 — січень, 11 — грудень. */
  monthly: (WallpaperRef | null)[]
  /** Приглушення тла у відсотках, 0–80: шар кольору теми поверх обоїв. */
  dim: number
}

export const DIM_MIN = 0
export const DIM_MAX = 80

/** Мальований візерунок: файл `public/wallpapers/<назва>.svg`, що входить у збірку. */
export type WallpaperPattern = 'leaves' | 'flowers' | 'reef' | 'deer'

export type Season = 'winter' | 'spring' | 'summer' | 'autumn'

/** Розмір плитки візерунка на екрані, у пікселях CSS. На телефоні вона вміщується цілою, без повторів. */
export const PATTERN_TILE = { width: 448, height: 896 } as const

/** Вбудовані обої. `month` — місяць (1–12), для якого вони підставляються за замовчуванням. */
export interface WallpaperPreset {
  id: string
  /** Значення CSS `background`: лише градієнти, без файлів і мережі. */
  css: string
  /** Чи світле тло. Мальовані обої мають світлий і нічний варіанти. */
  light: boolean
  month?: number
  /** Візерунок поверх градієнта. */
  pattern?: WallpaperPattern
  /** Пора року мальованих обоїв: за нею вони розкладаються по місяцях. */
  season?: Season
}

export const WALLPAPER_PRESETS: readonly WallpaperPreset[] = [
  // Мальовані сезонні: сніг, ялинки й олені; квіти; мушлі, рибки й морські мешканці; листя й дерева.
  { id: 'deer', season: 'winter', pattern: 'deer', light: true, css: 'radial-gradient(90% 50% at 20% 0%, #f5f9ff 0%, rgba(245,249,255,0) 70%), linear-gradient(180deg, #e6f0ff 0%, #cfe0f7 55%, #b4cdee 100%)' },
  { id: 'flowers', season: 'spring', pattern: 'flowers', light: true, css: 'linear-gradient(170deg, #e4f6e8 0%, #f6eef0 55%, #fbdbe9 100%)' },
  { id: 'reef', season: 'summer', pattern: 'reef', light: true, css: 'radial-gradient(100% 50% at 70% 0%, #ecfbfd 0%, rgba(236,251,253,0) 70%), linear-gradient(180deg, #d9f5fa 0%, #b5e6f0 55%, #8fd3e3 100%)' },
  { id: 'leaves', season: 'autumn', pattern: 'leaves', light: true, css: 'linear-gradient(170deg, #fff4e0 0%, #fde3bd 55%, #f8cf9a 100%)' },
  { id: 'deer-night', season: 'winter', pattern: 'deer', light: false, css: 'radial-gradient(80% 45% at 80% 8%, #34558a 0%, rgba(52,85,138,0) 70%), linear-gradient(180deg, #1b2f52 0%, #12213d 60%, #0c1830 100%)' },
  { id: 'flowers-night', season: 'spring', pattern: 'flowers', light: false, css: 'radial-gradient(90% 50% at 15% 5%, #2f5a4a 0%, rgba(47,90,74,0) 70%), linear-gradient(170deg, #1f3a34 0%, #2a2d45 60%, #3a2748 100%)' },
  { id: 'reef-night', season: 'summer', pattern: 'reef', light: false, css: 'radial-gradient(100% 50% at 70% 0%, #1a86a0 0%, rgba(26,134,160,0) 70%), linear-gradient(180deg, #0f5c75 0%, #0b4560 55%, #082f48 100%)' },
  { id: 'leaves-night', season: 'autumn', pattern: 'leaves', light: false, css: 'radial-gradient(90% 50% at 80% 10%, #7a3a1c 0%, rgba(122,58,28,0) 70%), linear-gradient(170deg, #4a2418 0%, #3a1c14 55%, #2a1410 100%)' },
  // Кольорові: по одному на місяць і два нейтральні.
  { id: 'frost', month: 1, light: true, css: 'radial-gradient(120% 80% at 20% 0%, #ffffff 0%, rgba(255,255,255,0) 60%), linear-gradient(160deg, #dbeafe 0%, #bfdbfe 45%, #e0e7ff 100%)' },
  { id: 'snow', month: 2, light: true, css: 'radial-gradient(90% 60% at 80% 10%, #f8fafc 0%, rgba(248,250,252,0) 70%), linear-gradient(180deg, #e2e8f0 0%, #cbd5e1 55%, #94a3b8 100%)' },
  { id: 'thaw', month: 3, light: true, css: 'radial-gradient(100% 70% at 0% 100%, #bbf7d0 0%, rgba(187,247,208,0) 65%), linear-gradient(170deg, #e0f2fe 0%, #ecfccb 100%)' },
  { id: 'blossom', month: 4, light: true, css: 'radial-gradient(80% 60% at 85% 15%, #fce7f3 0%, rgba(252,231,243,0) 70%), radial-gradient(90% 70% at 10% 90%, #fbcfe8 0%, rgba(251,207,232,0) 70%), linear-gradient(180deg, #fdf2f8 0%, #f5f3ff 100%)' },
  { id: 'meadow', month: 5, light: true, css: 'radial-gradient(120% 60% at 50% 110%, #86efac 0%, rgba(134,239,172,0) 70%), linear-gradient(180deg, #e0f2fe 0%, #dcfce7 100%)' },
  { id: 'sea', month: 6, light: false, css: 'radial-gradient(100% 60% at 70% 0%, #67e8f9 0%, rgba(103,232,249,0) 70%), linear-gradient(180deg, #0e7490 0%, #155e75 50%, #164e63 100%)' },
  { id: 'sun', month: 7, light: true, css: 'radial-gradient(70% 45% at 75% 12%, #fef08a 0%, rgba(254,240,138,0) 70%), linear-gradient(180deg, #fde68a 0%, #fdba74 60%, #fb923c 100%)' },
  { id: 'wheat', month: 8, light: true, css: 'radial-gradient(110% 60% at 50% 120%, #facc15 0%, rgba(250,204,21,0) 70%), linear-gradient(180deg, #bae6fd 0%, #fef3c7 60%, #fde68a 100%)' },
  { id: 'harvest', month: 9, light: true, css: 'radial-gradient(90% 60% at 15% 10%, #fed7aa 0%, rgba(254,215,170,0) 70%), linear-gradient(170deg, #fef3c7 0%, #fdba74 100%)' },
  { id: 'maple', month: 10, light: false, css: 'radial-gradient(80% 60% at 80% 20%, #f97316 0%, rgba(249,115,22,0) 70%), linear-gradient(165deg, #9a3412 0%, #7c2d12 55%, #431407 100%)' },
  { id: 'fog', month: 11, light: false, css: 'radial-gradient(120% 70% at 50% 0%, #94a3b8 0%, rgba(148,163,184,0) 70%), linear-gradient(180deg, #475569 0%, #334155 60%, #1e293b 100%)' },
  { id: 'pine', month: 12, light: false, css: 'radial-gradient(60% 40% at 80% 12%, rgba(254,240,138,0.55) 0%, rgba(254,240,138,0) 70%), linear-gradient(180deg, #14532d 0%, #052e16 70%, #022c22 100%)' },
  { id: 'night', light: false, css: 'radial-gradient(70% 50% at 20% 10%, #4338ca 0%, rgba(67,56,202,0) 70%), linear-gradient(180deg, #1e1b4b 0%, #0f172a 100%)' },
  { id: 'sand', light: true, css: 'linear-gradient(170deg, #fafaf9 0%, #f5f5f4 40%, #e7e5e4 100%)' },
]

export function findPreset(id: string): WallpaperPreset | undefined {
  return WALLPAPER_PRESETS.find((p) => p.id === id)
}

/** Сезонні обої для кожного місяця: січень — «Мороз», … грудень — «Ялинки». */
export function seasonalMonthly(): (WallpaperRef | null)[] {
  return Array.from({ length: 12 }, (_, i) => {
    const preset = WALLPAPER_PRESETS.find((p) => p.month === i + 1)
    return { type: 'preset', id: preset ? preset.id : 'sand' }
  })
}

/** Пора року місяця (1–12): зима — грудень, січень, лютий. */
export function seasonOf(month: number): Season {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`month must be 1..12, got ${month}`)
  }
  if (month === 12 || month <= 2) return 'winter'
  if (month <= 5) return 'spring'
  if (month <= 8) return 'summer'
  return 'autumn'
}

/** Мальовані сезонні обої для кожного місяця; `dark` вибирає нічні варіанти. */
export function illustratedMonthly(dark: boolean): (WallpaperRef | null)[] {
  return Array.from({ length: 12 }, (_, i) => {
    const season = seasonOf(i + 1)
    const preset = WALLPAPER_PRESETS.find((p) => p.pattern && p.season === season && p.light === !dark)
    return preset ? { type: 'preset', id: preset.id } : null
  })
}

export function defaultWallpaperSettings(): WallpaperSettings {
  return { mode: 'none', single: null, monthly: seasonalMonthly(), dim: 20 }
}

/**
 * Приводить збережене значення до правильного вигляду: старі або пошкоджені
 * налаштування не ламають застосунок.
 */
export function normalizeWallpaperSettings(value: unknown): WallpaperSettings {
  const base = defaultWallpaperSettings()
  if (!value || typeof value !== 'object') return base
  const v = value as Partial<WallpaperSettings>
  const mode: WallpaperMode = v.mode === 'single' || v.mode === 'monthly' ? v.mode : 'none'
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const ref = Array.isArray(v.monthly) ? v.monthly[i] : undefined
    return isRef(ref) ? ref : ref === null ? null : base.monthly[i]!
  })
  const dim = typeof v.dim === 'number' && Number.isFinite(v.dim) ? clampDim(v.dim) : base.dim
  return { mode, single: isRef(v.single) ? v.single : null, monthly, dim }
}

function isRef(value: unknown): value is WallpaperRef {
  if (!value || typeof value !== 'object') return false
  const r = value as { type?: unknown; id?: unknown }
  return (r.type === 'preset' || r.type === 'photo') && typeof r.id === 'string' && r.id.length > 0
}

export function clampDim(value: number): number {
  return Math.round(Math.min(DIM_MAX, Math.max(DIM_MIN, value)))
}

/**
 * Обої для місяця. `month` — номер місяця 1–12 (місяць, відкритий на екрані).
 * Повертає `null`, якщо тло звичайне.
 */
export function resolveWallpaper(settings: WallpaperSettings, month: number): WallpaperRef | null {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`month must be 1..12, got ${month}`)
  }
  switch (settings.mode) {
    case 'none':
      return null
    case 'single':
      return settings.single
    case 'monthly':
      return settings.monthly[month - 1] ?? null
  }
}

/** Ідентифікатори фото, на які посилаються налаштування. */
export function referencedPhotoIds(settings: WallpaperSettings): Set<string> {
  const ids = new Set<string>()
  for (const ref of [settings.single, ...settings.monthly]) {
    if (ref?.type === 'photo') ids.add(ref.id)
  }
  return ids
}

/**
 * Фото, які більше ніде не вибрані й можуть бути видалені зі сховища.
 * Фото зберігаються, навіть коли вибрано режим «без обоїв»: користувач
 * може повернутися до них.
 */
export function unusedPhotoIds(settings: WallpaperSettings, storedIds: readonly string[]): string[] {
  const used = referencedPhotoIds(settings)
  return storedIds.filter((id) => !used.has(id))
}

/** Розміри для зменшення фото: довша сторона не більша за `max`, пропорції зберігаються. */
export function fitWithin(width: number, height: number, max = 1600): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 }
  const scale = Math.min(1, max / Math.max(width, height))
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}
