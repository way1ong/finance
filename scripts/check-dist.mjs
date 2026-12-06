// Перевірка готової збірки (dist/) і налаштувань розгортання. Запускається наприкінці `npm run build`,
// тож Cloudflare не викладе збірку, яка цю перевірку не пройшла. Стереже те, чого не бачать тести коду:
// жодних сторонніх адрес, незмінну адресу застосунку, роботу без мережі, заголовки відповіді.
import { existsSync, readFileSync, readdirSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const exists = (path) => existsSync(new URL(path, root))

const problems = []
const check = (ok, message) => {
  if (!ok) problems.push(message)
}

/** JSON з коментарями: прибирає `//` і `/* *\/` поза рядками. */
function parseJsonc(text) {
  let out = ''
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      out += ch
      if (ch === '\\') out += text[++i]
      else if (ch === '"') inString = false
    } else if (ch === '"') {
      inString = true
      out += ch
    } else if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
    } else if (ch === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2) + 1
    } else {
      out += ch
    }
  }
  return JSON.parse(out)
}

/** Файл _headers: шлях → { заголовок: значення }. */
function parseHeaders(text) {
  const rules = new Map()
  let current = null
  for (const raw of text.split('\n')) {
    if (!raw.trim() || raw.trimStart().startsWith('#')) continue
    if (!/^\s/.test(raw)) {
      current = {}
      rules.set(raw.trim(), current)
    } else if (current) {
      const at = raw.indexOf(':')
      current[raw.slice(0, at).trim().toLowerCase()] = raw.slice(at + 1).trim()
    }
  }
  return rules
}

if (!exists('dist/index.html')) {
  console.error('check-dist: немає dist/index.html — спершу зберіть застосунок (npm run build).')
  process.exit(1)
}

