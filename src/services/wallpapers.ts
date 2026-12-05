import { db, setLocal } from '../db/db'
import { unusedPhotoIds, type WallpaperSettings } from '../lib/wallpaper'
import { prepareWallpaperPhoto } from './image'

export async function saveWallpaperSettings(settings: WallpaperSettings): Promise<void> {
  await db.transaction('rw', db.local, db.wallpapers, async () => {
    await setLocal('wallpaper', settings)
    const stored = (await db.wallpapers.toCollection().primaryKeys()) as string[]
    const unused = unusedPhotoIds(settings, stored)
    if (unused.length) await db.wallpapers.bulkDelete(unused)
  })
}

/** Зберігає фото з галереї й повертає його ідентифікатор. */
export async function addWallpaperPhoto(file: Blob): Promise<string> {
  const { blob, width, height } = await prepareWallpaperPhoto(file)
  const id = crypto.randomUUID()
  await db.wallpapers.add({ id, blob, width, height, createdAt: new Date().toISOString() })
  return id
}
