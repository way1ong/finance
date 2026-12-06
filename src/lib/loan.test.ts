import { describe, expect, it } from 'vitest'
import { toIso } from './date'
import {
  RATE_DECIMALS,
  RATE_MAX,
  annuityPayment,
  impliedLoanRate,
  loanSchedule,
  normalizeLoanRate,
  paymentsToPayOff,
  type LoanPayment,
  type LoanSchedule,
} from './loan'

/** Дати платежів: 8-го числа щомісяця, перший — у січні 2027-го. */
const dates = (count: number) => Array.from({ length: count }, (_, i) => toIso(2027 + Math.floor(i / 12), (i % 12) + 1, 8))
/** `count` однакових платежів. */
const equal = (amount: number, count: number): LoanPayment[] => dates(count).map((date) => ({ date, amount }))
const lastRow = (schedule: LoanSchedule) => schedule.rows[schedule.rows.length - 1]!
/** Відсотки першого періоду. Платіж дорівнює боргу, щоб і найбільший борг після нього вміщався в точне число. */
const firstInterest = (principal: number, rate: string, periodsPerYear = 12) =>
  loanSchedule(principal, rate, equal(principal, 1), periodsPerYear).rows[0]!.interest

/** Кредити, схожі на справжні: борг у мінімальних одиницях, ставка, кількість щомісячних платежів і ануїтетний платіж. */
const loans = [
  // Приклад, який перевірено руками, й іпотека у форинтах.
  [1_200_000, '12', 12, 106_619],
  [12_500_000, '7.5', 240, 100_700],
  [35_000_000, '6.99', 360, 232_621],
  [45_000_000, '3', 300, 213_396],
  [8_000_000, '5.5', 120, 86_822],
  // Кредити в євро, суми в центах: 35 000,00 €, 18 500,00 €, 20 000,00 €, 15 000,00 € і 2 500,00 €.
  [3_500_000, '8.49', 84, 55_411],
  [1_850_000, '4.25', 60, 34_280],
  [2_000_000, '15.9', 36, 70_216],
  [1_500_000, '24.9', 48, 49_653],
  [250_000, '9.9', 24, 11_525],
] as const

/** Сітка для властивостей: від мінімальної одиниці до найбільшої суми запису, від 0% до 100%, від одного платежу до тридцяти років. */
const principals = [1, 99, 1_000, 100_000, 2_499_999, 12_500_000, 35_000_000, 99_999_999_999]
const rates = ['0', '0.01', '1', '3.5', '7.5', '8.49', '12', '24.9', '100']
const counts = [1, 2, 3, 6, 12, 36, 60, 120, 240, 360]
const grid = principals.flatMap((principal) =>
  rates.flatMap((rate) => counts.map((count) => ({ principal, rate, count, label: `${principal} під ${rate}% на ${count} платежів` }))),
)

describe('ставка кредиту', () => {
  it('має щонайбільше чотири знаки після коми й не перевищує ста відсотків', () => {
    expect(RATE_DECIMALS).toBe(4)
    expect(RATE_MAX).toBe(100)
  })

  it('кома стає крапкою, зайві нулі зникають', () => {
    expect(normalizeLoanRate('7,5')).toBe('7.5')
    expect(normalizeLoanRate('08.490')).toBe('8.49')
    expect(normalizeLoanRate('0')).toBe('0')
    expect(normalizeLoanRate('12')).toBe('12')
    expect(normalizeLoanRate('007')).toBe('7')
    expect(normalizeLoanRate('0,00')).toBe('0')
    expect(normalizeLoanRate('10,0')).toBe('10')
    expect(normalizeLoanRate('7.')).toBe('7')
  })

  it('пробіли довкола числа не заважають', () => {
    expect(normalizeLoanRate(' 8,49 ')).toBe('8.49')
    // Нерозривні пробіли, які ставить клавіатура чи вставлення з буфера.
    expect(normalizeLoanRate('\u00a07,5\u202f')).toBe('7.5')
    expect(normalizeLoanRate('\t12\n')).toBe('12')
  })

  it('приймає крайні значення: чотири знаки після коми й сто відсотків', () => {
    expect(normalizeLoanRate('0,0001')).toBe('0.0001')
    expect(normalizeLoanRate('8.4999')).toBe('8.4999')
    expect(normalizeLoanRate('99,9999')).toBe('99.9999')
    expect(normalizeLoanRate('100')).toBe('100')
    expect(normalizeLoanRate('100,0000')).toBe('100')
  })

  it('відхиляє те, що не є числом', () => {
    for (const text of ['', ' ', 'abc', '7.5%', '1e1', '0x10', '7,5,1', '7.5.1', '7 5', '.5', ',', '+7', 'NaN', 'Infinity']) {
      expect(normalizeLoanRate(text), text).toBeNull()
    }
  })

  it('відхиляє від\'ємну ставку й ставку понад сто відсотків', () => {
    for (const text of ['-1', '−7,5', '-0', '100.0001', '100,01', '101', '1000', '99999999999999999999']) {
      expect(normalizeLoanRate(text), text).toBeNull()
    }
  })

  it('відхиляє більше ніж чотири знаки після коми: рахуються набрані знаки, навіть нулі', () => {
    for (const text of ['7.12345', '0,00001', '7.50000', '100.00000']) expect(normalizeLoanRate(text), text).toBeNull()
  })

  it('нормалізована ставка більше не змінюється', () => {
    for (const text of ['7,5', '08.490', '0', '100,0', '0.0001', ' 12 ']) {
      const rate = normalizeLoanRate(text)!
      expect(normalizeLoanRate(rate)).toBe(rate)
    }
  })
})

