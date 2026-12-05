import { describe, expect, it } from 'vitest'
import {
  WALLPAPER_PRESETS,
  defaultWallpaperSettings,
  fitWithin,
  normalizeWallpaperSettings,
  resolveWallpaper,
  seasonalMonthly,
  unusedPhotoIds,
  type WallpaperSettings,
} from './wallpaper'

const photo = (id: string) => ({ type: 'photo' as const, id })
const preset = (id: string) => ({ type: 'preset' as const, id })

describe('resolveWallpaper', () => {
  it('без обоїв повертає null для будь-якого місяця', () => {
    const s = defaultWallpaperSettings()
    for (let m = 1; m <= 12; m++) expect(resolveWallpaper(s, m)).toBeNull()
  })

  it('одні обої діють для всіх місяців', () => {
    const s: WallpaperSettings = { ...defaultWallpaperSettings(), mode: 'single', single: photo('p1') }
    expect(resolveWallpaper(s, 1)).toEqual(photo('p1'))
    expect(resolveWallpaper(s, 12)).toEqual(photo('p1'))
  })

  it('окремі обої для кожного місяця', () => {
    const monthly = seasonalMonthly()
    monthly[2] = photo('march')
    monthly[7] = null
    const s: WallpaperSettings = { ...defaultWallpaperSettings(), mode: 'monthly', monthly }
    expect(resolveWallpaper(s, 3)).toEqual(photo('march'))
    expect(resolveWallpaper(s, 8)).toBeNull()
    expect(resolveWallpaper(s, 1)).toEqual(preset('frost'))
    expect(resolveWallpaper(s, 12)).toEqual(preset('pine'))
  })

  it('відхиляє неправильний номер місяця', () => {
    expect(() => resolveWallpaper(defaultWallpaperSettings(), 0)).toThrow(RangeError)
    expect(() => resolveWallpaper(defaultWallpaperSettings(), 13)).toThrow(RangeError)
  })
})

describe('seasonalMonthly', () => {
  it('дає 12 різних вбудованих обоїв', () => {
    const list = seasonalMonthly()
    expect(list).toHaveLength(12)
    expect(new Set(list.map((r) => r?.id)).size).toBe(12)
    const ids = new Set(WALLPAPER_PRESETS.map((p) => p.id))
    for (const r of list) expect(ids.has(r?.id ?? "")).toBe(true)
  })
})

describe('normalizeWallpaperSettings', () => {
  it('порожнє або пошкоджене значення дає типові налаштування', () => {
    expect(normalizeWallpaperSettings(undefined)).toEqual(defaultWallpaperSettings())
    expect(normalizeWallpaperSettings('x')).toEqual(defaultWallpaperSettings())
  })

  it('доповнює короткий список місяців і обмежує затемнення', () => {
    const s = normalizeWallpaperSettings({ mode: 'monthly', monthly: [photo('a'), null], dim: 500 })
    expect(s.mode).toBe('monthly')
    expect(s.monthly).toHaveLength(12)
    expect(s.monthly[0]).toEqual(photo('a'))
    expect(s.monthly[1]).toBeNull()
    expect(s.monthly[2]).toEqual(preset('thaw'))
    expect(s.dim).toBe(80)
  })

  it('відкидає невідомий режим і неправильні посилання', () => {
    const s = normalizeWallpaperSettings({ mode: 'weird', single: { type: 'url', id: 'http://x' } })
    expect(s.mode).toBe('none')
    expect(s.single).toBeNull()
  })
})

describe('unusedPhotoIds', () => {
  it('лишає фото, вибрані хоч в одному місці, навіть у режимі без обоїв', () => {
    const monthly = seasonalMonthly()
    monthly[0] = photo('jan')
    const s: WallpaperSettings = { mode: 'none', single: photo('one'), monthly, dim: 0 }
    expect(unusedPhotoIds(s, ['jan', 'one', 'old', 'older'])).toEqual(['old', 'older'])
  })
})

describe('fitWithin', () => {
  it('зменшує довшу сторону до межі', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1600, height: 1200 })
    expect(fitWithin(3000, 4000)).toEqual({ width: 1200, height: 1600 })
  })

  it('не збільшує малі фото', () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 })
  })

  it('нульові розміри не ламають розрахунок', () => {
    expect(fitWithin(0, 100)).toEqual({ width: 0, height: 0 })
  })
})
