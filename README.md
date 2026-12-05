# Фінанси — finance.way1ong.eu

Особистий фінансовий планувальник для сім'ї: PWA, що працює без мережі. Дані лежать лише в телефоні, між телефонами передаються файлом. Повна специфікація — [SPEC.md](SPEC.md), зміни — [CHANGELOG.md](CHANGELOG.md).

## Розробка

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # тести src/lib і словників
npm run build      # перевірка типів і збірка в dist/
npm run preview    # збірка з service worker на http://localhost:4173
```

На комп'ютері застосунок відкривається у вкладці. Щоб у режимі розробки подивитися телефонну верстку без екрана встановлення, додайте `?nogate` до адреси.

## Будова

| Тека | Що там |
| --- | --- |
| `src/lib/` | чисті функції з тестами: усі розрахунки й правила |
| `src/i18n/` | словники `uk`, `en`, `hu`; ключі однакові, це перевіряють TypeScript і тест |
| `src/db/` | схема IndexedDB (Dexie) з номером версії |
| `src/app/` | контексти: налаштування, мова, маршрути, PWA, встановлення |
| `src/screens/`, `src/components/` | екрани й елементи інтерфейсу, без розрахунків |
| `scripts/` | генерація іконок (`npm run icons`) |
| `deploy/` | приклад nginx; `public/_headers` — для Cloudflare Pages і Netlify |

## Розгортання

Збірка — статичні файли з `dist/`, віддаються з `https://finance.way1ong.eu`, тільки HTTPS.

- `index.html`, `sw.js` і `manifest.webmanifest` — без кешування (`Cache-Control: no-cache`); `assets/*` — довгий кеш. Готові правила: `deploy/nginx.conf` і `public/_headers`.
- Тег `vX.Y.Z` запускає `.github/workflows/release.yml`: тести, збірка й архів `dist/` у GitHub Releases. Архів можна викласти на будь-який хостинг під тією самою адресою.
- Справжніх фінансових даних у репозиторії немає: файли експорту (`finance-*.json`) внесені в `.gitignore`.