describe('графік погашення: 1 200 000 під 12% на дванадцять місяців', () => {
  // 12% річних — це рівно 1% на місяць; 106 619 — ануїтетний платіж на дванадцять місяців.
  const schedule = loanSchedule(1_200_000, '12', equal(106_619, 12))

  it('перший платіж: відсотки 12 000, решта зменшує борг', () => {
    // 1 200 000 × 1% = 12 000; 106 619 − 12 000 = 94 619; 1 200 000 − 94 619 = 1 105 381.
    expect(schedule.rows[0]).toEqual({ date: '2027-01-08', payment: 106_619, interest: 12_000, principal: 94_619, balance: 1_105_381 })
  })

  it('другий платіж: відсотки з меншого боргу, округлені до одиниці', () => {
    // 1 105 381 × 1% = 11 053,81 → 11 054; 106 619 − 11 054 = 95 565; 1 105 381 − 95 565 = 1 009 816.
    expect(schedule.rows[1]).toEqual({ date: '2027-02-08', payment: 106_619, interest: 11_054, principal: 95_565, balance: 1_009_816 })
  })

  it('далі відсотків щораз менше, а борг доходить до нуля', () => {
    expect(schedule.rows.map((row) => row.date)).toEqual(dates(12))
    expect(schedule.rows.map((row) => row.interest)).toEqual([
      12_000, 11_054, 10_098, 9_133, 8_158, 7_173, 6_179, 5_175, 4_160, 3_136, 2_101, 1_056,
    ])
    expect(schedule.rows.map((row) => row.balance)).toEqual([
      1_105_381, 1_009_816, 913_295, 815_809, 717_348, 617_902, 517_462, 416_018, 313_559, 210_076, 105_558, 0,
    ])
  })

  it('останній платіж — лише решта боргу з відсотками', () => {
    // 105 558 + 1 056 = 106 614: на п'ять менше за звичний платіж.
    expect(schedule.rows[11]).toEqual({ date: '2027-12-08', payment: 106_614, interest: 1_056, principal: 105_558, balance: 0 })
    expect(schedule).toMatchObject({ payoffDate: '2027-12-08', remaining: 0, growing: false })
  })

  it('усі відсотки — це сплачене понад борг', () => {
    expect(schedule.totalPaid).toBe(11 * 106_619 + 106_614)
    expect(schedule.totalInterest).toBe(79_423)
    expect(schedule.totalInterest).toBe(schedule.totalPaid - 1_200_000)
  })

  it('у кожному рядку платіж — це відсотки й погашена частина, а борг зменшується на цю частину', () => {
    let balance = 1_200_000
    for (const row of schedule.rows) {
      expect(row.interest + row.principal).toBe(row.payment)
      expect(balance - row.principal).toBe(row.balance)
      balance = row.balance
    }
  })
})

describe('графік погашення: кінець кредиту', () => {
  it('платежі після погашення в графік не потрапляють', () => {
    const schedule = loanSchedule(1_200_000, '12', equal(106_619, 15))
    expect(schedule.rows).toHaveLength(12)
    expect(schedule).toMatchObject({ payoffDate: '2027-12-08', totalPaid: 1_279_423, totalInterest: 79_423, remaining: 0 })
  })

  it('платіж, рівний боргу з відсотками, гасить кредит, а на одиницю менший — ні', () => {
    // 100 000 під 12%: відсотки за місяць — 1 000.
    expect(loanSchedule(100_000, '12', equal(101_000, 1))).toEqual({
      rows: [{ date: '2027-01-08', payment: 101_000, interest: 1_000, principal: 100_000, balance: 0 }],
      totalPaid: 101_000,
      totalInterest: 1_000,
      payoffDate: '2027-01-08',
      remaining: 0,
      growing: false,
    })
    expect(loanSchedule(100_000, '12', equal(100_999, 1))).toMatchObject({ payoffDate: null, remaining: 1, totalPaid: 100_999 })
  })

  it('платежів не вистачає: дати погашення немає, а борг після останнього платежу відомий', () => {
    const schedule = loanSchedule(1_200_000, '12', equal(106_619, 3))
    expect(schedule.rows).toHaveLength(3)
    expect(schedule).toMatchObject({ payoffDate: null, remaining: 913_295, totalPaid: 319_857, totalInterest: 33_152, growing: false })
    // Сплачене без відсотків — це погашена частина боргу.
    expect(schedule.totalPaid - schedule.totalInterest).toBe(1_200_000 - 913_295)
  })

  it('достроковий платіж зменшує відсотки наступних місяців і наближає кінець', () => {
    const payments = equal(106_619, 12).map((payment, i) => (i === 1 ? { ...payment, amount: 606_619 } : payment))
    const schedule = loanSchedule(1_200_000, '12', payments)
    expect(schedule.rows.map((row) => [row.payment, row.interest, row.balance])).toEqual([
      [106_619, 12_000, 1_105_381],
      [606_619, 11_054, 509_816],
      [106_619, 5_098, 408_295],
      [106_619, 4_083, 305_759],
      [106_619, 3_058, 202_198],
      [106_619, 2_022, 97_601],
      [98_577, 976, 0],
    ])
    expect(schedule).toMatchObject({ payoffDate: '2027-07-08', totalPaid: 1_238_291, totalInterest: 38_291 })
  })

  it('без платежів графік порожній, а борг лишається', () => {
    expect(loanSchedule(1_200_000, '12', [])).toEqual({
      rows: [],
      totalPaid: 0,
      totalInterest: 0,
      payoffDate: null,
      remaining: 1_200_000,
      growing: false,
    })
  })

  it('нульовий борг: порожній графік без дати погашення', () => {
    expect(loanSchedule(0, '12', equal(106_619, 12))).toEqual({
      rows: [],
      totalPaid: 0,
      totalInterest: 0,
      payoffDate: null,
      remaining: 0,
      growing: false,
    })
  })

  it('нульова ставка: відсотків немає, останній платіж — решта боргу', () => {
    const schedule = loanSchedule(1_000, '0', equal(334, 5))
    expect(schedule.rows.map((row) => [row.payment, row.interest, row.principal, row.balance])).toEqual([
      [334, 0, 334, 666],
      [334, 0, 334, 332],
      [332, 0, 332, 0],
    ])
    expect(schedule).toMatchObject({ totalPaid: 1_000, totalInterest: 0, payoffDate: '2027-03-08' })
  })
})

