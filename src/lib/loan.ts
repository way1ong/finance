import { isIsoDate, type IsoDate } from './date'

/**
 * Графік погашення кредиту. Кредит у застосунку — плановий платіж з останньою датою; користувач додає
 * до нього залишок боргу на певну дату й річну ставку, а графік показує для кожного платежу, скільки
 * з нього йде на відсотки, скільки зменшує борг і який борг лишається.
 *
 * Гроші — цілі числа в мінімальних одиницях валюти. Ставка — десятковий рядок (`"8.49"`): вона стає
 * цілим числом, а відсотки рахуються через BigInt, тож похибки дробових чисел тут немає.
 * Один платіж — один період: відсотки не залежать від того, скільки днів між датами.
 *
 * Поруч із графіком — три розрахунки для форми кредиту: рівний платіж на заданий строк, строк за платежем
 * і ставка за платежем. Усі вони рахують так само, як графік, тож їхні відповіді з ним сходяться.
 * Неправильні дані — `RangeError`; лише `normalizeLoanRate` та `impliedLoanRate` відповідають на них `null`.
 */

/* ---------- Ставка ---------- */

/** Скільки знаків після коми має ставка. */
export const RATE_DECIMALS = 4
/** Найбільша ставка, % річних. */
export const RATE_MAX = 100

/** Ставка цілим числом — у частках 10^−RATE_DECIMALS відсотка: `"7.5"` → 75 000. */
const RATE_SCALE = 10 ** RATE_DECIMALS

const RATE_RE = /^(\d+)(?:\.(\d*))?$/

/** Ставка цілим числом; `null`, якщо рядок не є ставкою. Рахуються набрані знаки, як у сумах: `"7.50000"` — уже забагато. */
function parseRate(text: string): number | null {
  if (typeof text !== 'string') return null
  const m = RATE_RE.exec(text.trim().replace(',', '.'))
  if (!m) return null
  const frac = m[2] ?? ''
  if (frac.length > RATE_DECIMALS) return null
  const scaled = Number(m[1]) * RATE_SCALE + Number(frac.padEnd(RATE_DECIMALS, '0'))
  return scaled <= RATE_MAX * RATE_SCALE ? scaled : null
}

/** Ціле число ставки десятковим рядком без зайвих нулів: 84 900 → `"8.49"`. */
function rateText(scaled: number): string {
  const digits = String(scaled).padStart(RATE_DECIMALS + 1, '0')
  const int = digits.slice(0, -RATE_DECIMALS)
  const frac = digits.slice(-RATE_DECIMALS).replace(/0+$/, '')
  return frac ? `${int}.${frac}` : int
}

/**
 * Приводить введену ставку до десяткового рядка з крапкою: `"7,5"` → `"7.5"`, `"08.490"` → `"8.49"`, `"0"` → `"0"`.
 * `null` — не число, від'ємне, більше за `RATE_MAX` або більше знаків після коми, ніж `RATE_DECIMALS`.
 */
export function normalizeLoanRate(text: string): string | null {
  const scaled = parseRate(text)
  return scaled === null ? null : rateText(scaled)
}

/* ---------- Відсотки в цілих числах ---------- */

/** Умови кредиту: відсотки за період = борг × `rate` ÷ `divisor`. */
interface Terms {
  rate: bigint
  divisor: bigint
}

const termsOf = (rate: number, periodsPerYear: number): Terms => ({
  rate: BigInt(rate),
  divisor: BigInt(RATE_SCALE * 100) * BigInt(periodsPerYear),
})

/** Відсотки за один період, округлені до мінімальної одиниці: половина йде вгору. */
function interestOf(balance: bigint, { rate, divisor }: Terms): bigint {
  return (balance * rate * 2n + divisor) / (divisor * 2n)
}

