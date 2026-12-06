// Генерує PNG-іконки з scripts/icon.svg через вбудований Chromium (Playwright).
// Запуск: npm run icons. Результат комітиться в public/icons.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const svg = readFileSync(new URL('./icon.svg', import.meta.url), 'utf8')
const out = new URL('../public/icons/', import.meta.url)
mkdirSync(out, { recursive: true })

// Звичайна іконка: малюнок на весь квадрат. Maskable: малюнок у безпечній зоні (80%).
const targets = [
  { file: 'icon-192.png', size: 192, scale: 1 },
  { file: 'icon-512.png', size: 512, scale: 1 },
  { file: 'apple-touch-icon.png', size: 180, scale: 1 },
  { file: 'maskable-512.png', size: 512, scale: 0.78 },
]

const browser = await chromium.launch()
const page = await browser.newPage({ deviceScaleFactor: 1 })
for (const { file, size, scale } of targets) {
  await page.setViewportSize({ width: size, height: size })
  const body = svg.replace('scale(var(--s, 1))', `scale(${scale})`)
  await page.setContent(
    `<html><body style="margin:0">${body.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`,
  )
  writeFileSync(new URL(file, out), await page.screenshot({ type: 'png', omitBackground: false }))
}
await browser.close()

const favicon = svg.replace('scale(var(--s, 1))', 'scale(1)').replace('<rect width="512" height="512"', '<rect width="512" height="512" rx="112"')
writeFileSync(new URL('../public/favicon.svg', import.meta.url), favicon)
console.log('icons written')