describe('графік погашення: борг росте', () => {
  it('платіж, менший за відсотки: несплачені відсотки додаються до боргу', () => {
    // Відсотки 12 000, сплачено 10 000: борг виріс на 2 000, і наступні відсотки вже з більшого боргу.
    const schedule = loanSchedule(1_200_000, '12', equal(10_000, 2))
    expect(schedule.rows).toEqual([
      { date: '2027-01-08', payment: 10_000, interest: 12_000, principal: -2_000, balance: 1_202_000 },
      { date: '2027-02-08', payment: 10_000, interest: 12_020, principal: -2_020, balance: 1_204_020 },
    ])
    expect(schedule).toMatchObject({ growing: true, payoffDate: null, remaining: 1_204_020, totalPaid: 20_000, totalInterest: 24_020 })
  })

  it('платіж, рівний відсоткам: борг стоїть на місці й не росте', () => {
    const schedule = loanSchedule(1_200_000, '12', equal(12_000, 3))
    expect(schedule.rows.map((row) => [row.principal, row.balance])).toEqual([
      [0, 1_200_000],
      [0, 1_200_000],
      [0, 1_200_000],
    ])
    expect(schedule).toMatchObject({ growing: false, payoffDate: null, remaining: 1_200_000, totalInterest: 36_000 })
  })

  it('пропущений місяць — платіж із нульовою сумою; позначка, що борг ріс, лишається й після погашення', () => {
    const schedule = loanSchedule(1_200_000, '12', [
      { date: '2027-01-08', amount: 0 },
      { date: '2027-02-08', amount: 2_000_000 },
    ])
    // 1 212 000 × 1% = 12 120; останній платіж — борг із відсотками.
    expect(schedule.rows).toEqual([
      { date: '2027-01-08', payment: 0, interest: 12_000, principal: -12_000, balance: 1_212_000 },
      { date: '2027-02-08', payment: 1_224_120, interest: 12_120, principal: 1_212_000, balance: 0 },
    ])
    expect(schedule).toMatchObject({ growing: true, payoffDate: '2027-02-08', totalPaid: 1_224_120, totalInterest: 24_120 })
  })

  it('без відсотків нульовий платіж боргу не збільшує', () => {
    expect(loanSchedule(1_000, '0', equal(0, 2))).toMatchObject({ growing: false, remaining: 1_000, totalPaid: 0, totalInterest: 0 })
  })
})

describe('графік погашення: порядок платежів', () => {
  it('платежі впорядковуються за датою, а переданий список не змінюється', () => {
    const payments: readonly LoanPayment[] = Object.freeze([
      { date: '2027-03-08', amount: 300 },
      { date: '2027-01-08', amount: 100 },
      { date: '2027-02-08', amount: 200 },
    ])
    const schedule = loanSchedule(10_000, '0', payments)
    expect(schedule.rows.map((row) => [row.date, row.payment, row.balance])).toEqual([
      ['2027-01-08', 100, 9_900],
      ['2027-02-08', 200, 9_700],
      ['2027-03-08', 300, 9_400],
    ])
    expect(payments.map((payment) => payment.date)).toEqual(['2027-03-08', '2027-01-08', '2027-02-08'])
  })

  it('платежі з однаковою датою лишаються в порядку списку, і кожен закриває свій період', () => {
    const schedule = loanSchedule(100_000, '12', [
      { date: '2027-02-08', amount: 3_000 },
      { date: '2027-01-08', amount: 1_000 },
      { date: '2027-01-08', amount: 2_000 },
    ])
    expect(schedule.rows.map((row) => [row.date, row.payment, row.interest, row.balance])).toEqual([
      ['2027-01-08', 1_000, 1_000, 100_000],
      ['2027-01-08', 2_000, 1_000, 99_000],
      ['2027-02-08', 3_000, 990, 96_990],
    ])
  })

  it('порядок передачі не впливає на графік', () => {
    const payments = equal(106_619, 12)
    expect(loanSchedule(1_200_000, '12', [...payments].reverse())).toEqual(loanSchedule(1_200_000, '12', payments))
  })
})

describe('графік погашення: відсотки', () => {
  it('округлюються до мінімальної одиниці, половина йде вгору', () => {
    // 6% річних — 0,5% на місяць: 100 → 0,5; 99 → 0,495; 300 → 1,5; 299 → 1,495.
    expect(firstInterest(100, '6')).toBe(1)
    expect(firstInterest(99, '6')).toBe(0)
    expect(firstInterest(101, '6')).toBe(1)
    expect(firstInterest(300, '6')).toBe(2)
    expect(firstInterest(299, '6')).toBe(1)
    expect(firstInterest(1, '6')).toBe(0)
  })

  it('рахуються точно там, де дробові числа помиляються', () => {
    // 12 000 × 4,35% ÷ 12 = 43,5 рівно, а дробові числа дають 43,49999999999999 й округлюють униз.
    expect(Math.round((12_000 * 4.35) / 100 / 12)).toBe(43)
    expect(firstInterest(12_000, '4.35')).toBe(44)
    expect(firstInterest(60_000, '4.35')).toBe(218)
    // 35 000,00 € під 8,49%: 3 500 000 × 8,49% ÷ 12 = 24 762,5 → 24 763.
    expect(firstInterest(3_500_000, '8.49')).toBe(24_763)
  })

  it('великі суми рахуються без втрати точності', () => {
    // 9 000 000 000 000 150 × 1% = 90 000 000 000 001,5 → половина вгору; дробові числа дають …001,48.
    const principal = 9_000_000_000_000_150
    expect(Math.round((principal * 12) / 100 / 12)).toBe(90_000_000_000_001)
    expect(loanSchedule(principal, '12', equal(principal, 1)).rows[0]).toEqual({
      date: '2027-01-08',
      payment: principal,
      interest: 90_000_000_000_002,
      principal: 8_910_000_000_000_148,
      balance: 90_000_000_000_002,
    })
    // 9 000 000 000 000 212 × 8,49% ÷ 12 = 63 675 000 000 001,4999: униз, хоч дробові числа й бачать тут …001,51.
    expect(firstInterest(9_000_000_000_000_212, '8.49')).toBe(63_675_000_000_001)
  })

  it('ставка з чотирма знаками після коми враховується повністю', () => {
    // 12 000 000 × 0,0001% ÷ 12 = 1; 600 000 000 × 8,4999% ÷ 12 = 4 249 950.
    expect(firstInterest(12_000_000, '0.0001')).toBe(1)
    expect(firstInterest(600_000_000, '8.4999')).toBe(4_249_950)
    expect(firstInterest(600_000_000, '8.5')).toBe(4_250_000)
  })

  it('річна ставка ділиться на кількість платежів на рік', () => {
    expect(firstInterest(1_200_000, '12')).toBe(12_000)
    expect(firstInterest(1_200_000, '12', 12)).toBe(12_000)
    expect(firstInterest(1_200_000, '12', 4)).toBe(36_000)
    expect(firstInterest(1_200_000, '12', 2)).toBe(72_000)
    expect(firstInterest(1_200_000, '12', 1)).toBe(144_000)
    // 144 000 ÷ 52 = 2 769,23.
    expect(firstInterest(1_200_000, '12', 52)).toBe(2_769)
  })

  it('ставку можна передати так, як її ввели', () => {
    const payments = equal(55_411, 84)
    expect(loanSchedule(3_500_000, ' 8,49 ', payments)).toEqual(loanSchedule(3_500_000, '8.49', payments))
    expect(loanSchedule(3_500_000, '08.4900', payments)).toEqual(loanSchedule(3_500_000, '8.49', payments))
  })
})

