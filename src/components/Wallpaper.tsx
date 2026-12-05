import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { useSettings } from '../app/settings'
import { useViewMonth } from '../app/viewMonth'
import { db } from '../db/db'
import { parseMonthKey } from '../lib/month'
import { findPreset, resolveWallpaper, type WallpaperRef } from '../lib/wallpaper'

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

export function useWallpaperStyle(ref: WallpaperRef | null): CSSProperties | undefined {
  const url = usePhotoUrl(ref?.type === 'photo' ? ref.id : undefined)
  return useMemo(() => {
    if (!ref) return undefined
    if (ref.type === 'preset') {
      const preset = findPreset(ref.id)
      return preset ? { background: preset.css } : undefined
    }
    return url ? { backgroundImage: `url("${url}")` } : undefined
  }, [ref, url])
}

/** Тло всього застосунку: обої місяця, відкритого на екрані, і шар приглушення. */
export function WallpaperLayer() {
  const { wallpaper } = useSettings()
  const { month } = useViewMonth()
  const ref = resolveWallpaper(wallpaper, parseMonthKey(month).month)
  const style = useWallpaperStyle(ref)

  useEffect(() => {
    document.documentElement.classList.toggle('has-wallpaper', Boolean(style))
  }, [style])

  if (!style) return null
  return (
    <div className="wallpaper" aria-hidden="true">
      <div className="wallpaper-image" style={style} />
      <div className="wallpaper-veil" style={{ opacity: wallpaper.dim / 100 }} />
    </div>
  )
}

/** Мініатюра обоїв у списку вибору. */
export function WallpaperThumb({ value }: { value: WallpaperRef | null }) {
  const style = useWallpaperStyle(value)
  return <span className={`thumb${style ? '' : ' thumb-empty'}`} style={style} />
}
