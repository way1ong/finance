import { describe, expect, it } from 'vitest'
import { descriptionKey, guessMapping, parseDelimited, readStatement } from './statement'
import { sampleStatement } from './statementSample'

/* Приклад має читатися тим самим шляхом, що й справжня виписка: без жодної підказки про колонки. */

const read = (today: string) => {
  const { rows, delimiter } = parseDelimited(sampleStatement(today))
  const mapping = guessMapping(rows)
  return { rows, delimiter, mapping, result: mapping ? readStatement(rows, mapping, () => 0) : null }
}

describe('приклад виписки', () => {
  it('колонки впізнаються самі, усі десять операцій читаються', () => {
    const { delimiter, mapping, result } = read('2026-12-06')
    expect(delimiter).toBe(';')
    expect(mapping).toEqual({ headerRows: 1, date: 0, dateFormat: 'ymd', amount: 3, debit: null, credit: null, description: [1, 2], currency: null })
    expect(result!.skipped).toEqual([])
    expect(result!.lines).toHaveLength(10)
    expect(result!.lines[0]).toEqual({ line: 2, date: '2026-12-05', kind: 'expense', amount: 2100, currency: null, description: 'MINTA KÁVÉZÓ · Kártyás vásárlás' })
    expect(result!.lines[1]).toMatchObject({ date: '2026-12-04', kind: 'expense', amount: 185000, description: 'MINTA LAKÁS KFT · Lakbér' })
    expect(result!.lines[9]).toMatchObject({ date: '2026-11-09', kind: 'income', amount: 450000, description: 'MINTA MUNKAHELY ZRT · Munkabér' })
  })

  it('дати рахуються від сьогодні й переходять межу року', () => {
    const { result } = read('2027-01-10')
    expect(result!.lines.map((line) => line.date)).toEqual([
      '2027-01-09',
      '2027-01-08',
      '2027-01-07',
      '2027-01-04',
      '2026-12-31',
      '2026-12-27',
      '2026-12-24',
      '2026-12-20',
      '2026-12-17',
      '2026-12-14',
    ])
  })

  it('однакові описи дають один ключ: тип, вибраний для одного рядка, переходить на решту', () => {
    const { result } = read('2026-12-06')
    const keys = result!.lines.map((line) => descriptionKey(line.description))
    const counts = new Map<string, number>()
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
    expect([...counts.values()].sort((a, b) => b - a)).toEqual([4, 2, 1, 1, 1, 1])
  })

  it('суми без дробової частини придатні для будь-якої валюти', () => {
    const { rows, mapping } = read('2026-12-06')
    const euro = readStatement(rows, mapping!, () => 2)
    expect(euro.lines[0]!.amount).toBe(210000)
    expect(euro.lines[9]!.amount).toBe(45000000)
  })
})