describe('графік погашення: кредити, схожі на справжні', () => {
  it('іпотека 12 500 000 Ft під 7,5% на двадцять років', () => {
    const schedule = loanSchedule(12_500_000, '7.5', equal(100_700, 240))
    expect(schedule.rows).toHaveLength(240)
    // 12 500 000 × 7,5% ÷ 12 = 78 125.
    expect(schedule.rows[0]).toEqual({ date: '2027-01-08', payment: 100_700, interest: 78_125, principal: 22_575, balance: 12_477_425 })
    expect(schedule.rows[1]).toEqual({ date: '2027-02-08', payment: 100_700, interest: 77_984, principal: 22_716, balance: 12_454_709 })
    expect(lastRow(schedule)).toEqual({ date: '2046-12-08', payment: 100_217, interest: 622, principal: 99_595, balance: 0 })
    expect(schedule).toMatchObject({ totalPaid: 24_167_517, totalInterest: 11_667_517, payoffDate: '2046-12-08', remaining: 0 })
  })

  it('35 000,00 € під 8,49% на сім років: суми в центах', () => {
    const schedule = loanSchedule(3_500_000, '8.49', equal(55_411, 84))
    expect(schedule.rows).toHaveLength(84)
    expect(schedule.rows[0]).toEqual({ date: '2027-01-08', payment: 55_411, interest: 24_763, principal: 30_648, balance: 3_469_352 })
    expect(lastRow(schedule)).toEqual({ date: '2033-12-08', payment: 55_312, interest: 389, principal: 54_923, balance: 0 })
    expect(schedule).toMatchObject({ totalPaid: 4_654_425, totalInterest: 1_154_425, payoffDate: '2033-12-08' })
  })

  it('чотири квартальні платежі: 3% за квартал', () => {
    const schedule = loanSchedule(1_200_000, '12', equal(322_833, 4), 4)
    expect(schedule.rows.map((row) => [row.payment, row.interest, row.balance])).toEqual([
      [322_833, 36_000, 913_167],
      [322_833, 27_395, 617_729],
      [322_833, 18_532, 313_428],
      [322_831, 9_403, 0],
    ])
    expect(schedule).toMatchObject({ totalPaid: 1_291_330, totalInterest: 91_330 })
  })

  it('підсумки сходяться, хоч які платежі', () => {
    const cases: [number, string, number[]][] = [
      [1_200_000, '12', [0, 50_000, 5, 300_000, 12_000, 0, 900_000, 100_000]],
      [3_500_000, '8.49', [55_411, 0, 0, 1_000_000, 1, 24_000, 3_000_000]],
      [999, '99.9999', [1, 2, 3, 4, 5, 6, 7, 2_000]],
      [12_500_000, '0', [1, 12_499_998, 5]],
      [99_999_999_999, '24.9', [0, 0, 0, 50_000_000_000, 60_000_000_000]],
    ]
    for (const [principal, rate, amounts] of cases) {
      const schedule = loanSchedule(principal, rate, dates(amounts.length).map((date, i) => ({ date, amount: amounts[i]! })))
      let balance = principal
      for (const row of schedule.rows) {
        expect(row.interest + row.principal).toBe(row.payment)
        expect(balance - row.principal).toBe(row.balance)
        balance = row.balance
      }
      expect(schedule.remaining).toBe(balance)
      expect(schedule.totalPaid).toBe(schedule.rows.reduce((sum, row) => sum + row.payment, 0))
      expect(schedule.totalInterest).toBe(schedule.rows.reduce((sum, row) => sum + row.interest, 0))
      expect(schedule.totalPaid - schedule.totalInterest).toBe(principal - schedule.remaining)
      expect(schedule.growing).toBe(schedule.rows.some((row) => row.principal < 0))
      expect(schedule.payoffDate).toBe(schedule.remaining === 0 ? lastRow(schedule).date : null)
    }
  })
})

