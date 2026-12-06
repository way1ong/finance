import { useFormat } from '../../app/queries'
import type { Changes, Delta } from '../../lib/analysis'
import { NO_DATA } from '../../lib/percent'
import { Icon } from '../Icon'
import { Swatch } from './Legend'
import type { Paint } from './MonthChart'

export interface ChangeRow {
  key: string
  label: string
  emoji?: string
  /** Колір ряду на графіку; без нього рядок не має позначки (підсумок). */
  paint?: Paint
  /** Сума місяця. */
  amount: number
  changes: Changes
  /** Рядки під назвою: частки, тренд, з чого складається. */
  notes: string[]
  /** Підсумковий рядок. */
  strong?: boolean
  /** Дотик відкриває цей ряд окремо. */
  onOpen?: () => void
}

interface ChangesTableProps {
  rows: readonly ChangeRow[]
  /** Підписи трьох порівнянь: до попереднього місяця, до середнього, до того самого місяця торік. */
  labels: { previous: string; average: string; lastYear: string }
  /** Чи зростання — добра новина: для надходжень і залишку так, для витрат ні. */
  upIsGood: boolean
}

/**
 * Таблиця змін вибраного місяця: сума й три порівняння, кожне відсотком і сумою.
 * Усі числа вже пораховані в `lib/analysis.ts`; без даних і за нульового знаменника стоїть «—».
 */
export function ChangesTable({ rows, labels, upIsGood }: ChangesTableProps) {
  const fmt = useFormat()

  const cell = (label: string, delta: Delta) => {
    const tone = !delta.diff ? '' : delta.diff > 0 === upIsGood ? ' pos' : ' neg'
    return (
      <span className="change-cell">
        <small>{label}</small>
        <b className={tone.trim() || undefined}>{delta.base === null ? NO_DATA : fmt.percent(delta.share, 'always')}</b>
        {delta.diff !== null && <span>{fmt.money(delta.diff, 'always')}</span>}
      </span>
    )
  }

  return (
    <div className="changes">
      {rows.map((row) => {
        const body = (
          <>
            <span className="change-head">
              {row.paint && <Swatch paint={row.paint} />}
              {row.emoji && <span className="change-emoji">{row.emoji}</span>}
              <span className="change-name">{row.label}</span>
              <strong className="change-amount">{fmt.money(row.amount)}</strong>
              {row.onOpen && (
                <span className="row-chevron">
                  <Icon name="chevron" size={18} />
                </span>
              )}
            </span>
            {row.notes.map((note, index) => (
              <span key={index} className="change-note">
                {note}
              </span>
            ))}
            <span className="change-cells">
              {cell(labels.previous, row.changes.toPrevious)}
              {cell(labels.average, row.changes.toAverage)}
              {cell(labels.lastYear, row.changes.toLastYear)}
            </span>
          </>
        )
        const className = `change-row${row.strong ? ' change-total' : ''}`
        return row.onOpen ? (
          <button key={row.key} type="button" className={className} onClick={row.onOpen}>
            {body}
          </button>
        ) : (
          <div key={row.key} className={className}>
            {body}
          </div>
        )
      })}
    </div>
  )
}
