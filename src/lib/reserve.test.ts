import { describe, expect, it } from 'vitest'
import {
  freeBalance,
  normalizeReserveFund,
  reserveFor,
  reserveShortfall,
  reserveState,
  reserveWarning,
  setReserveFund,
  type ReserveRule,
} from './reserve'

describe('правила резервного фонду', () => {
  it('порожній список — фонду немає', () => {
    expect(normalizeReserveFund([])).toEqual([])
    expect(normalizeReserveFund(undefined)).toEqual([])
    expect(reserveFor('2026-12', [])).toBe(0)
  })

  it('впорядковує, відкидає неправильні й зайві правила', () => {
    const rules = [
      { fromMonth: '2026-12', amount: 600_000 },
      { fromMonth: '2026-06', amount: 500_000 },
      { fromMonth: '2026-09', amount: 500_000 },
      { fromMonth: 'грудень', amount: 1 },
      { fromMonth: '2026-10', amount: -5 },
      { fromMonth: '2026-11', amount: 10.5 },
      null as unknown as ReserveRule,
    ]
    expect(normalizeReserveFund(rules)).toEqual([
      { fromMonth: '2026-06', amount: 500_000 },
      { fromMonth: '2026-12', amount: 600_000 },
    ])
  })

  it('нуль на початку нічого не означає, нуль посередині вимикає фонд', () => {
    expect(
      normalizeReserveFund([
        { fromMonth: '2026-01', amount: 0 },
        { fromMonth: '2026-02', amount: 0 },
        { fromMonth: '2026-03', amount: 500_000 },
        { fromMonth: '2026-08', amount: 0 },
        { fromMonth: '2026-09', amount: 0 },
      ]),
    ).toEqual([
      { fromMonth: '2026-03', amount: 500_000 },
      { fromMonth: '2026-08', amount: 0 },
    ])
  })

  it('останнє правило для того самого місяця перемагає', () => {
    expect(
      normalizeReserveFund([
        { fromMonth: '2026-03', amount: 100 },
        { fromMonth: '2026-03', amount: 200 },
      ]),
    ).toEqual([{ fromMonth: '2026-03', amount: 200 }])
  })

  it('сума для місяця: останнє правило, що вже діє; до першого правила фонду немає', () => {
    const rules = [
      { fromMonth: '2026-06', amount: 500_000 },
      { fromMonth: '2026-12', amount: 600_000 },
    ]
    expect(reserveFor('2026-05', rules)).toBe(0)
    expect(reserveFor('2026-06', rules)).toBe(500_000)
    expect(reserveFor('2026-11', rules)).toBe(500_000)
    expect(reserveFor('2026-12', rules)).toBe(600_000)
    expect(reserveFor('2030-01', rules)).toBe(600_000)
    // Порядок правил не має значення.
    expect(reserveFor('2026-11', [...rules].reverse())).toBe(500_000)
  })

  it('нова сума діє з вибраного місяця, минулі місяці лишаються такими, якими були', () => {
    const rules = setReserveFund([{ fromMonth: '2026-06', amount: 500_000 }], '2026-12', 600_000)
    expect(rules).toEqual([
      { fromMonth: '2026-06', amount: 500_000 },
      { fromMonth: '2026-12', amount: 600_000 },
    ])
    expect(reserveFor('2026-11', rules)).toBe(500_000)
  })

  it('пізніші правила замінюються, те саме значення нічого не додає', () => {
    const rules = [
      { fromMonth: '2026-06', amount: 500_000 },
      { fromMonth: '2026-12', amount: 600_000 },
    ]
    expect(setReserveFund(rules, '2026-09', 700_000)).toEqual([
      { fromMonth: '2026-06', amount: 500_000 },
      { fromMonth: '2026-09', amount: 700_000 },
    ])
    expect(setReserveFund(rules, '2026-12', 550_000)).toEqual([
      { fromMonth: '2026-06', amount: 500_000 },
      { fromMonth: '2026-12', amount: 550_000 },
    ])
    expect(setReserveFund([{ fromMonth: '2026-06', amount: 500_000 }], '2026-12', 500_000)).toEqual([
      { fromMonth: '2026-06', amount: 500_000 },
    ])
  })

  it('нуль вимикає фонд із вибраного місяця', () => {
    expect(setReserveFund([{ fromMonth: '2026-06', amount: 500_000 }], '2026-12', 0)).toEqual([
      { fromMonth: '2026-06', amount: 500_000 },
      { fromMonth: '2026-12', amount: 0 },
    ])
    expect(setReserveFund([{ fromMonth: '2026-06', amount: 500_000 }], '2026-06', 0)).toEqual([])
    expect(setReserveFund([], '2026-12', 0)).toEqual([])
  })

  it('неправильні значення не приймаються', () => {
    expect(() => setReserveFund([], '2026-12', -1)).toThrow(RangeError)
    expect(() => setReserveFund([], '2026-12', 1.5)).toThrow(RangeError)
    expect(() => setReserveFund([], 'грудень', 100)).toThrow(RangeError)
  })
})