describe('графік погашення: неправильні дані', () => {
  const payments = equal(106_619, 12)

  it('нецілий, від\'ємний чи надто великий борг', () => {
    for (const principal of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      expect(() => loanSchedule(principal, '12', payments), String(principal)).toThrow(RangeError)
    }
  })

  it('рядок, що не є ставкою', () => {
    for (const rate of ['', 'abc', '-1', '100.01', '7.12345', '12%']) {
      expect(() => loanSchedule(1_200_000, rate, payments), rate).toThrow(RangeError)
    }
    expect(() => loanSchedule(1_200_000, 12 as unknown as string, payments)).toThrow(RangeError)
  })

  it('кількість платежів на рік — не додатне ціле число', () => {
    for (const periodsPerYear of [0, -12, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => loanSchedule(1_200_000, '12', payments, periodsPerYear), String(periodsPerYear)).toThrow(RangeError)
    }
  })

  it('нецілий чи від\'ємний платіж, навіть після погашення', () => {
    for (const amount of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => loanSchedule(1_200_000, '12', [{ date: '2027-01-08', amount }]), String(amount)).toThrow(RangeError)
      // Перший платіж гасить борг, другий у графік не потрапив би, але він однаково неправильний.
      expect(() => loanSchedule(1_000, '12', [...equal(5_000, 1), { date: '2027-02-08', amount }]), String(amount)).toThrow(RangeError)
    }
  })

  it('дата, якої немає в календарі', () => {
    for (const date of ['2027-02-30', '2027-1-8', '08.01.2027', '']) {
      expect(() => loanSchedule(1_200_000, '12', [{ date, amount: 106_619 }]), date).toThrow(RangeError)
    }
  })

  it('неправильні дані — помилка й тоді, коли боргу немає', () => {
    expect(() => loanSchedule(0, 'abc', payments)).toThrow(RangeError)
    expect(() => loanSchedule(0, '12', payments, 0)).toThrow(RangeError)
    expect(() => loanSchedule(0, '12', [{ date: '2027-01-08', amount: -1 }])).toThrow(RangeError)
  })

  it('помилка називає, що саме не так', () => {
    expect(() => loanSchedule(-1, '12', payments)).toThrow(/principal must be a non-negative integer, got -1/)
    expect(() => loanSchedule(1_200_000, '7.12345', payments)).toThrow(/invalid loan rate: 7\.12345/)
    expect(() => loanSchedule(1_200_000, '12', payments, 0)).toThrow(/periodsPerYear must be a positive integer, got 0/)
    const withPayment = (payment: LoanPayment) => () => loanSchedule(1_200_000, '12', [payment])
    expect(withPayment({ date: '2027-01-08', amount: 0.5 })).toThrow(/payment amount must be a non-negative integer, got 0\.5/)
    expect(withPayment({ date: '2027-02-30', amount: 1 })).toThrow(/invalid date: 2027-02-30/)
  })

  it('борг, що не вміщається в точне число, — помилка, а не тихе округлення', () => {
    expect(loanSchedule(Number.MAX_SAFE_INTEGER, '0', equal(1, 1)).remaining).toBe(Number.MAX_SAFE_INTEGER - 1)
    expect(() => loanSchedule(Number.MAX_SAFE_INTEGER, '12', equal(0, 1))).toThrow(/loan amount is too large/)
    expect(() => loanSchedule(Number.MAX_SAFE_INTEGER, '12', equal(0, 1))).toThrow(RangeError)
  })
})

describe('ануїтетний платіж', () => {
  it('1 200 000 під 12% на дванадцять місяців — 106 619', () => {
    // За формулою 106 618,55: округлено вгору.
    expect(annuityPayment(1_200_000, '12', 12)).toBe(106_619)
  })

  it('кредити у форинтах і в євроцентах', () => {
    for (const [principal, rate, count, payment] of loans) {
      expect(annuityPayment(principal, rate, count), `${principal} під ${rate}% на ${count} платежів`).toBe(payment)
    }
  })

  it('не менший за платіж за формулою й більший за нього менш ніж на дві одиниці', () => {
    for (const [principal, rate, count, payment] of loans) {
      const monthly = Number(rate) / 100 / 12
      const formula = (principal * monthly) / (1 - (1 + monthly) ** -count)
      expect(payment).toBeGreaterThanOrEqual(formula - 0.001)
      expect(payment).toBeLessThan(formula + 2)
    }
  })

  it('нульова ставка: борг ділиться на платежі, округлення вгору', () => {
    expect(annuityPayment(1_200, '0', 12)).toBe(100)
    expect(annuityPayment(1_000, '0', 3)).toBe(334)
    expect(annuityPayment(100_000, '0,00', 12)).toBe(8_334)
    expect(annuityPayment(1, '0', 12)).toBe(1)
    expect(annuityPayment(12_500_000, '0', 1)).toBe(12_500_000)
  })

  it('один платіж — борг із відсотками за період', () => {
    expect(annuityPayment(100_000, '12', 1)).toBe(101_000)
    expect(annuityPayment(1_200_000, '12', 1, 1)).toBe(1_344_000)
    // 10 000 під 4%: відсотки 33,33 округлено вгору, хоч графік візьме 33 — останній платіж не більший за ануїтетний.
    expect(annuityPayment(10_000, '4', 1)).toBe(10_034)
    expect(loanSchedule(10_000, '4', equal(10_034, 1)).rows[0]).toMatchObject({ payment: 10_033, interest: 33, balance: 0 })
  })

  it('платіж, що за формулою виходить цілим, зайвої одиниці не отримує', () => {
    // Формула з дробовими числами дає тут 10 050,00000000027 і 201,0000000000054: округлення вгору додало б одиницю.
    expect(annuityPayment(10_000, '6', 1)).toBe(10_050)
    expect(annuityPayment(200, '6', 1)).toBe(201)
    // Два платежі під 1% на місяць: 20 100 × 1,01² ÷ 2,01 = 10 201 рівно.
    expect(annuityPayment(20_100, '12', 2)).toBe(10_201)
    expect(loanSchedule(20_100, '12', equal(10_201, 2)).rows.map((row) => [row.payment, row.interest, row.balance])).toEqual([
      [10_201, 201, 10_100],
      [10_201, 101, 0],
    ])
  })

  it('коли через округлення відсотків платежу за формулою бракує, він на одиницю більший', () => {
    // 1 000 000 під 18% на рік: формула дає 91 679,99, але з платежем 91 680 після дванадцятого місяця лишається 1.
    expect(loanSchedule(1_000_000, '18', equal(91_680, 12))).toMatchObject({ payoffDate: null, remaining: 1 })
    expect(annuityPayment(1_000_000, '18', 12)).toBe(91_681)
    expect(loanSchedule(1_000_000, '18', equal(91_681, 12))).toMatchObject({ payoffDate: '2027-12-08', remaining: 0 })
  })

  it('платежі раз на квартал, раз на тиждень і раз на рік', () => {
    expect(annuityPayment(1_200_000, '12', 4, 4)).toBe(322_833)
    expect(annuityPayment(1_200_000, '12', 52, 52)).toBe(24_516)
    expect(annuityPayment(1_200_000, '12', 1, 1)).toBe(1_344_000)
  })

  it('нульовий борг — нульовий платіж', () => {
    expect(annuityPayment(0, '12', 12)).toBe(0)
    expect(annuityPayment(0, '0', 1)).toBe(0)
  })

  it('більша ставка — не менший платіж, довший строк — не більший', () => {
    for (const principal of principals) {
      for (const count of counts) {
        const byRate = rates.map((rate) => annuityPayment(principal, rate, count))
        expect(byRate, `${principal} на ${count} платежів`).toEqual([...byRate].sort((a, b) => a - b))
      }
      for (const rate of rates) {
        const byCount = counts.map((count) => annuityPayment(principal, rate, count))
        expect(byCount, `${principal} під ${rate}%`).toEqual([...byCount].sort((a, b) => b - a))
      }
    }
  })

  it('неправильні дані — помилка', () => {
    for (const count of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 12_001]) {
      expect(() => annuityPayment(1_200_000, '12', count), String(count)).toThrow(RangeError)
    }
    expect(() => annuityPayment(-1, '12', 12)).toThrow(RangeError)
    expect(() => annuityPayment(1.5, '12', 12)).toThrow(RangeError)
    expect(() => annuityPayment(1_200_000, 'abc', 12)).toThrow(RangeError)
    expect(() => annuityPayment(1_200_000, '100.01', 12)).toThrow(RangeError)
    expect(() => annuityPayment(1_200_000, '12', 12, 0)).toThrow(RangeError)
    expect(() => annuityPayment(1_200_000, '12', 12, 1.5)).toThrow(RangeError)
    // Платіж, що не вміщається в точне число.
    expect(() => annuityPayment(Number.MAX_SAFE_INTEGER, '12', 1)).toThrow(RangeError)
  })

  it('найдовший дозволений строк рахується', () => {
    // Тисяча років: платіж — відсотки за місяць (78 125) і одна одиниця, що за такий строк устигає погасити борг.
    expect(annuityPayment(12_500_000, '7.5', 12_000)).toBe(78_126)
  })
})

