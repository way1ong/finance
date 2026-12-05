import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../app/i18n'
import { useSettings } from '../app/settings'
import { useViewMonth } from '../app/viewMonth'
import { db } from '../db/db'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { Segmented } from '../components/Segmented'
import { WallpaperThumb } from '../components/Wallpaper'
import { Icon } from '../components/Icon'
import { monthKeyOf } from '../lib/month'
import {
  DIM_MAX,
  DIM_MIN,
  WALLPAPER_PRESETS,
  clampDim,
  seasonalMonthly,
  type WallpaperMode,
  type WallpaperRef,
  type WallpaperSettings,
} from '../lib/wallpaper'
import { addWallpaperPhoto } from '../services/wallpapers'

const sameRef = (a: WallpaperRef | null, b: WallpaperRef | null) =>
  a === b || (a !== null && b !== null && a.type === b.type && a.id === b.id)

function capitalize(s: string) {
  return s.charAt(0).toLocaleUpperCase() + s.slice(1)
}

export function monthNames(locale: string): string[] {
  const fmt = new Intl.DateTimeFormat(locale, { month: 'long' })
  return Array.from({ length: 12 }, (_, i) => capitalize(fmt.format(new Date(2026, i, 1))))
}

export function WallpaperScreen() {
  const { t, locale } = useI18n()
  const { wallpaper, setWallpaper } = useSettings()
  const { setMonth } = useViewMonth()
  const [editing, setEditing] = useState<number | null>(null)
  const names = monthNames(locale)

  // Перегляд обоїв місяця, який зараз редагується; після виходу — знову поточний місяць.
  useEffect(() => {
    const now = new Date()
    setMonth(monthKeyOf(editing === null ? now : new Date(now.getFullYear(), editing, 1)))
  }, [editing, setMonth])
  useEffect(() => () => setMonth(monthKeyOf(new Date())), [setMonth])

  const update = (patch: Partial<WallpaperSettings>) => setWallpaper({ ...wallpaper, ...patch })

  const setMode = (mode: WallpaperMode) => {
    setEditing(null)
    if (mode === 'single' && !wallpaper.single) {
      const current = wallpaper.monthly[new Date().getMonth()] ?? { type: 'preset', id: 'sand' }
      return update({ mode, single: current })
    }
    return update({ mode })
  }

  return (
    <Page title={t('wallpaper.title')} back="more">
      <section className="section">
        <Segmented<WallpaperMode>
          label={t('wallpaper.mode')}
          value={wallpaper.mode}
          onChange={(m) => void setMode(m)}
          options={[
            { value: 'none', label: t('wallpaper.modeNone') },
            { value: 'single', label: t('wallpaper.modeSingle') },
            { value: 'monthly', label: t('wallpaper.modeMonthly') },
          ]}
        />
      </section>

      {wallpaper.mode === 'single' && (
        <section className="section">
          <h2 className="section-title">{t('wallpaper.choose')}</h2>
          <WallpaperPicker value={wallpaper.single} allowNone={false} onPick={(ref) => void update({ single: ref })} />
        </section>
      )}

      {wallpaper.mode === 'monthly' && editing === null && (
        <Section title={t('wallpaper.months')} hint={t('wallpaper.monthHint')}>
          {names.map((name, i) => (
            <ListRow
              key={name}
              label={
                <span className="month-row">
                  <WallpaperThumb value={wallpaper.monthly[i] ?? null} />
                  {name}
                </span>
              }
              chevron
              onClick={() => setEditing(i)}
            />
          ))}
          <ListRow label={t('wallpaper.fillSeasonal')} onClick={() => void update({ monthly: seasonalMonthly() })} />
        </Section>
      )}

      {wallpaper.mode === 'monthly' && editing !== null && (
        <section className="section">
          <div className="section-title-row">
            <h2 className="section-title">{names[editing]}</h2>
            <button type="button" className="button button-small" onClick={() => setEditing(null)}>
              {t('common.done')}
            </button>
          </div>
          <WallpaperPicker
            value={wallpaper.monthly[editing] ?? null}
            allowNone
            onPick={(ref) => {
              const monthly = [...wallpaper.monthly]
              monthly[editing] = ref
              void update({ monthly })
            }}
          />
        </section>
      )}

      {wallpaper.mode !== 'none' && (
        <Section hint={t('wallpaper.localHint')}>
          <label className="slider-row">
            <span>{t('wallpaper.dim')}</span>
            <input
              type="range"
              min={DIM_MIN}
              max={DIM_MAX}
              step={5}
              value={wallpaper.dim}
              onChange={(e) => void update({ dim: clampDim(Number(e.target.value)) })}
            />
            <output>{wallpaper.dim}%</output>
          </label>
        </Section>
      )}
    </Page>
  )
}

interface PickerProps {
  value: WallpaperRef | null
  allowNone: boolean
  onPick: (ref: WallpaperRef | null) => void
}

function WallpaperPicker({ value, allowNone, onPick }: PickerProps) {
  const { t } = useI18n()
  const fileInput = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const photoIds = useLiveQuery(() => db.wallpapers.orderBy('id').primaryKeys(), []) as string[] | undefined

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setError(false)
    try {
      const id = await addWallpaperPhoto(file)
      onPick({ type: 'photo', id })
    } catch {
      setError(true)
    } finally {
      setBusy(false)
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  const tiles: { key: string; ref: WallpaperRef | null; label: string }[] = [
    ...(allowNone ? [{ key: 'none', ref: null, label: t('wallpaper.none') }] : []),
    ...(photoIds ?? []).map((id) => ({ key: id, ref: { type: 'photo' as const, id }, label: t('wallpaper.photo') })),
    ...WALLPAPER_PRESETS.map((p) => ({
      key: p.id,
      ref: { type: 'preset' as const, id: p.id },
      label: t(`wallpaper.preset.${p.id}` as Parameters<typeof t>[0]),
    })),
  ]

  return (
    <>
      <div className="wallpaper-grid">
        <button type="button" className="tile tile-add" onClick={() => fileInput.current?.click()} disabled={busy}>
          <span className="thumb thumb-add">
            <Icon name="photo" size={28} />
          </span>
          <span className="tile-label">{busy ? '…' : t('wallpaper.addPhoto')}</span>
        </button>
        {tiles.map((tile) => (
          <button
            key={tile.key}
            type="button"
            className={`tile${sameRef(tile.ref, value) ? ' selected' : ''}`}
            aria-pressed={sameRef(tile.ref, value)}
            onClick={() => onPick(tile.ref)}
          >
            <WallpaperThumb value={tile.ref} />
            <span className="tile-label">{tile.label}</span>
          </button>
        ))}
      </div>
      {error && <p className="error">{t('wallpaper.photoError')}</p>}
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => void onFile(e.target.files?.[0])}
      />
    </>
  )
}
