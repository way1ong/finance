// Створює файл експорту з вигаданими даними: для перевірок на телефоні й знімків екрана.
// Справжні дані в репозиторій не потрапляють; теку `exports/` git не відстежує.
//
//   npm run fake                      14 місяців історії, місяць із 1-го числа
//   npm run fake -- --months=6 --day=10 --seed=7 --today=2026-12-05
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'vite'

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value = 'true'] = arg.replace(/^--/, '').split('=')
    return [key, value]
  }),
)

const pad = (n) => String(n).padStart(2, '0')
const now = new Date()
const today = args.today ?? `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`

// Vite перетворює TypeScript на льоту: генератор і формат файлу беруться прямо з `src/lib`.
const server = await createServer({
  configFile: false,
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
})

try {
  const { generateFakeData } = await server.ssrLoadModule('/src/lib/fakeData.ts')
  const { buildExport, serializeExport, exportFileName, countRecords } = await server.ssrLoadModule('/src/lib/exchange.ts')

  const { tables, meId } = generateFakeData({
    today,
    ...(args.months ? { months: Number(args.months) } : {}),
    ...(args.seed ? { seed: Number(args.seed) } : {}),
    ...(args.day ? { monthStartDay: Number(args.day) } : {}),
  })
  const file = buildExport(tables, {
    appVersion: 'fake',
    exportedAt: now.toISOString(),
    deviceId: 'fake-device',
    memberId: meId,
  })
  const me = tables.members.find((m) => m.id === meId)
  const name = exportFileName(now, me?.name ?? 'fake')

  mkdirSync('exports', { recursive: true })
  writeFileSync(`exports/${name}`, serializeExport(file))
  const counts = countRecords(tables)
  console.log(`exports/${name}`)
  console.log(
    `записи: ${counts.transactions}, персонажі: ${counts.members}, типи: ${counts.categories}, курси: ${counts.rates}, звірки: ${counts.balanceChecks}, план: ${counts.planItems}, винятки: ${counts.occurrences}, ліміти: ${counts.budgets}, збори: ${counts.goals}, внески: ${counts.goalEntries}, сценарії: ${counts.scenarios}`,
  )
} finally {
  await server.close()
}