describe('ануїтетний платіж і графік', () => {
  it('графік із таких платежів доходить до нуля, а останній платіж не більший за ануїтетний', () => {
    for (const { principal, rate, count, label } of grid) {
      const payment = annuityPayment(principal, rate, count)
      const schedule = loanSchedule(principal, rate, equal(payment, count))
      expect(schedule.remaining, label).toBe(0)
      expect(schedule.payoffDate, label).toBe(lastRow(schedule).date)
      expect(schedule.rows.length, label).toBeLessThanOrEqual(count)
      expect(lastRow(schedule).payment, label).toBeLessThanOrEqual(payment)
      expect(schedule.rows.every((row) => row.payment <= payment && row.principal > 0), label).toBe(true)
      expect(schedule.totalInterest, label).toBe(schedule.totalPaid - principal)
      expect(schedule.growing, label).toBe(false)
    }
  })

  it('те саме з платежами раз на рік, раз на квартал і раз на тиждень та зі ставкою з чотирма знаками', () => {
    for (const periodsPerYear of [1, 4, 52]) {
      for (const principal of [99, 100_000, 12_500_000, 99_999_999_999]) {
        for (const rate of ['0', '0.0001', '7.5', '8.4999', '100']) {
          for (const count of [1, 2, 12, 60, 360]) {
            const label = `${principal} під ${rate}% на ${count} платежів, ${periodsPerYear} на рік`
            const payment = annuityPayment(principal, rate, count, periodsPerYear)
            const schedule = loanSchedule(principal, rate, equal(payment, count), periodsPerYear)
            expect(schedule.remaining, label).toBe(0)
            expect(schedule.rows.length, label).toBeLessThanOrEqual(count)
            expect(lastRow(schedule).payment, label).toBeLessThanOrEqual(payment)
          }
        }
      }
    }
  })

  it('платіж лежить між рівною часткою боргу й нею ж із відсотками першого періоду', () => {
    for (const { principal, rate, count, label } of grid) {
      const payment = annuityPayment(principal, rate, count)
      const share = Math.ceil(principal / count)
      expect(payment, label).toBeGreaterThanOrEqual(share)
      // Одиниця зверху — на округлення вгору там, де графік округлив би відсотки вниз.
      expect(payment, label).toBeLessThanOrEqual(share + firstInterest(principal, rate) + 1)
    }
  })

  it('на дві одиниці менший платіж за той самий строк боргу вже не гасить', () => {
    for (const { principal, rate, count, label } of grid) {
      const payment = annuityPayment(principal, rate, count)
      if (payment >= 2) expect(paymentsToPayOff(principal, rate, payment - 2, 12, count), label).toBeNull()
    }
  })

  it('стільки ж платежів називає й paymentsToPayOff', () => {
    for (const { principal, rate, count, label } of grid) {
      const payment = annuityPayment(principal, rate, count)
      expect(paymentsToPayOff(principal, rate, payment), label).toBe(loanSchedule(principal, rate, equal(payment, count)).rows.length)
    }
  })

  it('кредити, схожі на справжні, тривають рівно свій строк', () => {
    for (const [principal, rate, count, payment] of loans) {
      const schedule = loanSchedule(principal, rate, equal(payment, count))
      expect(schedule.rows).toHaveLength(count)
      expect(schedule.payoffDate).toBe(dates(count)[count - 1])
    }
  })
})

