import { useLiveQuery } from 'dexie-react-hooks'
import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { db, setLocal } from '../db/db'
import { isLanguage, pickLanguage, type Language } from '../lib/language'
import { normalizeWallpaperSettings, type WallpaperSettings } from '../lib/wallpaper'
import { saveWallpaperSettings } from '../services/wallpapers'
import { I18nProvider } from './i18n'

interface Settings {
  language: Language
  /** Чи мову вибрано вручну, а не взято з телефона. */
  languageChosen: boolean
  wallpaper: WallpaperSettings
  setLanguage: (lang: Language) => Promise<void>
  setWallpaper: (settings: WallpaperSettings) => Promise<void>
}

const SettingsContext = createContext<Settings | null>(null)

const setLanguage = (lang: Language) => setLocal('language', lang)

/** Читає локальні налаштування з IndexedDB і стежить за їх змінами. */
export function SettingsProvider({ children }: { children: ReactNode }) {
  const rows = useLiveQuery(() => db.local.bulkGet(['language', 'wallpaper']), [])

  const storedLang = rows?.[0]?.value
  const language: Language = isLanguage(storedLang) ? storedLang : pickLanguage(navigator.languages)

  useEffect(() => {
    document.documentElement.lang = language
  }, [language])

  if (!rows) return null

  const value: Settings = {
    language,
    languageChosen: isLanguage(storedLang),
    wallpaper: normalizeWallpaperSettings(rows[1]?.value),
    setLanguage,
    setWallpaper: saveWallpaperSettings,
  }

  return (
    <SettingsContext.Provider value={value}>
      <I18nProvider lang={language}>{children}</I18nProvider>
    </SettingsContext.Provider>
  )
}

export function useSettings(): Settings {
  const ctx = useContext(SettingsContext)
  if (!ctx) throw new Error('useSettings outside SettingsProvider')
  return ctx
}
