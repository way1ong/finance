import { diffDays, isIsoDate, toIso, type IsoDate } from './date'
import type { Kind, Transaction } from './model'
import { MAX_INTEGER_DIGITS } from './money'

/**
 * Імпорт банківської виписки з файлу CSV. Банк наперед невідомий: кодування, роздільник і зміст
 * колонок вгадуються з самого файлу, а здогадку користувач може виправити. Тут лише читання:
 * з рядків виходять кандидати в записи, які користувач переглядає перед тим, як їх внести.
 */

/* ---------- Кодування ---------- */

export type StatementEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1250' | 'windows-1251'

const BOM = '\ufeff'

function bomEncoding(bytes: Uint8Array): StatementEncoding | null {
  const [b0, b1, b2] = bytes
  if (b0 === 0xef && b1 === 0xbb && b2 === 0xbf) return 'utf-8'
  if (b0 === 0xff && b1 === 0xfe) return 'utf-16le'
  if (b0 === 0xfe && b1 === 0xff) return 'utf-16be'
  return null
}

/**
 * UTF-16 без BOM видно з нульових байтів: в інших кодуваннях їх у тексті немає, а тут нульовий — кожен другий байт
 * цифр, роздільників і латинських літер. У кирилиці нульових байтів немає, тому досить і десятої частини.
 */
function utf16WithoutBom(bytes: Uint8Array): StatementEncoding | null {
  const length = Math.min(bytes.length, 4096) & ~1
  if (length < 4) return null
  let even = 0
  let odd = 0
  for (let i = 0; i < length; i += 2) {
    if (bytes[i] === 0) even++
    if (bytes[i + 1] === 0) odd++
  }
  const enough = length / 20
  if (odd >= enough && even === 0) return 'utf-16le'
  if (even >= enough && odd === 0) return 'utf-16be'
  return null
}

/** Скільки байтів досить, щоб відрізнити кирилицю від латинки з діакритикою. */
const SINGLE_BYTE_SAMPLE = 65536

/**
 * Однобайтове кодування: windows-1251 (українські банки) чи windows-1250 (угорські). У кириличному тексті літери
 * з верхньої чверті таблиці йдуть поспіль, цілими словами; в угорському, польському чи чеському вони стоять
 * здебільшого поодинці, серед латинських.
 */
function singleByteEncoding(bytes: Uint8Array): StatementEncoding {
  const length = Math.min(bytes.length, SINGLE_BYTE_SAMPLE)
  let high = 0
  let pairs = 0
  for (let i = 0; i < length; i++) {
    if (bytes[i]! < 0xc0) continue
    high++
    if (i + 1 < length && bytes[i + 1]! >= 0xc0) pairs++
  }
  return high >= 4 && pairs * 2 >= high ? 'windows-1251' : 'windows-1250'
}

/**
 * Розкодовує файл: BOM → відповідне кодування; правильний UTF-8 → UTF-8; інакше однобайтове: windows-1251,
 * якщо текст кириличний, або windows-1250. UTF-16 без BOM розпізнається за нульовими байтами.
 * Сам BOM у текст не потрапляє: його знімає `TextDecoder`.
 */
export function decodeStatement(bytes: Uint8Array): { text: string; encoding: StatementEncoding } {
  const marked = bomEncoding(bytes) ?? utf16WithoutBom(bytes)
  if (!marked) {
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' }
    } catch {
      // Не UTF-8: далі як однобайтове кодування.
    }
  }
  const encoding = marked ?? singleByteEncoding(bytes)
  return { text: new TextDecoder(encoding).decode(bytes), encoding }
}

/* ---------- Рядки й клітинки ---------- */

const DELIMITERS = [';', ',', '\t', '|'] as const

/** Скільки записів досить, щоб визначити роздільник. */
const DELIMITER_SAMPLE = 200

/**
 * Ділить текст на рядки й клітинки за RFC 4180. Клітинка в лапках може містити роздільник і перенос рядка,
 * подвоєні лапки в ній — це лапки. Лапки посеред клітинки без лапок лишаються звичайним знаком.
 */