describe('скільки платежів до погашення', () => {
  it('ануїтетний платіж гасить борг за свій строк, а на одиницю менший — на платіж довше', () => {
    expect(paymentsToPayOff(1_200_000, '12', 106_619)).toBe(12)
    expect(paymentsToPayOff(1_200_000, '12', 106_618)).toBe(13)
    expect(paymentsToPayOff(12_500_000, '7,5', 100_700)).toBe(240)
  })

  it('більший платіж — менше платежів', () => {
    expect(paymentsToPayOff(1_200_000, '12', 100_000)).toBe(13)
    expect(paymentsToPayOff(1_200_000, '12', 200_000)).toBe(7)
    // Борг із відсотками за місяць — 1 212 000.
    expect(paymentsToPayOff(1_200_000, '12', 1_211_999)).toBe(2)
    expect(paymentsToPayOff(1_200_000, '12', 1_212_000)).toBe(1)
    expect(paymentsToPayOff(1_200_000, '12', 5_000_000)).toBe(1)
  })

  it('збігається з кількістю рядків графіка', () => {
    for (const payment of [13_000, 50_000, 106_619, 250_000, 700_000]) {
      const count = paymentsToPayOff(1_200_000, '12', payment)!
      const schedule = loanSchedule(1_200_000, '12', equal(payment, count + 5))
      expect(schedule.rows).toHaveLength(count)
      expect(schedule.payoffDate).toBe(dates(count)[count - 1])
    }
  })

  it('платіж, не більший за відсотки, боргу не гасить ніколи', () => {
    // Відсотки першого місяця — 12 000.
    expect(paymentsToPayOff(1_200_000, '12', 12_000)).toBeNull()
    expect(paymentsToPayOff(1_200_000, '12', 11_999)).toBeNull()
    expect(paymentsToPayOff(1_200_000, '12', 0)).toBeNull()
    expect(paymentsToPayOff(1_200_000, '12', 12_000, 12, 1_000_000)).toBeNull()
    expect(paymentsToPayOff(1_000, '0', 0)).toBeNull()
  })

  it('платіж, ледь більший за відсотки, гасить борг дуже довго', () => {
    expect(paymentsToPayOff(1_200_000, '12', 12_001)).toBe(953)
    expect(paymentsToPayOff(1_200_000, '12', 13_000)).toBe(258)
  })

  it('більше платежів, ніж дозволено, — null; типова межа 1200', () => {
    expect(paymentsToPayOff(1_200, '0', 1)).toBe(1_200)
    expect(paymentsToPayOff(1_201, '0', 1)).toBeNull()
    expect(paymentsToPayOff(1_201, '0', 1, 12, 1_201)).toBe(1_201)
    expect(paymentsToPayOff(1_200_000, '12', 106_619, 12, 12)).toBe(12)
    expect(paymentsToPayOff(1_200_000, '12', 106_619, 12, 11)).toBeNull()
    expect(paymentsToPayOff(1_200_000, '12', 12_001, 12, 952)).toBeNull()
    expect(paymentsToPayOff(1_200_000, '12', 106_619, 12, 0)).toBeNull()
  })

  it('нульова ставка: борг, поділений на платіж, угору', () => {
    expect(paymentsToPayOff(1_000, '0', 334)).toBe(3)
    expect(paymentsToPayOff(1_000, '0', 333)).toBe(4)
    expect(paymentsToPayOff(1_000, '0', 1_000)).toBe(1)
    expect(paymentsToPayOff(1_000, '0', 1)).toBe(1_000)
  })

  it('нульовий борг уже погашено', () => {
    expect(paymentsToPayOff(0, '12', 106_619)).toBe(0)
    expect(paymentsToPayOff(0, '12', 0)).toBe(0)
    expect(paymentsToPayOff(0, '12', 0, 12, 0)).toBe(0)
  })

  it('квартальні платежі: 3% за квартал', () => {
    expect(paymentsToPayOff(1_200_000, '12', 322_833, 4)).toBe(4)
    expect(paymentsToPayOff(1_200_000, '12', 322_832, 4)).toBe(5)
    // Відсотки за квартал — 36 000.
    expect(paymentsToPayOff(1_200_000, '12', 36_000, 4)).toBeNull()
    expect(paymentsToPayOff(1_200_000, '12', 36_001, 4)).toBe(358)
  })

  it('неправильні дані — помилка', () => {
    expect(() => paymentsToPayOff(-1, '12', 100)).toThrow(RangeError)
    expect(() => paymentsToPayOff(1.5, '12', 100)).toThrow(RangeError)
    expect(() => paymentsToPayOff(1_000, 'abc', 100)).toThrow(RangeError)
    expect(() => paymentsToPayOff(1_000, '12', -1)).toThrow(RangeError)
    expect(() => paymentsToPayOff(1_000, '12', 0.5)).toThrow(RangeError)
    expect(() => paymentsToPayOff(1_000, '12', 100, 0)).toThrow(RangeError)
    expect(() => paymentsToPayOff(1_000, '12', 100, 12, -1)).toThrow(RangeError)
    expect(() => paymentsToPayOff(1_000, '12', 100, 12, 1.5)).toThrow(RangeError)
    expect(() => paymentsToPayOff(1_000, '12', 100, 12, Number.NaN)).toThrow(RangeError)
    expect(() => paymentsToPayOff(1_000, '12', -1)).toThrow(/payment must be a non-negative integer, got -1/)
  })
})

