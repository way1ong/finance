import { fitWithin } from '../lib/wallpaper'

export interface PreparedImage {
  blob: Blob
  width: number
  height: number
}

/**
 * Зменшує фото з галереї до 1600 пікселів по довшій стороні й стискає в JPEG.
 * Орієнтацію з EXIF браузер застосовує сам при малюванні `<img>`.
 */
export async function prepareWallpaperPhoto(file: Blob, max = 1600): Promise<PreparedImage> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    await img.decode()
    const { width, height } = fitWithin(img.naturalWidth, img.naturalHeight, max)
    if (!width || !height) throw new Error('empty image')
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no canvas')
    ctx.drawImage(img, 0, 0, width, height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
    if (!blob) throw new Error('encode failed')
    return { blob, width, height }
  } finally {
    URL.revokeObjectURL(url)
  }
}