const isAmount = (value: number) => Number.isSafeInteger(value) && value >= 0
const isCount = (value: number, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= 1 && value <= max

function checkedAmount(value: number, name: string): bigint {
  if (!isAmount(value)) throw new RangeError(`${name} must be a non-negative integer, got ${value}`)
  return BigInt(value)
}

function checkedTerms(ratePercent: string, periodsPerYear: number): Terms {
  const rate = parseRate(ratePercent)
  if (rate === null) throw new RangeError(`invalid loan rate: ${ratePercent}`)
  if (!isCount(periodsPerYear)) throw new RangeError(`periodsPerYear must be a positive integer, got ${periodsPerYear}`)
  return termsOf(rate, periodsPerYear)
}

const MAX_AMOUNT = BigInt(Number.MAX_SAFE_INTEGER)

/** Сума звичайним числом. Надто велика для точного числа — це помилка, а не тихе округлення. */
function toAmount(value: bigint): number {
  if (value > MAX_AMOUNT || value < -MAX_AMOUNT) throw new RangeError('loan amount is too large')
  return Number(value)
}

/* ---------- Графік ---------- */

export interface LoanPayment {
  date: IsoDate
  amount: number
}

export interface LoanRow {
  date: IsoDate
  /** Скільки сплачено цього разу: звично сума платежу, а останнього разу — лише решта боргу з відсотками. */
  payment: number
  interest: number
  /** Частина платежу, що зменшила борг; від'ємна, якщо платіж менший за відсотки. */
  principal: number
  /** Борг після платежу. */
  balance: number
}

export interface LoanSchedule {
  rows: LoanRow[]
  totalPaid: number
  totalInterest: number
  /** Дата платежу, після якого борг дорівнює нулю; null — перелічених платежів не вистачає. */
  payoffDate: IsoDate | null
  /** Борг після останнього з перелічених платежів (0, якщо погашено). */
  remaining: number
  /** Хоч один платіж не покрив відсотків: борг ріс. */
  growing: boolean
}

const byDate = (a: LoanPayment, b: LoanPayment) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)

/**
 * Графік: відсотки за період = борг × ставка ÷ 100 ÷ `periodsPerYear`, округлення до мінімальної одиниці (половина — вгору).
 * Платежі йдуть за зростанням дат; рядки будуються, доки борг більший за нуль; платежі після погашення в графік не потрапляють.
 * Ставка — рядок, який приймає `normalizeLoanRate`. Неправильні дані (нецілі чи від'ємні суми, не ставка, не дата) — `RangeError`.
 */
export function loanSchedule(principal: number, ratePercent: string, payments: readonly LoanPayment[], periodsPerYear = 12): LoanSchedule {
  let balance = checkedAmount(principal, 'principal')
  const terms = checkedTerms(ratePercent, periodsPerYear)
  for (const { date, amount } of payments) {
    if (!isIsoDate(date)) throw new RangeError(`invalid date: ${date}`)
    if (!isAmount(amount)) throw new RangeError(`payment amount must be a non-negative integer, got ${amount}`)
  }

  const rows: LoanRow[] = []
  let totalPaid = 0n
  let totalInterest = 0n
  let payoffDate: IsoDate | null = null
  let growing = false
  // Сортування стійке: платежі з однаковою датою лишаються в тому порядку, в якому їх передано.
  for (const { date, amount } of [...payments].sort(byDate)) {
    if (balance === 0n) break
    const interest = interestOf(balance, terms)
    const due = balance + interest
    const payment = BigInt(amount) < due ? BigInt(amount) : due
    balance = due - payment
    totalPaid += payment
    totalInterest += interest
    if (payment < interest) growing = true
    if (balance === 0n) payoffDate = date
    rows.push({
      date,
      payment: toAmount(payment),
      interest: toAmount(interest),
      principal: toAmount(payment - interest),
      balance: toAmount(balance),
    })
  }
  return { rows, totalPaid: toAmount(totalPaid), totalInterest: toAmount(totalInterest), payoffDate, remaining: toAmount(balance), growing }
}

/* ---------- Платіж, строк і ставка ---------- */

/** Запобіжник від зіпсованих даних: тисяча років щомісячних платежів. На довший строк платіж і ставка не рахуються. */
const COUNT_MAX = 12_000
/** Крок, з яким `impliedLoanRate` шукає ставку, у частках `RATE_SCALE`: 0,01 відсотка. */
const IMPLIED_STEP = RATE_SCALE / 100

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b