describe('ставка за платежем', () => {
  it('за ануїтетним платежем кредиту, схожого на справжній, знаходить його ставку', () => {
    for (const [principal, rate, count, payment] of loans) {
      expect(impliedLoanRate(principal, payment, count), `${principal} по ${payment} ${count} платежів`).toBe(rate)
    }
  })

  it('платіж за знайденою ставкою — той самий або більший на одну мінімальну одиницю', () => {
    for (const { principal, rate, count, label } of grid) {
      const payment = annuityPayment(principal, rate, count)
      const implied = impliedLoanRate(principal, payment, count)
      expect(implied, label).not.toBeNull()
      // Знайдена ставка не менша за справжню: за справжньої цих платежів вистачає.
      expect(Number(implied), label).toBeGreaterThanOrEqual(Number(rate))
      expect([0, 1], label).toContain(annuityPayment(principal, implied!, count) - payment)
    }
  })

  it('знайдена ставка — найбільша, за якої платежів іще вистачає', () => {
    // 12 500 000 по 100 000 на місяць двадцять років: за 7,4% останній платіж — 65 112, а за 7,41% лишається борг.
    expect(impliedLoanRate(12_500_000, 100_000, 240)).toBe('7.4')
    const enough = loanSchedule(12_500_000, '7.4', equal(100_000, 240))
    expect(enough).toMatchObject({ payoffDate: '2046-12-08', remaining: 0 })
    expect(lastRow(enough).payment).toBe(65_112)
    expect(loanSchedule(12_500_000, '7.41', equal(100_000, 240))).toMatchObject({ payoffDate: null, remaining: 6_783 })
  })

  it('за знайденої ставки графік доходить до нуля, а за більшої на 0,01 — уже ні', () => {
    for (const [principal, , count, payment] of loans) {
      for (const amount of [payment - 1_000, payment, payment + 777]) {
        const rate = impliedLoanRate(principal, amount, count)!
        const next = normalizeLoanRate((Number(rate) + 0.01).toFixed(2))!
        expect(loanSchedule(principal, rate, equal(amount, count)).remaining, `${principal} по ${amount}: ${rate}%`).toBe(0)
        expect(loanSchedule(principal, next, equal(amount, count)).remaining, `${principal} по ${amount}: ${next}%`).toBeGreaterThan(0)
      }
    }
  })

  it('один платіж: ставку видно з відсотків', () => {
    // Борг 1 200 000, платіж 1 212 099: відсотків за місяць щонайбільше 12 099, а кожна 0,01% річних — це 10.
    expect(impliedLoanRate(1_200_000, 1_212_000, 1)).toBe('12')
    expect(impliedLoanRate(1_200_000, 1_212_099, 1)).toBe('12.09')
    expect(impliedLoanRate(1_200_000, 1_212_100, 1)).toBe('12.1')
    // Один платіж на рік: відсотків щонайбільше 100 000, а 8,34% — це вже 100 080.
    expect(impliedLoanRate(1_200_000, 1_300_000, 1, 1)).toBe('8.33')
  })

  it('менший платіж — менша ставка', () => {
    expect(impliedLoanRate(1_200_000, 110_000, 12)).toBe('17.97')
    expect(impliedLoanRate(1_200_000, 106_619, 12)).toBe('12')
    expect(impliedLoanRate(1_200_000, 106_618, 12)).toBe('11.99')
    expect(impliedLoanRate(1_200_000, 106_000, 12)).toBe('10.89')
    // Платежу, якому за 18% бракує однієї одиниці, відповідає 17,99%.
    expect(impliedLoanRate(1_000_000, 91_681, 12)).toBe('18')
    expect(impliedLoanRate(1_000_000, 91_680, 12)).toBe('17.99')
  })

  it('розстрочка без відсотків — нульова ставка', () => {
    expect(impliedLoanRate(1_200_000, 100_000, 12)).toBe('0')
    expect(impliedLoanRate(239_990, 20_000, 12)).toBe('0')
    expect(impliedLoanRate(89_990, 8_999, 10)).toBe('0')
  })

  it('навіть за нульової ставки платежів не вистачає — ставки немає', () => {
    expect(impliedLoanRate(1_200_000, 99_999, 12)).toBeNull()
    expect(impliedLoanRate(1_200_000, 100_000, 11)).toBeNull()
    expect(impliedLoanRate(1_000, 83, 12)).toBeNull()
    expect(impliedLoanRate(1_000, 0, 12)).toBeNull()
  })

  it('платежів вистачає за будь-якої ставки — найбільша можлива', () => {
    expect(impliedLoanRate(100_000, 60_000, 12)).toBe('100')
    expect(impliedLoanRate(150_000, 85_000, 2)).toBe(String(RATE_MAX))
  })

  it('результат — нормалізована ставка щонайбільше з двома знаками після коми', () => {
    for (const payment of [52_084, 60_000, 99_999, 100_700, 101_234, 150_000, 1_000_000, 13_000_000]) {
      const rate = impliedLoanRate(12_500_000, payment, 240)!
      expect(rate, String(payment)).toMatch(/^\d+(\.\d{1,2})?$/)
      expect(normalizeLoanRate(rate), String(payment)).toBe(rate)
    }
  })

  it('квартальні й щотижневі платежі', () => {
    expect(impliedLoanRate(1_200_000, 322_833, 4, 4)).toBe('12')
    expect(impliedLoanRate(1_200_000, 24_516, 52, 52)).toBe('12')
  })

  it('найдовший дозволений строк рахується', () => {
    // За 7,5% відсотки першого місяця — 78 125, платіж більший на одиницю; за 7,51% платіж уже менший за відсотки.
    expect(impliedLoanRate(12_500_000, 78_126, 12_000)).toBe('7.5')
  })

  it('неправильні дані дають null, а не помилку', () => {
    const bad = [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]
    // Без боргу немає й ставки.
    for (const principal of [0, ...bad]) expect(impliedLoanRate(principal, 106_619, 12), String(principal)).toBeNull()
    for (const payment of bad) expect(impliedLoanRate(1_200_000, payment, 12), String(payment)).toBeNull()
    for (const count of [0, 12_001, ...bad]) expect(impliedLoanRate(1_200_000, 106_619, count), String(count)).toBeNull()
    for (const periods of [0, ...bad]) expect(impliedLoanRate(1_200_000, 106_619, 12, periods), String(periods)).toBeNull()
  })
})
