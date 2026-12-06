import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  WALLPAPER_PRESETS,
  defaultWallpaperSettings,
  findPreset,
  fitWithin,
  illustratedMonthly,
  normalizeWallpaperSettings,
  resolveWallpaper,
  seasonOf,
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

describe('мальовані сезонні обої', () => {
  const patterned = WALLPAPER_PRESETS.filter((p) => p.pattern)

  it('ідентифікатори обоїв не повторюються', () => {
    const ids = WALLPAPER_PRESETS.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('кожен візерунок має файл у збірці, без вбудованих стилів і зовнішніх адрес', () => {
    expect(patterned.length).toBeGreaterThan(0)
    for (const preset of patterned) {
      const file = new URL(`../../public/wallpapers/${preset.pattern}.svg`, import.meta.url)
      expect(existsSync(file), preset.id).toBe(true)
      const svg = readFileSync(file, 'utf8')
      // Content-Security-Policy не дозволяє ні стилів усередині файлу, ні сторонніх джерел.
      expect(svg).not.toMatch(/style=|<style|<script|href=|url\(/)
      expect(svg.match(/https?:\/\/[^"\s]+/g)).toEqual(['http://www.w3.org/2000/svg'])
    }
  })

  it('кожна пора року має світлий і нічний варіант', () => {
    for (const season of ['winter', 'spring', 'summer', 'autumn']) {
      const variants = patterned.filter((p) => p.season === season)
      expect(variants.map((p) => p.light).sort(), season).toEqual([false, true])
    }
  })

  it('місяці діляться на пори року', () => {
    expect([12, 1, 2].map(seasonOf)).toEqual(['winter', 'winter', 'winter'])
    expect([3, 4, 5].map(seasonOf)).toEqual(['spring', 'spring', 'spring'])
    expect([6, 7, 8].map(seasonOf)).toEqual(['summer', 'summer', 'summer'])
    expect([9, 10, 11].map(seasonOf)).toEqual(['autumn', 'autumn', 'autumn'])
    expect(() => seasonOf(13)).toThrow(RangeError)
  })

  it('заповнення місяців малюнками: світлі або нічні за порою року', () => {
    const light = illustratedMonthly(false)
    expect(light).toHaveLength(12)
    expect(light.map((ref) => ref?.id)).toEqual([
      'deer', 'deer', 'flowers', 'flowers', 'flowers', 'reef', 'reef', 'reef', 'leaves', 'leaves', 'leaves', 'deer',
    ])
    const dark = illustratedMonthly(true)
    for (const [i, ref] of dark.entries()) {
      const found = findPreset(ref!.id)!
      expect(found.light).toBe(false)
      expect(found.season).toBe(seasonOf(i + 1))
    }
  })

  it('налаштування з мальованими обоями зберігаються як є', () => {
    const settings: WallpaperSettings = { mode: 'monthly', single: preset('reef-night'), monthly: illustratedMonthly(true), dim: 10 }
    expect(normalizeWallpaperSettings(JSON.parse(JSON.stringify(settings)))).toEqual(settings)
  })
})
