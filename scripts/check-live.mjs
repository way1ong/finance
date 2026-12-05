// Перевірка справжньої адреси після викладання: файли доходять такими, як їх зібрано, і з потрібними заголовками.
// Локальні перевірки цього не бачать: змінити сторінку дорогою може лише хостинг (на власному домені Cloudflare
// дописує до сторінок скрипт своєї аналітики, якщо йому не заборонити, — див. public/_headers).
//
// Збірка для порівняння не потрібна: service worker на сервері сам містить контрольні суми файлів,
// тож досить звірити з ними те, що приходить.
//
//   npm run check:live                                  → https://finance.way1ong.eu
//   npm run check:live -- --base http://127.0.0.1:8787  → локальний `npx wrangler dev`
//
// У хмарній сесії Claude Node виходить у мережу лише через проксі сесії: `NODE_USE_ENV_PROXY=1 npm run check:live`,
// і адресу має дозволяти середовище сесії.
import { createHash } from 'node:crypto'

const at = process.argv.indexOf('--base')
const base = (at > 0 ? process.argv[at + 1] : 'https://finance.way1ong.eu').replace(/\/+$/, '')

const problems = []
const check = (ok, message) => {
  if (!ok) problems.push(message)
}

/** Запит так, як його робить браузер: зі стисненням і переходом за перенаправленням. */
async function get(path) {
  const response = await fetch(`${base}${path}`, {
    headers: { Accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile Safari/537.36' },
    redirect: 'follow',
    cache: 'no-store',
  })
  return { response, body: Buffer.from(await response.arrayBuffer()) }
}

const md5 = (body) => createHash('md5').update(body).digest('hex')

/** Причина помилки мережі: найглибша в ланцюжку `cause`. */
function reason(error) {
  let last = error
  while (last?.cause) last = last.cause
  return last?.message || String(last?.code ?? error.message)
}

let sw
try {
  sw = await get('/sw.js')
} catch (error) {
  console.error(`check-live: ${base} не відповідає — ${reason(error)}`)
  process.exit(1)
}
if (!sw.response.ok) {
  console.error(`check-live: ${base}/sw.js — відповідь ${sw.response.status}. Застосунок за цією адресою не викладено.`)
  process.exit(1)
}

// Перелік файлів збірки з контрольними сумами — усередині service worker.
const entries = [...sw.body.toString('utf8').matchAll(/\{url:"([^"]+)",revision:(?:"([0-9a-f]{32})"|null)\}/g)].map(([, url, revision]) => ({ url, revision }))
const files = [...new Map(entries.map((entry) => [entry.url, entry])).values()]
check(files.some((file) => file.url === 'index.html'), 'sw.js: у переліку файлів немає index.html')
check(/no-cache/.test(sw.response.headers.get('cache-control') ?? ''), 'sw.js: немає Cache-Control: no-cache — оновлення не дійдуть вчасно')

for (const file of files) {
  const { response, body } = await get(`/${file.url}`)
  if (!response.ok) {
    check(false, `${file.url}: відповідь ${response.status}`)
  } else if (file.revision) {
    check(md5(body) === file.revision, `${file.url}: файл змінено дорогою (не збігається з контрольною сумою збірки)`)
  } else {
    // Файл із хешем у назві: достатньо, що він є й це не сторінка замість нього.
    check(!/text\/html/.test(response.headers.get('content-type') ?? ''), `${file.url}: замість файлу прийшла сторінка`)
  }
}

// Сторінка за адресою, яку відкриває телефон.
const page = await get('/')
const html = page.body.toString('utf8')
const expected = files.find((file) => file.url === 'index.html')?.revision
check(page.response.ok, `/: відповідь ${page.response.status}`)
check(md5(page.body) === expected, '/: сторінку змінено дорогою (не збігається з контрольною сумою збірки)')
check(!/cloudflareinsights|\/cdn-cgi\//.test(html), '/: у сторінці є дописаний скрипт Cloudflare')
for (const [, , address] of html.matchAll(/\s(src|href)="([^"]*)"/g)) {
  check(address.startsWith('/') && !address.startsWith('//'), `/: адреса поза застосунком — ${address}`)
}
const headers = page.response.headers
check(/\bno-transform\b/.test(headers.get('cache-control') ?? ''), `/: у Cache-Control немає no-transform (${headers.get('cache-control')})`)
check(/default-src 'self'/.test(headers.get('content-security-policy') ?? ''), '/: немає заголовка Content-Security-Policy')
check(headers.get('x-content-type-options') === 'nosniff', '/: немає X-Content-Type-Options: nosniff')
check(/<link rel="manifest" href="\/manifest\.webmanifest"/.test(html), '/: немає посилання на маніфест — застосунок не встановиться')

// Адреса, якої немає, має відповідати «не знайдено», а не сторінкою.
const missing = await get('/assets/no-such-file.js')
check(missing.response.status === 404, `/assets/no-such-file.js: відповідь ${missing.response.status}, а має бути 404`)
check(
  !/immutable|max-age=[1-9]/.test(missing.response.headers.get('cache-control') ?? ''),
  `/assets/no-such-file.js: відповідь «не знайдено» дозволено запам'ятати надовго (${missing.response.headers.get('cache-control')})`,
)

if (problems.length > 0) {
  console.error(`check-live: ${base} — знайдено проблем: ${problems.length}`)
  for (const problem of problems) console.error(`  ✗ ${problem}`)
  process.exit(1)
}
console.log(`check-live: ${base} — файлів перевірено: ${files.length}, усе збігається зі збіркою`)