function splitRecords(text: string, delimiter: string, limit = Infinity): string[][] {
  const records: string[][] = []
  let record: string[] = []
  let cell = ''
  let quoted = false
  const endRecord = () => {
    record.push(cell.trim())
    cell = ''
    // Порожні рядки (і рядки з самих роздільників) нічого не несуть.
    if (record.some((value) => value !== '')) records.push(record)
    record = []
  }
  for (let i = 0; i < text.length && records.length < limit; i++) {
    const ch = text[i]!
    if (quoted) {
      if (ch !== '"') cell += ch
      else if (text[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = false
    } else if (ch === '"' && cell.trim() === '') {
      cell = ''
      quoted = true
    } else if (ch === delimiter) {
      record.push(cell.trim())
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      endRecord()
    } else cell += ch
  }
  if (records.length < limit && (cell !== '' || record.length > 0)) endRecord()
  return records
}

/**
 * Наскільки рівні рядки дає роздільник: скільки роздільників стоїть у рядках із найчастішою
 * кількістю клітинок. Крапки з комою в описах трапляються нерівно й програють.
 */
function evenness(records: readonly (readonly string[])[]): number {
  const counts = new Map<number, number>()
  for (const record of records) {
    if (record.length > 1) counts.set(record.length, (counts.get(record.length) ?? 0) + 1)
  }
  let best = 0
  for (const [cells, times] of counts) best = Math.max(best, times * (cells - 1))
  return best
}

/** Кома буває й усередині клітинок (десяткова, в описах), тому як роздільник важить удвічі менше за решту. */
const delimiterWeight = (delimiter: string) => (delimiter === ',' ? 1 : 2)

/**
 * Розбирає текст із роздільниками (RFC 4180: лапки, подвоєні лапки, переноси рядка в лапках).
 * Роздільник — той із `; , \t |`, що дає найрівніші рядки; перший рядок `sep=;` (так пише Excel) задає його прямо
 * й до рядків не потрапляє. Порожні рядки пропускаються, пробіли по краях клітинок обрізаються,
 * рядки різної довжини лишаються як є.
 */
export function parseDelimited(text: string): { delimiter: string; rows: string[][] } {
  let body = text.startsWith(BOM) ? text.slice(1) : text
  const hint = /^sep=([^\r\n"])[ \t]*(?:\r\n|\n|\r|$)/i.exec(body)
  if (hint) {
    body = body.slice(hint[0].length)
    return { delimiter: hint[1]!, rows: splitRecords(body, hint[1]!) }
  }
  let delimiter: string = ','
  let best = 0
  for (const candidate of DELIMITERS) {
    const score = evenness(splitRecords(body, candidate, DELIMITER_SAMPLE)) * delimiterWeight(candidate)
    if (score > best) {
      best = score
      delimiter = candidate
    }
  }
  return { delimiter, rows: splitRecords(body, delimiter) }
}

/* ---------- Дата ---------- */

export type DateFormat = 'ymd' | 'dmy' | 'mdy'

const DATE_FORMATS = ['ymd', 'dmy', 'mdy'] as const

const DATE_RE = /^(\d{1,4})\s*([-./])\s*(\d{1,2})\s*\2\s*(\d{1,4})\.?/
const COMPACT_DATE_RE = /^(\d{4})(\d{2})(\d{2})/
/** Час після дати: `14:32`, `T14:32:10Z`, `14:32:10.123 +01:00`, `2:32 PM`. */
const CLOCK = String.raw`\d{1,2}[:.]\d{2}(?:[:.]\d{2}(?:[.,]\d+)?)?(?:\s*[ap]\.?m\.?)?`
const ZONE = String.raw`(?:z|[+-]\d{2}(?::?\d{2})?|[a-z]{3,4})`
const TIME_RE = new RegExp(String.raw`^(?:(?:\s*[T,]\s*|\s+)${CLOCK}(?:\s*${ZONE})?)?$`, 'i')

/** Роки, які можуть стояти у виписці: решта — це номери, а не дати. */
const YEAR_MIN = 1900
const YEAR_MAX = 2199

/** Три числа дати так, як їх написано; що з них рік, вирішує формат. */
interface DateParts {
  first: string
  second: string
  third: string
}

function dateParts(text: string): DateParts | null {
  const clean = text.trim()
  const compact = COMPACT_DATE_RE.exec(clean)
  if (compact) {
    return TIME_RE.test(clean.slice(compact[0].length)) ? { first: compact[1]!, second: compact[2]!, third: compact[3]! } : null
  }
  const m = DATE_RE.exec(clean)
  if (!m || !TIME_RE.test(clean.slice(m[0].length))) return null
  return { first: m[1]!, second: m[3]!, third: m[4]! }
}

/** Рік, написаний першим і чотирма цифрами: така дата читається однаково за будь-якого формату. */
const isYearFirst = (parts: DateParts) => parts.first.length === 4

function composeDate(parts: DateParts, format: DateFormat): IsoDate | null {
  const { first, second, third } = parts
  let year: string
  let month: string
  let day: string
  if (isYearFirst(parts)) [year, month, day] = [first, second, third]
  else if (format === 'ymd') [year, month, day] = [first, second, third]
  else if (format === 'dmy') [day, month, year] = [first, second, third]
  else [month, day, year] = [first, second, third]
  if (day.length > 2 || (year.length !== 2 && year.length !== 4)) return null
  const fullYear = year.length === 2 ? 2000 + Number(year) : Number(year)
  if (fullYear < YEAR_MIN || fullYear > YEAR_MAX) return null
  const iso = toIso(fullYear, Number(month), Number(day))
  return isIsoDate(iso) ? iso : null
}

/**
 * Дата з клітинки: `2026-11-05`, `2026.11.05.`, `2026/11/05`, `20261105`, `05.11.2026`, `05/11/2026`, `5-11-26`,
 * з часом після дати (`2026-11-05 14:32:10`, `2026.11.05. 14:32`). Дворозрядний рік — 2000+.
 * Формат вирішує лише там, де порядок неочевидний: дата з чотиризначним роком попереду читається за будь-якого.
 * null — не дата.
 */
export function parseStatementDate(text: string, format: DateFormat): IsoDate | null {
  const parts = dateParts(text)
  return parts && composeDate(parts, format)
}

/* ---------- Сума ---------- */

const SIGN = String.raw`[+\-\u2010-\u2013\u2212]`
/** Позначка валюти: код із трьох літер, `Ft`, `zł`, `Kč`, `грн` або знак на кшталт `€`. */
const MARK = String.raw`(?:[a-z]{3}|ft\.?|zł|kč|грн\.?|\p{Sc})`
const AMOUNT_RE = new RegExp(
  String.raw`^(\()?(${SIGN})? ?(?:${MARK} ?)?(${SIGN})? ?([.,]?\d(?:[\d.,'’ ]*\d)?) ?(${SIGN})? ?(?:${MARK} ?)?(${SIGN})?(\))?$`,
  'iu',
)
/** Ціла частина з роздільником тисяч одного виду: `12 345`, `1.234.567`, `1'234`. */
const GROUPED_RE = /^\d{1,3}([ .,'’])\d{3}(?:\1\d{3})*$/

const countOf = (text: string, ch: string) => text.split(ch).length - 1

/** Ділить число на цілу й дробову частини: вирішує, який знак — десятковий, а який розділяє тисячі. */
function splitNumber(body: string, decimals: number): { whole: string; fraction: string } | null {
  const dots = countOf(body, '.')
  const commas = countOf(body, ',')
  let decimalAt = -1
  if (dots > 0 && commas > 0) {
    // Є і крапка, і кома: десятковий — той, що стоїть останнім.
    decimalAt = Math.max(body.lastIndexOf('.'), body.lastIndexOf(','))
  } else if (dots + commas === 1) {
    const at = Math.max(body.lastIndexOf('.'), body.lastIndexOf(','))
    // `12.345` чи `1,234` — тисячі, якщо валюта не має трьох знаків після коми; `0,123`, `1234,567` і `12 345,678` — дріб.
    const thousands = decimals !== 3 && body.length - at - 1 === 3 && /^[1-9]\d{0,2}$/.test(body.slice(0, at))
    if (!thousands) decimalAt = at
  }
  const whole = decimalAt < 0 ? body : body.slice(0, decimalAt)
  const fraction = decimalAt < 0 ? '' : body.slice(decimalAt + 1)
  if (!/^\d*$/.test(fraction)) return null
  if (/^\d*$/.test(whole)) return { whole, fraction }
  const grouped = GROUPED_RE.exec(whole)
  if (!grouped) return null
  return { whole: whole.replace(/\D/g, ''), fraction }
}

/**
 * Сума зі знаком у мінімальних одиницях: `-12 345,67`, `12,345.67`, `1.234,56`, `1 234`, `(123.45)`, `123,45-`, `+500`,
 * із позначкою валюти до чи після (`HUF`, `Ft`, `€`, `EUR`), з нерозривними й вузькими пробілами.
 * Роздільник тисяч і десяткових визначається зі самого тексту й кількості знаків валюти (`decimals`).
 * Зайві знаки після коми округлюються (половина — від нуля). Дужки й мінус після числа означають від'ємну суму.
 * null — не число або ціла частина довша за 9 цифр (найбільша сума запису).
 */
export function parseStatementAmount(text: string, decimals: number): number | null {
  const m = AMOUNT_RE.exec(text.replace(/\s+/g, ' ').trim())
  if (!m) return null
  const signs = [m[2], m[3], m[5], m[6]].filter((sign) => sign !== undefined)
  if (signs.length > 1 || (m[1] === undefined) !== (m[7] === undefined)) return null
  const places = Number.isInteger(decimals) && decimals > 0 ? decimals : 0
  const parts = splitNumber(m[4]!, places)
  if (!parts) return null
  const whole = parts.whole.replace(/^0+(?=\d)/, '')
  if (whole.length > MAX_INTEGER_DIGITS || whole.length + places > 15) return null
  // Цифра за цифрою, без дробових чисел: зайві знаки відкидаються, п'ятірка й більше додає одиницю.
  const kept = parts.fraction.slice(0, places).padEnd(places, '0')
  const roundUp = (parts.fraction[places] ?? '0') >= '5'
  const value = Number(whole || '0') * 10 ** places + Number(kept || '0') + (roundUp ? 1 : 0)
  const negative = m[1] !== undefined || (signs[0] !== undefined && signs[0] !== '+')
  return negative && value !== 0 ? -value : value
}

/* ---------- Відповідність колонок ---------- */

export interface ColumnMapping {
  /** Скільки перших рядків — заголовок і службові рядки: дані починаються після них. */
  headerRows: number
  date: number
  dateFormat: DateFormat
  /** Одна колонка зі знаком: від'ємне — витрата. null, якщо суми стоять у двох колонках. */
  amount: number | null
  /** Колонка витрат (суми без знака або від'ємні) і колонка надходжень. */
  debit: number | null
  credit: number | null
  /** Колонки, з яких складається опис: отримувач, призначення, коментар. */
  description: number[]
  /** Колонка з кодом валюти; null — валюта всієї виписки одна. */
  currency: number | null
}

/** Без діакритики й малими літерами: `Könyvelés` → `konyveles`. */
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase()

/** Слова з літер і цифр; розділові знаки відкидаються. */
const tokens = (text: string) => fold(text).split(/[^\p{L}\p{N}]+/u).filter((token) => token !== '')

/**
 * Що означає колонка за назвою. `booked` — дата проведення (вона найкраща), `valued` — дата валютування;
 * `text` — те, з чого складається опис; `other` — номери рахунків, карток, курс, вид операції: ні сума, ні опис.
 */
type Role = 'booked' | 'date' | 'valued' | 'amount' | 'debit' | 'credit' | 'balance' | 'fee' | 'currency' | 'text' | 'other'

/**
 * Назви колонок угорською, англійською й українською. Порядок важить: діє перше правило, що підійшло,
 * тому «Könyvelt egyenleg» — залишок, «Partner számlaszáma» — номер рахунку, а не отримувач,
 * а «Debit amount» — витрати, а не сума зі знаком.
 */
const HEADER_RULES: readonly (readonly [Role, readonly (readonly string[])[]])[] = (
  [
    ['balance', 'egyenleg|balance|saldo|залишок'],
    ['fee', 'díj|díja|díjak|jutalék|költség|fee|fees|commission|charge|charges|комісія|комісії|комісій'],
    [
      'other',
      'árfolyam|exchange|rate|курс|számlaszám|számla|számlája|account|iban|bic|swift|рахунок|рахунку|azonosító|id|kártya|card' +
        '|картка|картки|típus|típusa|type|тип|státusz|állapot|status|state|статус|kategória|category|категорія|product|mcc' +
        '|cashback|кешбек|кешбеку',
    ],
    [
      'text',
      'név|neve|name|partner|kedvezményezett|ellenoldal|creditor|debtor|counterparty|payee|payer|merchant|beneficiary|recipient' +
        '|sender|отримувач|одержувач|платник|контрагент|відправник' +
        '|közlemény|megjegyzés|leírás|részletek|megnevezés|szöveg|description|reference|details|memo|narrative|note|notes' +
        '|comment|comments|purpose|message|text|опис|призначення|коментар|деталі|примітка|текст',
    ],
    ['valued', 'értéknap|érték dátum|érték dátuma|value date|дата валютування'],
    [
      'booked',
      'könyvelés|könyvelve|teljesítés|completed|booking|booked|posting|posted|settlement|settled' +
        '|дата проведення|дата зарахування|дата списання|дата обробки',
    ],
    ['date', 'dátum|dátuma|date|időpont|started|created|дата|дати'],
    [
      'debit',
      'terhelés|kiadás|kifizetés|tartozik|debit|debits|paid out|money out|withdrawal|outflow|списання|витрата|витрати|видаток|дебет',
    ],
    ['credit', 'jóváírás|bevétel|befizetés|követel|credit|paid in|money in|deposit|inflow|зарахування|надходження|кредит'],
    ['amount', 'összeg|amount|betrag|сума|суми'],
    ['currency', 'devizanem|deviza|pénznem|valuta|currency|ccy|валюта|валюти'],
  ] as const
).map(([role, phrases]) => [role, phrases.split('|').map(tokens)] as const)

/** Довгі слова збігаються й за початком (`összeg` — `összege`), короткі — лише цілком (`id` — не `időpont`). */
const PREFIX_MIN = 6

function hasPhrase(words: readonly string[], phrase: readonly string[]): boolean {
  for (let start = 0; start + phrase.length <= words.length; start++) {
    if (phrase.every((part, i) => (part.length >= PREFIX_MIN ? words[start + i]!.startsWith(part) : words[start + i] === part))) return true
  }
  return false
}

function roleOf(name: string): Role | null {
  const words = tokens(name)
  if (words.length === 0) return null
  return HEADER_RULES.find(([, phrases]) => phrases.some((phrase) => hasPhrase(words, phrase)))?.[0] ?? null
}

const DATE_ROLES: readonly (Role | null)[] = ['booked', 'date', 'valued']
const AMOUNT_ROLES: readonly (Role | null)[] = ['amount', 'debit', 'credit']
const DATE_RANK: Partial<Record<Role, number>> = { booked: 3, date: 2, valued: 0 }

/** Коди валют, за якими впізнається колонка валюти: просто три літери можуть бути й видом операції. */
const CURRENCY_CODES = new Set(
  (
    'HUF EUR USD UAH GBP CHF PLN CZK RON SEK NOK DKK BGN HRK RSD TRY CAD AUD NZD JPY CNY HKD SGD ILS AED GEL MDL ISK KZT ' +
    'THB INR BRL MXN ZAR EGP KRW RUB BYN MKD BAM'
  ).split(' '),
)

/** У скількох перших рядках шукається заголовок. */
const HEADER_SCAN = 50
/** За скількома рядками даних оцінюється вміст колонок. */
const SAMPLE_ROWS = 200
/** Точність, з якою суми читаються під час вгадування: справжня тут не важить. */
const GUESS_DECIMALS = 2

const isDateCell = (cell: string) => {
  const parts = dateParts(cell)
  return parts !== null && DATE_FORMATS.some((format) => composeDate(parts, format) !== null)
}

/** Рядок даних має дату й окремо від неї число. */
function looksLikeData(row: readonly string[]): boolean {
  let dates = 0
  let numbers = 0
  for (const cell of row) {
    if (cell === '') continue
    if (isDateCell(cell)) dates++
    else if (parseStatementAmount(cell, GUESS_DECIMALS) !== null) numbers++
  }
  return dates > 0 && numbers > 0
}

/** Рядок заголовка за назвами: у ньому названо і дату, і суму. Найкраще, коли одразу за ним ідуть дані. */
function findHeader(rows: readonly (readonly string[])[]): number {
  let loose = -1
  for (let i = 0; i < Math.min(rows.length, HEADER_SCAN); i++) {
    const row = rows[i]!
    const roles = row.map(roleOf)
    const named = roles.some((role) => DATE_ROLES.includes(role)) && roles.some((role) => AMOUNT_ROLES.includes(role))
    if (!named || looksLikeData(row)) continue
    const next = rows[i + 1]
    if (next && looksLikeData(next)) return i
    if (loose < 0) loose = i
  }
  return loose
}

/** Перший рядок даних, коли заголовка за назвами не знайдено: рядок із датою й числом, за яким іде такий самий. */
function findFirstData(rows: readonly (readonly string[])[]): number {
  let single = -1
  for (let i = 0; i < Math.min(rows.length, HEADER_SCAN); i++) {
    if (!looksLikeData(rows[i]!)) continue
    const next = rows[i + 1]
    if (!next || looksLikeData(next)) return i
    if (single < 0) single = i
  }
  return single
}

interface ColumnStats {
  /** Непорожніх клітинок. */
  filled: number
  /** Скільки клітинок читається як дата за кожного формату. */
  dates: Record<DateFormat, number>
  yearFirst: number
  numbers: number
  negatives: number
  nonZero: number
  currencies: number
  /** Клітинок зі словами: щонайменше три літери поспіль. */
  wordy: number
  distinct: Set<string>
  /** Число в кожному рядку; null — порожньо або не число. */
  values: (number | null)[]
}

function columnStats(sample: readonly (readonly string[])[], width: number): ColumnStats[] {
  const stats = Array.from(
    { length: width },
    (): ColumnStats => ({
      filled: 0,
      dates: { ymd: 0, dmy: 0, mdy: 0 },
      yearFirst: 0,
      numbers: 0,
      negatives: 0,
      nonZero: 0,
      currencies: 0,
      wordy: 0,
      distinct: new Set(),
      values: [],
    }),
  )
  for (const row of sample) {
    stats.forEach((column, c) => {
      const cell = row[c] ?? ''
      const value = cell === '' ? null : parseStatementAmount(cell, GUESS_DECIMALS)
      column.values.push(value)
      if (cell === '') return
      column.filled++
      column.distinct.add(cell)
      const parts = dateParts(cell)
      if (parts) {
        const before = column.dates.ymd + column.dates.dmy + column.dates.mdy
        for (const format of DATE_FORMATS) if (composeDate(parts, format) !== null) column.dates[format]++
        if (isYearFirst(parts) && column.dates.ymd + column.dates.dmy + column.dates.mdy > before) column.yearFirst++
      }
      if (value !== null) {
        column.numbers++
        if (value < 0) column.negatives++
        if (value !== 0) column.nonZero++
      }
      if (CURRENCY_CODES.has(cell.toUpperCase())) column.currencies++
      if (/\p{L}{3}/u.test(cell)) column.wordy++
    })
  }
  return stats
}

/** «Майже всі»: дев'ять із десяти, а в короткій виписці — усі, крім одного: підсумковий рядок унизу колонку не псує. */
function nearlyAll(part: number, whole: number): boolean {
  if (part === whole) return part > 0
  return part > 1 && whole - part <= Math.max(1, Math.floor(whole / 10))
}

const mostOf = (part: number, column: ColumnStats) => nearlyAll(part, column.filled)

const bestDates = (column: ColumnStats) => Math.max(column.dates.ymd, column.dates.dmy, column.dates.mdy)
const isDateColumn = (column: ColumnStats) => mostOf(bestDates(column), column)
/** Дата одним числом (`20261105`) читається і як сума, тому колонка дат числовою не вважається. */
const isNumberColumn = (column: ColumnStats) => mostOf(column.numbers, column) && !isDateColumn(column)
const isCurrencyColumn = (column: ColumnStats) => mostOf(column.currencies, column)

/** Перший компонент понад 12 лишає тільки «день.місяць»; коли можливі обидва порядки — європейський. */
function dateFormatOf(column: ColumnStats): DateFormat {
  if (column.yearFirst * 2 >= bestDates(column)) return 'ymd'
  let best: DateFormat = 'dmy'
  for (const format of ['mdy', 'ymd'] as const) if (column.dates[format] > column.dates[best]) best = format
  return best
}

/** Чи `balance` — залишок після операцій із `amount`: сусідні залишки різняться саме на суму операції. */
function isRunningBalance(balance: readonly (number | null)[], amount: readonly (number | null)[]): boolean {
  let pairs = 0
  let oldestFirst = 0
  let newestFirst = 0
  for (let i = 1; i < balance.length; i++) {
    const before = balance[i - 1]
    const after = balance[i]
    if (before == null || after == null) continue
    pairs++
    const step = Math.abs(after - before)
    if (step === Math.abs(amount[i] ?? NaN)) oldestFirst++
    if (step === Math.abs(amount[i - 1] ?? NaN)) newestFirst++
  }
  return nearlyAll(Math.max(oldestFirst, newestFirst), pairs)
}

/** Дві колонки, з яких у рядку заповнена рівно одна й ніколи обидві: витрати й надходження окремо. */
function complementary(a: ColumnStats, b: ColumnStats): boolean {
  let one = 0
  let both = 0
  a.values.forEach((value, i) => {
    if (value && b.values[i]) both++
    else if (value || b.values[i]) one++
  })
  return a.nonZero > 0 && b.nonZero > 0 && both === 0 && nearlyAll(one, a.values.length)
}

/** Скільки колонок опису береться за вмістом, коли назви не допомогли. */
const TEXT_COLUMNS = 3

/**
 * Найкраща здогадка: за назвами колонок (угорською, англійською, українською: Dátum, Könyvelés dátuma, Értéknap,
 * Tranzakció dátuma, Összeg, Terhelés, Jóváírás, Közlemény, Partner neve, Megjegyzés, Devizanem, Date, Started Date,
 * Completed Date, Amount, Debit, Credit, Description, Reference, Counterparty, Currency, Дата, Сума, Опис, Призначення,
 * Валюта …) і за вмістом клітинок (де майже всі значення — дати, суми, коди валют).
 *
 * Службові рядки перед заголовком (назва банку, рахунок, період) пропускаються; без заголовка `headerRows` — 0.
 * Із кількох дат береться дата проведення, а дата валютування — остання; із суми зі знаком і пари «витрати —
 * надходження» береться сума зі знаком. Залишок, комісія й курс сумою не вважаються: залишок упізнається й без назви,
 * бо росте й падає на суму операції. null — не знайдено колонку дати або суми.
 */
export function guessMapping(rows: readonly (readonly string[])[]): ColumnMapping | null {
  const header = findHeader(rows)
  const first = header >= 0 ? header + 1 : findFirstData(rows)
  const sample = first < 0 ? [] : rows.slice(first, first + SAMPLE_ROWS)
  if (sample.length === 0) return null
  // Рядок перед даними — назви колонок, навіть якщо впізнано не всі; одна клітинка — це службовий рядок.
  const above = first > 0 ? rows[first - 1]! : []
  const names = header >= 0 || above.filter((cell) => cell !== '').length > 1 ? above : []
  const width = Math.max(names.length, ...sample.map((row) => row.length))
  const stats = columnStats(sample, width)
  const roles = stats.map((_, c) => roleOf(names[c] ?? ''))
  const columns = stats.map((_, c) => c)
  const named = (role: Role) => columns.filter((c) => roles[c] === role)

  // Дата проведення — найкраща, дата валютування — остання; дата з невідомою назвою — між ними.
  const dateRank = (c: number) => DATE_RANK[roles[c] ?? 'other'] ?? 1
  const date = columns.filter((c) => isDateColumn(stats[c]!)).sort((a, b) => dateRank(b) - dateRank(a) || a - b)[0]
  if (date === undefined) return null

  const isNumeric = (c: number) => c !== date && isNumberColumn(stats[c]!)
  const wordsIn = (c: number) => tokens(names[c] ?? '').length
  let amount: number | null = named('amount').filter(isNumeric).sort((a, b) => wordsIn(a) - wordsIn(b) || a - b)[0] ?? null
  let debit: number | null = null
  let credit: number | null = null
  if (amount === null) {
    // Колонка витрат чи надходжень у вибірці може бути й зовсім порожня.
    const fits = (c: number) => c !== date && (stats[c]!.filled === 0 || isNumberColumn(stats[c]!))
    debit = named('debit').find(fits) ?? null
    credit = named('credit').find(fits) ?? null
    if (![debit, credit].some((c) => c !== null && stats[c]!.nonZero > 0)) debit = credit = null
  }
  if (amount === null && debit === null && credit === null) {
    // Назви не допомогли: числові колонки без залишку; спершу та, де є від'ємні суми.
    const numeric = columns.filter((c) => isNumeric(c) && roles[c] === null && stats[c]!.nonZero > 0)
    const plain = numeric.filter((c) => !numeric.some((other) => other !== c && isRunningBalance(stats[c]!.values, stats[other]!.values)))
    const signed = plain.find((c) => stats[c]!.negatives > 0)
    const pair = plain.flatMap((a) => plain.filter((b) => b > a && complementary(stats[a]!, stats[b]!)).map((b) => [a, b] as const))[0]
    if (signed !== undefined) amount = signed
    else if (pair) [debit, credit] = pair
    else amount = plain[0] ?? null
  }
  if (amount === null && debit === null && credit === null) return null

  const taken = new Set([date, amount, debit, credit])
  // Валюта: спершу колонка з такою назвою, далі та, що ближче до суми.
  const near = amount ?? debit ?? credit ?? 0
  const byName = (c: number) => (roles[c] === 'currency' ? 0 : 1)
  const currency =
    columns
      .filter((c) => !taken.has(c) && isCurrencyColumn(stats[c]!))
      .sort((a, b) => byName(a) - byName(b) || Math.abs(a - near) - Math.abs(b - near) || a - b)[0] ?? null
  taken.add(currency)

  let description = named('text').filter((c) => !taken.has(c))
  if (description.length === 0) {
    // Без назв: колонки зі словами, і з них ті, де значення найрізноманітніші (отримувач, а не вид операції).
    description = columns
      .filter((c) => {
        const column = stats[c]!
        const words = column.wordy > 0 && column.wordy * 2 >= column.filled
        return !taken.has(c) && roles[c] === null && words && !isDateColumn(column) && !isNumberColumn(column) && !isCurrencyColumn(column)
      })
      .sort((a, b) => stats[b]!.distinct.size - stats[a]!.distinct.size || a - b)
      .slice(0, TEXT_COLUMNS)
      .sort((a, b) => a - b)
  }
  return { headerRows: first, date, dateFormat: dateFormatOf(stats[date]!), amount, debit, credit, description, currency }
}

/**
 * Відповідність, з якої починається ручний вибір колонок, коли здогадки немає: перший рядок — назви колонок,
 * дата й сума — перші дві колонки. Це лише відправна точка: що читається, показує попередній перегляд.
 */
export function blankMapping(rows: readonly (readonly string[])[]): ColumnMapping {
  return { headerRows: rows.length > 1 ? 1 : 0, date: 0, dateFormat: 'dmy', amount: 1, debit: null, credit: null, description: [], currency: null }
}

/** Чи відповідність придатна для виписки з `width` колонок: колонки існують, є дата й хоч одна сума, і вони не збігаються. */
export function isValidMapping(mapping: ColumnMapping, width: number): boolean {
  const exists = (c: number | null) => c === null || (Number.isInteger(c) && c >= 0 && c < width)
  const sums = mapping.amount !== null ? [mapping.amount] : [mapping.debit, mapping.credit].filter((c) => c !== null)
  return (
    Number.isInteger(mapping.headerRows) &&
    mapping.headerRows >= 0 &&
    Number.isInteger(mapping.date) &&
    exists(mapping.date) &&
    DATE_FORMATS.includes(mapping.dateFormat) &&
    [mapping.amount, mapping.debit, mapping.credit, mapping.currency, ...mapping.description].every(exists) &&
    sums.length > 0 &&
    !sums.includes(mapping.date) &&
    // Сума зі знаком і пара колонок разом не бувають; витрати й надходження — різні колонки.
    (mapping.amount === null || (mapping.debit === null && mapping.credit === null)) &&
    (mapping.debit === null || mapping.debit !== mapping.credit) &&
    (mapping.currency === null || (mapping.currency !== mapping.date && !sums.includes(mapping.currency)))
  )
}

export interface StatementColumn {
  index: number
  /** Назва з рядка заголовка; порожня, коли заголовка немає або клітинка порожня. */
  name: string
  /** Перше непорожнє значення з рядків даних. */
  sample: string
}

/**
 * Колонки виписки для вибору вручну: назва з останнього з `headerRows` рядків і зразок значення з даних.
 * Колонки, порожні і в заголовку, і в даних, пропускаються.
 */
export function statementColumns(rows: readonly (readonly string[])[], headerRows: number): StatementColumn[] {
  const header = headerRows > 0 ? (rows[headerRows - 1] ?? []) : []
  const sample = rows.slice(Math.max(0, headerRows), Math.max(0, headerRows) + SAMPLE_ROWS)
  const width = Math.max(header.length, 0, ...sample.map((row) => row.length))
  const columns: StatementColumn[] = []
  for (let index = 0; index < width; index++) {
    const name = header[index] ?? ''
    const value = sample.find((row) => (row[index] ?? '') !== '')?.[index] ?? ''
    if (name !== '' || value !== '') columns.push({ index, name, sample: value })
  }
  return columns
}

/** Скільки колонок у виписці: найдовший із рядка заголовка й перших рядків даних. */
export function statementWidth(rows: readonly (readonly string[])[], headerRows: number): number {
  const from = Math.max(0, headerRows - 1)
  return Math.max(0, ...rows.slice(from, from + SAMPLE_ROWS + 1).map((row) => row.length))
}

/**
 * Підпис формату виписки: нормалізовані назви колонок заголовка (останнього з `headerRows` рядків) через `|`,
 * без регістру, діакритики, цифр і розділових знаків. За ним телефон пам'ятає виправлену відповідність колонок
 * для цього банку. Виписка без заголовка має підпис із кількості колонок: `#11`.
 */
export function mappingKey(rows: readonly (readonly string[])[], headerRows: number): string {
  const header = headerRows > 0 ? rows[headerRows - 1] : undefined
  if (!header) return `#${rows[0]?.length ?? 0}`
  return header.map((cell) => fold(cell).split(/[^\p{L}]+/u).filter((word) => word !== '').join(' ')).join('|')
}

/* ---------- Рядки виписки ---------- */

export interface StatementLine {
  /** Номер рядка у файлі (від 1), для повідомлень: це `rows[line - 1]`, тож порожні рядки файлу не рахуються. */
  line: number
  date: IsoDate
  kind: Kind
  /** Додатне ціле в мінімальних одиницях валюти. */
  amount: number
  /** Код валюти з виписки (великими літерами); null — колонки валюти немає. */
  currency: string | null
  description: string
}

/** Чому рядок не став записом: не читається дата чи сума, сума нульова або рядок закороткий. */
export type SkipReason = 'date' | 'amount' | 'zero' | 'short'

export interface StatementRead {
  lines: StatementLine[]
  skipped: { line: number; reason: SkipReason }[]
}

/** Найбільша довжина опису: така сама, як у примітки запису. */
const DESCRIPTION_MAX = 500

/** Непорожні клітинки через « · », без повторів; переноси рядків у клітинці стають пробілами. */
function describe(row: readonly string[], columns: readonly number[]): string {
  const parts: string[] = []
  const seen = new Set<string>()
  for (const c of columns) {
    const part = (row[c] ?? '').replace(/\s+/g, ' ').trim()
    const key = part.toLowerCase()
    if (part === '' || seen.has(key)) continue
    seen.add(key)
    parts.push(part)
  }
  const text = parts.join(' · ')
  if (text.length <= DESCRIPTION_MAX) return text
  // Пара сурогатів (емодзі) навпіл не розрізається.
  const end = /[\ud800-\udbff]/.test(text[DESCRIPTION_MAX - 1]!) ? DESCRIPTION_MAX - 1 : DESCRIPTION_MAX
  return text.slice(0, end).trimEnd()
}

/**
 * Перетворює рядки на записи. `decimalsOf(currency)` каже, скільки знаків після коми має валюта (null — валюта виписки).
 * Опис — непорожні клітинки вибраних колонок через « · », без повторів, обрізаний до 500 знаків.
 *
 * Сума зі знаком: від'ємна — витрата, додатна — надходження. Дві колонки: вид визначає заповнена, знак у ній не важить;
 * якщо заповнені обидві, береться різниця. Рядок без дати чи суми, з нульовою сумою або коротший за потрібні колонки
 * до записів не потрапляє й лишається у `skipped` з причиною.
 */
export function readStatement(
  rows: readonly (readonly string[])[],
  mapping: ColumnMapping,
  decimalsOf: (currency: string | null) => number,
): StatementRead {
  const lines: StatementLine[] = []
  const skipped: StatementRead['skipped'] = []
  // Без дати й хоч однієї колонки суми рядок не прочитати; опису й валюти може й не бути.
  const sums = mapping.amount !== null ? [mapping.amount] : [mapping.debit, mapping.credit].filter((c) => c !== null)
  const needed = Math.max(mapping.date, sums.length > 0 ? Math.min(...sums) : 0) + 1
  for (let i = Math.max(0, mapping.headerRows); i < rows.length; i++) {
    const row = rows[i]!
    const line = i + 1
    const skip = (reason: SkipReason) => skipped.push({ line, reason })
    if (row.length < needed) {
      skip('short')
      continue
    }
    const date = parseStatementDate(row[mapping.date] ?? '', mapping.dateFormat)
    if (date === null) {
      skip('date')
      continue
    }
    const code = mapping.currency === null ? '' : (row[mapping.currency] ?? '').toUpperCase()
    const currency = /^[A-Z]{3}$/.test(code) ? code : null
    const decimals = decimalsOf(currency)
    let signed: number | null
    if (mapping.amount !== null) signed = parseStatementAmount(row[mapping.amount] ?? '', decimals)
    else {
      const side = (column: number | null) => {
        const cell = column === null ? '' : (row[column] ?? '')
        return cell === '' ? 0 : parseStatementAmount(cell, decimals)
      }
      const out = side(mapping.debit)
      const into = side(mapping.credit)
      const empty = [mapping.debit, mapping.credit].every((c) => c === null || (row[c] ?? '') === '')
      signed = empty || out === null || into === null ? null : Math.abs(into) - Math.abs(out)
    }
    if (signed === null) skip('amount')
    else if (signed === 0) skip('zero')
    else {
      const kind: Kind = signed < 0 ? 'expense' : 'income'
      lines.push({ line, date, kind, amount: Math.abs(signed), currency, description: describe(row, mapping.description) })
    }
  }
  return { lines, skipped }
}

/**
 * Чи перший рядок після заголовка читається як операція: у ньому є дата й ненульова сума.
 * Так відрізняють виписку без заголовка від виписки з тією самою кількістю колонок, де перший рядок — назви колонок.
 */
export function readsFirstRow(rows: readonly (readonly string[])[], mapping: ColumnMapping): boolean {
  const first = rows[Math.max(0, mapping.headerRows)]
  return first !== undefined && readStatement([first], { ...mapping, headerRows: 0 }, () => 2).lines.length === 1
}

/* ---------- Можливі дублі ---------- */

type Existing = Pick<Transaction, 'date' | 'kind' | 'amount' | 'currency' | 'deleted'>

/** На скільки днів дата у виписці може розійтися з датою вже внесеного запису: оплату карткою банк проводить за день-три. */
export const DUPLICATE_DAYS = 3

/**
 * Рядки, схожі на вже внесені записи: номер рядка (`line`) → дата схожого запису. Схожий — це той самий вид, сума
 * й валюта (`null` у виписці = `baseCurrency`) і дата, що відрізняється не більше ніж на `nearDays` днів.
 *
 * Кожен наявний запис «покриває» лише один рядок: дві однакові покупки за день при одному наявному записі дають
 * один можливий дубль. Спершу розбираються збіги день у день, потім найближчі за датою; за рівної відстані —
 * раніший запис. Видалені записи не рахуються.
 */
export function findStatementDuplicates(
  lines: readonly StatementLine[],
  existing: readonly Existing[],
  baseCurrency: string,
  nearDays = DUPLICATE_DAYS,
): Map<number, IsoDate> {
  const keyOf = (kind: Kind, amount: number, currency: string) => `${kind}|${amount}|${currency}`
  // Дати наявних записів із тими самими видом, сумою й валютою; використана дата з переліку зникає.
  const free = new Map<string, IsoDate[]>()
  for (const record of existing) {
    if (record.deleted) continue
    const key = keyOf(record.kind, record.amount, record.currency)
    const dates = free.get(key)
    if (dates) dates.push(record.date)
    else free.set(key, [record.date])
  }
  const duplicates = new Map<number, IsoDate>()
  const later: { line: StatementLine; dates: IsoDate[] }[] = []
  for (const line of lines) {
    const dates = free.get(keyOf(line.kind, line.amount, line.currency ?? baseCurrency))
    if (!dates) continue
    const same = dates.indexOf(line.date)
    if (same < 0) later.push({ line, dates })
    else {
      duplicates.set(line.line, line.date)
      dates.splice(same, 1)
    }
  }
  if (nearDays <= 0) return duplicates
  later.sort((a, b) => (a.line.date !== b.line.date ? (a.line.date < b.line.date ? -1 : 1) : a.line.line - b.line.line))
  for (const { line, dates } of later) {
    let best = -1
    let bestGap = Infinity
    dates.forEach((date, i) => {
      const gap = Math.abs(diffDays(date, line.date))
      if (gap > nearDays) return
      if (gap < bestGap || (gap === bestGap && date < dates[best]!)) {
        best = i
        bestGap = gap
      }
    })
    if (best < 0) continue
    duplicates.set(line.line, dates[best]!)
    dates.splice(best, 1)
  }
  return duplicates
}

/* ---------- Підказка типу ---------- */

type Noted = Pick<Transaction, 'note' | 'categoryId' | 'kind' | 'deleted'>

/** Слова, що є майже в кожному рядку виписки й нічого не кажуть про покупку: вид операції, форма товариства, прийменники. */
const NOISE_WORDS = new Set(
  tokens(
    'kártyás kártya bankkártya vásárlás fizetés tranzakció átutalás utalás terhelés jóváírás közlemény kft zrt nyrt bt és az egy ' +
      'card payment purchase transaction transfer pos online ltd llc inc gmbh the and for from to of at in on ' +
      'оплата покупка переказ платіж картка картки карткою тов фоп за на від до та із зі для huf eur usd uah',
  ),
)

/** Нормалізовані слова тексту: без цифр, дат і кодів (усе, де є цифра), розділових знаків, регістру й діакритики. */
function wordsOf(text: string): Set<string> {
  return new Set(tokens(text).filter((word) => word.length > 1 && !/\p{N}/u.test(word) && !NOISE_WORDS.has(word)))
}

/**
 * Підпис опису: його значущі слова за абеткою. Рядки з тим самим підписом — та сама крамниця чи той самий платіж,
 * хоч номер картки, дата й сума в описі різні. Порожній підпис — в описі немає жодного значущого слова.
 */
export function descriptionKey(description: string): string {
  return [...wordsOf(description)].sort().join(' ')
}

interface NoteIndex {
  /** Тип кожної примітки, у якій є хоч одне слово. */
  categories: string[]
  /** Сумарна вага слів кожної такої примітки. */
  weights: number[]
  /** Слово → його вага (слово одного типу важить більше за те, що трапляється в багатьох) і номери приміток із ним. */
  words: Map<string, { weight: number; notes: number[]; types: Set<string> }>
  /** Вага слова, якого немає в жодній примітці: така сама, як у слова одного типу. */
  unknown: number
  /** Робочий масив одного пошуку: вага слів примітки, спільних з описом. Між пошуками в ньому самі нулі. */
  shared: Float64Array
}

function buildNoteIndex(history: readonly Noted[], kind: Kind): NoteIndex {
  const categories: string[] = []
  const words: NoteIndex['words'] = new Map()
  for (const record of history) {
    if (record.deleted || record.kind !== kind) continue
    const own = wordsOf(record.note)
    if (own.size === 0) continue
    for (const word of own) {
      const entry = words.get(word)
      if (entry) {
        entry.notes.push(categories.length)
        entry.types.add(record.categoryId)
      } else words.set(word, { weight: 0, notes: [categories.length], types: new Set([record.categoryId]) })
    }
    categories.push(record.categoryId)
  }
  const types = new Set(categories).size
  const weights = categories.map(() => 0)
  for (const entry of words.values()) {
    // Слово, що трапляється в записах багатьох типів («Budapest»), важить мало. Назва крамниці, записи якої завжди
    // одного типу, важить найбільше, хоч би скільки тих записів було. Вага завжди більша за нуль.
    entry.weight = Math.log((types + 1) / entry.types.size)
    for (const at of entry.notes) weights[at] = weights[at]! + entry.weight
  }
  return { categories, weights, words, unknown: Math.log(types + 1), shared: new Float64Array(categories.length) }
}

/** Індекс слів будується раз на список записів: для виписки з сотень рядків історія та сама. */
const noteIndexes = new WeakMap<readonly Noted[], { size: number; byKind: Partial<Record<Kind, NoteIndex>> }>()

function noteIndex(history: readonly Noted[], kind: Kind): NoteIndex {
  let cached = noteIndexes.get(history)
  if (!cached || cached.size !== history.length) noteIndexes.set(history, (cached = { size: history.length, byKind: {} }))
  return (cached.byKind[kind] ??= buildNoteIndex(history, kind))
}

/**
 * Найменша схожість, за якої примітка ще вважається схожою на опис. Одного спільного слова з двох («Minta bolt»
 * і «Minta kávézó») для цього замало: хибна підказка гірша за чесне «тип не впізнано».
 */
const MIN_SIMILARITY = 0.55
/** Найсхожіші — ті, що не гірші за найкращу більш ніж на п'яту частину. */
const CLOSE_SHARE = 0.8

/**
 * Тип за схожими попередніми записами: порівнюються нормалізовані слова опису й приміток (без цифр, дат, кодів карток,
 * розділових знаків; регістр і діакритика не важать); береться тип, що найчастіше трапляється серед найсхожіших записів
 * того самого виду. null — нічого схожого.
 *
 * Схожість — частка спільних слів у примітці й в описі; слова, що трапляються в записах одного типу, важать більше
 * за ті, що є в записах багатьох типів. Слово опису, якого в історії немає зовсім (нова крамниця, інше місто), важить
 * як слово одного типу й схожість зменшує. За рівної кількості голосів перемагає тип зі схожішими записами,
 * а за повної рівності — той, чий запис стоїть в історії раніше.
 *
 * Індекс слів запам'ятовується для того самого масиву `history` й тієї самої його довжини: коли записи змінено
 * на місці, слід передати новий масив.
 */
export function suggestStatementCategory(description: string, kind: Kind, history: readonly Noted[]): string | null {
  const wanted = wordsOf(description)
  if (wanted.size === 0) return null
  const { categories, weights, words, unknown, shared } = noteIndex(history, kind)
  // Примітки, що мають з описом хоч одне спільне слово, і вага цих спільних слів.
  const found: number[] = []
  let total = 0
  for (const word of wanted) {
    const entry = words.get(word)
    total += entry?.weight ?? unknown
    if (!entry) continue
    for (const at of entry.notes) {
      if (shared[at] === 0) found.push(at)
      shared[at] = shared[at]! + entry.weight
    }
  }
  const scores = found.map((at) => shared[at]! / Math.sqrt(total * weights[at]!))
  for (const at of found) shared[at] = 0
  const best = scores.reduce((max, score) => Math.max(max, score), 0)
  if (best < MIN_SIMILARITY) return null
  const votes = new Map<string, { count: number; score: number; first: number }>()
  found.forEach((at, i) => {
    const score = scores[i]!
    if (score < best * CLOSE_SHARE) return
    const categoryId = categories[at]!
    const vote = votes.get(categoryId)
    if (!vote) votes.set(categoryId, { count: 1, score, first: at })
    else {
      vote.count++
      vote.score += score
      vote.first = Math.min(vote.first, at)
    }
  })
  const [winner] = [...votes].sort(([, a], [, b]) => b.count - a.count || b.score - a.score || a.first - b.first)
  return winner?.[0] ?? null
}
