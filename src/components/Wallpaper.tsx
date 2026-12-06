import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { useSettings } from '../app/settings'
import { useViewMonth } from '../app/viewMonth'
import { db } from '../db/db'
import { PATTERN_TILE, findPreset, resolveWallpaper, type WallpaperPattern, type WallpaperRef } from '../lib/wallpaper'

/** Адреса `blob:` для фото з IndexedDB; звільняється, коли фото більше не показується. */
export function usePhotoUrl(id: string | undefined): string | undefined {
  const photo = useLiveQuery(() => (id ? db.wallpapers.get(id) : undefined), [id])
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!photo) return setUrl(undefined)
    const next = URL.createObjectURL(photo.blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [photo])
  return url
}

/** Файл візерунка лежить у збірці поруч із застосунком: мережа для нього не потрібна. */
const patternUrl = (pattern: WallpaperPattern) => `url("${import.meta.env.BASE_URL}wallpapers/${pattern}.svg")`

interface WallpaperLook {
  /** Градієнт або фото. */
  style: CSSProperties
  /** Мальований візерунок поверх градієнта: значення CSS `background-image`. */
  pattern?: string
}

export function useWallpaperLook(ref: WallpaperRef | null): WallpaperLook | undefined {
  const url = usePhotoUrl(ref?.type === 'photo' ? ref.id : undefined)
  return useMemo(() => {
    if (!ref) return undefined
    if (ref.type === 'preset') {
      const preset = findPreset(ref.id)
      if (!preset) return undefined
      return { style: { background: preset.css }, pattern: preset.pattern && patternUrl(preset.pattern) }
    }
    return url ? { style: { backgroundImage: `url("${url}")` } } : undefined
  }, [ref, url])
}

/** Тло всього застосунку: обої місяця, відкритого на екрані, і шар приглушення. */
export function WallpaperLayer() {
  const { wallpaper } = useSettings()
  const { wallpaperMonth } = useViewMonth()
  const ref = resolveWallpaper(wallpaper, wallpaperMonth)
  const look = useWallpaperLook(ref)

  useEffect(() => {
    document.documentElement.classList.toggle('has-wallpaper', Boolean(look))
  }, [look])

  if (!look) return null
  return (
    <div className="wallpaper" aria-hidden="true">
      <div className="wallpaper-image" style={look.style} />
      {look.pattern && (
        <div
          className="wallpaper-pattern"
          style={{ backgroundImage: look.pattern, backgroundSize: `${PATTERN_TILE.width}px ${PATTERN_TILE.height}px` }}
        />
      )}
      <div className="wallpaper-veil" style={{ opacity: wallpaper.dim / 100 }} />
    </div>
  )
}

/** Мініатюра обоїв у списку вибору. */
export function WallpaperThumb({ value }: { value: WallpaperRef | null }) {
  const look = useWallpaperLook(value)
  return (
    <span className={`thumb${look ? '' : ' thumb-empty'}`} style={look?.style}>
      {look?.pattern && <span className="thumb-pattern" style={{ backgroundImage: look.pattern }} />}
    </span>
  )
}