describe('вільний залишок', () => {
  it('залишок мінус фонд мінус відкладене на платежі', () => {
    expect(freeBalance(620_000, 500_000)).toBe(120_000)
    expect(freeBalance(620_000, 500_000, 20_000)).toBe(100_000)
    expect(freeBalance(620_000, 0)).toBe(620_000)
  })

  it('залишок 620 000 і фонд 500 000: вільний залишок 120 000', () => {
    expect(reserveState(620_000, 500_000)).toEqual({ kind: 'ok', free: 120_000 })
    expect(reserveState(500_000, 500_000)).toEqual({ kind: 'ok', free: 0 })
  })

  it('після витрати 200 000 фонд зачеплено: бракує 80 000', () => {
    expect(reserveState(420_000, 500_000)).toEqual({ kind: 'breached', free: -80_000, shortfall: 80_000 })
    expect(reserveShortfall(420_000, 500_000)).toBe(80_000)
    expect(reserveShortfall(500_000, 500_000)).toBe(0)
    expect(reserveShortfall(-10_000, 500_000)).toBe(510_000)
  })

  it('без фонду стану немає, навіть коли залишок від\'ємний', () => {
    expect(reserveState(620_000, 0)).toEqual({ kind: 'none', free: 620_000 })
    expect(reserveState(-5_000, 0)).toEqual({ kind: 'none', free: -5_000 })
    expect(reserveShortfall(-5_000, 0)).toBe(0)
  })

  it('залишок покриває фонд, але не все відкладене на платежі', () => {
    expect(reserveState(600_000, 500_000, 180_000)).toEqual({ kind: 'setAsideShort', free: -80_000, shortfall: 80_000 })
    expect(reserveState(700_000, 500_000, 180_000)).toEqual({ kind: 'ok', free: 20_000 })
    // Фонд зачеплено — це важливіше за відкладене.
    expect(reserveState(400_000, 500_000, 180_000)).toEqual({ kind: 'breached', free: -280_000, shortfall: 100_000 })
    // Відкладене без фонду.
    expect(reserveState(100_000, 0, 180_000)).toEqual({ kind: 'setAsideShort', free: -80_000, shortfall: 80_000 })
  })
})

describe('попередження у формі запису', () => {
  it('витрата, після якої залишок менший за фонд', () => {
    expect(reserveWarning(620_000, -200_000, 500_000)).toBe(80_000)
    expect(reserveWarning(620_000, -120_000, 500_000)).toBe(0)
    expect(reserveWarning(620_000, -120_001, 500_000)).toBe(1)
  })

  it('фонд уже зачеплено: кожна нова витрата попереджає', () => {
    expect(reserveWarning(420_000, -1_000, 500_000)).toBe(81_000)
  })

  it('надходження й запис, що не змінює залишку, не попереджають', () => {
    expect(reserveWarning(420_000, 10_000, 500_000)).toBe(0)
    expect(reserveWarning(420_000, 0, 500_000)).toBe(0)
  })

  it('без фонду попереджень немає', () => {
    expect(reserveWarning(1_000, -5_000, 0)).toBe(0)
  })
})