/**
 * Скільки рівних платежів `payment` доводять борг до нуля; `null` — більше ніж `max` або ніколи.
 * Платіж, не більший за відсотки, боргу не зменшує ні тепер, ні далі: тоді відповідь відома одразу.
 */
function countToZero(balance: bigint, payment: bigint, terms: Terms, max: number): number | null {
  let count = 0
  while (balance > 0n) {
    const interest = interestOf(balance, terms)
    if (payment <= interest || count >= max) return null
    balance += interest - payment
    count += 1
  }
  return count
}

/**
 * Рівний (ануїтетний) платіж, що гасить борг за `count` платежів, округлений угору до мінімальної одиниці.
 * Ставка 0 → `principal / count` угору. Графік із `count` таких платежів завжди доходить до нуля: коли через
 * округлення відсотків платежу за формулою бракує, він на одну мінімальну одиницю більший.
 * Платежів — від 1 до 12 000; неправильні дані — `RangeError`.
 */
export function annuityPayment(principal: number, ratePercent: string, count: number, periodsPerYear = 12): number {
  const debt = checkedAmount(principal, 'principal')
  const terms = checkedTerms(ratePercent, periodsPerYear)
  if (!isCount(count, COUNT_MAX)) throw new RangeError(`count must be an integer from 1 to ${COUNT_MAX}, got ${count}`)
  const n = BigInt(count)
  let payment = ceilDiv(debt, n)
  if (terms.rate > 0n) {
    // Формула ануїтету в цілих числах: борг × i × (1 + i)ⁿ ÷ ((1 + i)ⁿ − 1), де i = rate ÷ divisor.
    const grown = (terms.divisor + terms.rate) ** n
    payment = ceilDiv(debt * terms.rate * grown, terms.divisor * (grown - terms.divisor ** n))
  }
  // Відсотки в графіку округлюються щоразу, тож платежу за формулою буває замало на одну одиницю.
  while (countToZero(debt, payment, terms, count) === null) payment += 1n
  return toAmount(payment)
}

/**
 * Скільки платежів сумою `payment` потрібно, щоб погасити борг; `null` — платіж не більший за відсотки,
 * тож борг не зменшується, або потрібно більше ніж `max` (типово 1200) платежів. Неправильні дані — `RangeError`.
 */
export function paymentsToPayOff(principal: number, ratePercent: string, payment: number, periodsPerYear = 12, max = 1200): number | null {
  const debt = checkedAmount(principal, 'principal')
  const terms = checkedTerms(ratePercent, periodsPerYear)
  const amount = checkedAmount(payment, 'payment')
  if (!isAmount(max)) throw new RangeError(`max must be a non-negative integer, got ${max}`)
  return countToZero(debt, amount, terms, max)
}

/**
 * Ставка (% річних, рядок із двома знаками щонайбільше, без зайвих нулів), за якої `count` платежів сумою `payment`
 * гасять борг: найбільша така в межах 0…`RATE_MAX` із кроком 0,01, пошук діленням навпіл. Коли платежів вистачає
 * й за `RATE_MAX`, це `RATE_MAX`. `null` — навіть за нульової ставки платежів не вистачає або дані неправильні
 * (зокрема боргу немає чи платежів більше ніж 12 000).
 */
export function impliedLoanRate(principal: number, payment: number, count: number, periodsPerYear = 12): string | null {
  if (!isCount(principal) || !isAmount(payment) || !isCount(count, COUNT_MAX) || !isCount(periodsPerYear)) return null
  const debt = BigInt(principal)
  const amount = BigInt(payment)
  const enough = (rate: number) => countToZero(debt, amount, termsOf(rate * IMPLIED_STEP, periodsPerYear), count) !== null
  if (!enough(0)) return null
  // Що більша ставка, то пізніше гаситься борг: шукаємо найбільшу, за якої платежів іще вистачає.
  let low = 0
  let high = (RATE_MAX * RATE_SCALE) / IMPLIED_STEP
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (enough(middle)) low = middle
    else high = middle - 1
  }
  return rateText(low * IMPLIED_STEP)
}