// 1. Сторінка: політика безпеки, маніфест, жодних сторонніх адрес і вбудованих скриптів.
const html = read('dist/index.html')
const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1]
check(csp, 'index.html: немає Content-Security-Policy')
if (csp) {
  const directives = new Map(csp.split(';').map((part) => part.trim().split(/\s+/)).map(([name, ...sources]) => [name, sources]))
  for (const name of ['default-src', 'script-src', 'style-src', 'img-src', 'font-src', 'connect-src', 'worker-src', 'manifest-src']) {
    const sources = directives.get(name)
    check(sources, `CSP: немає ${name}`)
    const allowed = name === 'img-src' ? ["'self'", 'blob:'] : ["'self'"]
    check(sources?.every((source) => allowed.includes(source)), `CSP: ${name} дозволяє щось, крім власної адреси (${sources?.join(' ')})`)
  }
  check(directives.get('object-src')?.join(' ') === "'none'", "CSP: object-src має бути 'none'")
  check(directives.get('base-uri')?.join(' ') === "'self'", "CSP: base-uri має бути 'self'")
}
check(/<link rel="manifest" href="\/manifest\.webmanifest"/.test(html), 'index.html: немає посилання на маніфест — застосунок не встановиться')
for (const [, , address] of html.matchAll(/\s(src|href)="([^"]*)"/g)) {
  check(address.startsWith('/') && !address.startsWith('//'), `index.html: адреса поза застосунком — ${address}`)
}
for (const [tag] of html.matchAll(/<script\b[^>]*>/g)) {
  check(/\ssrc="/.test(tag), `index.html: вбудований скрипт (CSP його заблокує) — ${tag}`)
}

// 2. Стилі: жодних завантажень з інших адрес.
const assets = readdirSync(new URL('dist/assets/', root))
for (const name of assets.filter((file) => file.endsWith('.css'))) {
  const css = read(`dist/assets/${name}`)
  check(!/@import/.test(css), `${name}: @import`)
  check(!/url\(\s*["']?(https?:)?\/\//.test(css), `${name}: url() з іншої адреси`)
}

// 3. Маніфест: адреса застосунку ніколи не змінюється — до неї прив'язане сховище на телефоні.
const manifest = JSON.parse(read('dist/manifest.webmanifest'))
for (const key of ['id', 'start_url', 'scope']) {
  check(manifest[key] === '/', `manifest: ${key} має бути "/", а не ${JSON.stringify(manifest[key])}`)
}
check(manifest.display === 'standalone', 'manifest: display має бути standalone')
for (const icon of manifest.icons ?? []) {
  check(exists(`dist${icon.src}`), `manifest: немає файлу значка ${icon.src}`)
}
check((manifest.icons ?? []).some((icon) => icon.purpose === 'maskable'), 'manifest: немає значка maskable (Android)')
check(exists('dist/icons/apple-touch-icon.png'), 'немає icons/apple-touch-icon.png (iPhone)')

// 4. Service worker: уся збірка в передкеші, інакше без мережі застосунок не відкриється.
const sw = exists('dist/sw.js') ? read('dist/sw.js') : ''
check(sw, 'немає dist/sw.js')
for (const file of ['index.html', 'manifest.webmanifest', ...assets.map((name) => `assets/${name}`)]) {
  check(sw.includes(`"${file}"`), `sw.js: ${file} немає в передкеші`)
}

// 5. Заголовки відповіді.
const headers = exists('dist/_headers') ? parseHeaders(read('dist/_headers')) : new Map()
const everywhere = headers.get('/*') ?? {}
check(headers.size > 0, 'немає dist/_headers')
check(
  everywhere['content-security-policy'] === `${csp}; frame-ancestors 'none'`,
  "_headers: Content-Security-Policy має збігатися з index.html (плюс frame-ancestors 'none')",
)
check(everywhere['x-content-type-options'] === 'nosniff', '_headers: немає X-Content-Type-Options: nosniff')
check(everywhere['referrer-policy'] === 'no-referrer', '_headers: немає Referrer-Policy: no-referrer')
for (const path of ['/', '/index.html']) {
  const cache = headers.get(path)?.['cache-control'] ?? ''
  // no-transform: Cloudflare не дописує до сторінки скрипт своєї аналітики (див. коментар у public/_headers).
  check(/\bno-transform\b/.test(cache), `_headers: ${path} — у Cache-Control немає no-transform`)
  check(/\bno-cache\b/.test(cache), `_headers: ${path} — у Cache-Control немає no-cache`)
}
for (const path of ['/sw.js', '/manifest.webmanifest']) {
  check(/\bno-cache\b/.test(headers.get(path)?.['cache-control'] ?? ''), `_headers: ${path} — немає no-cache, оновлення не дійдуть вчасно`)
}
// Правила _headers Cloudflare застосовує й до відповіді «не знайдено»: з довгим кешем телефон надовго
// запам'ятав би, що файлу немає. Після встановлення файли все одно віддає service worker.
check(
  ![...headers.values()].some((rule) => /immutable|max-age=[1-9]/.test(rule['cache-control'] ?? '')),
  '_headers: довгого кешу бути не повинно (див. коментар у public/_headers)',
)
check(read('deploy/nginx.conf').includes(`"${csp}; frame-ancestors 'none'"`), 'deploy/nginx.conf: Content-Security-Policy розійшлась із index.html')

// 6. Розгортання: одна адреса й жодної запасної (інша адреса — це інше сховище на телефоні).
const wrangler = parseJsonc(read('wrangler.jsonc'))
check(
  JSON.stringify(wrangler.routes) === JSON.stringify([{ pattern: 'finance.way1ong.eu', custom_domain: true }]),
  'wrangler.jsonc: адреса застосунку — лише finance.way1ong.eu',
)
check(wrangler.workers_dev === false, 'wrangler.jsonc: workers_dev має бути false')
check(wrangler.preview_urls === false, 'wrangler.jsonc: preview_urls має бути false')
check(typeof wrangler.previews === 'object' && wrangler.previews !== null, 'wrangler.jsonc: немає блоку previews — збірка гілок на Cloudflare зупиниться')
check(wrangler.assets?.directory === './dist', 'wrangler.jsonc: assets.directory має бути ./dist')
check(wrangler.main === undefined, 'wrangler.jsonc: коду воркера бути не повинно — лише файли')
// Відповідь сторінкою на будь-яку адресу зіпсувала б передкеш: замість зниклого файлу збереглась би сторінка.
check(wrangler.assets?.not_found_handling === undefined, 'wrangler.jsonc: not_found_handling не задавати')
check(wrangler.send_metrics === false, 'wrangler.jsonc: send_metrics має бути false')

if (problems.length > 0) {
  console.error(`check-dist: знайдено проблем — ${problems.length}`)
  for (const problem of problems) console.error(`  ✗ ${problem}`)
  process.exit(1)
}
console.log('check-dist: збірка й налаштування розгортання в порядку')
