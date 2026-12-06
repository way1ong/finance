import type { ReactNode } from 'react'
import type { Option } from './Fields'

interface ChipProps {
  selected?: boolean
  onClick: () => void
  emoji?: string
  children: ReactNode
  muted?: boolean
}

export function Chip({ selected, onClick, emoji, children, muted }: ChipProps) {
  return (
    <button
      type="button"
      className={`chip${selected ? ' selected' : ''}${muted ? ' muted' : ''}`}
      aria-pressed={selected}
      onClick={onClick}
    >
      {emoji && <span className="chip-emoji">{emoji}</span>}
      <span className="chip-text">{children}</span>
    </button>
  )
}

interface SelectChipProps<T extends string> {
  /** Назва поля для читача екрана. */
  label: string
  value: T
  options: readonly Option<T>[]
  onChange: (value: T) => void
  emoji?: string
  /** Позначає фільтр, що відрізняється від «усі». */
  active?: boolean
  /** Текст на чипі, якщо він має відрізнятися від назви вибраного варіанта. */
  text?: string
}

/**
 * Чип із системним списком вибору: видно поточне значення, а дотик відкриває
 * рідний для телефона вибір (прозорий `select` лежить поверх чипа).
 */
export function SelectChip<T extends string>({ label, value, options, onChange, emoji, active, text }: SelectChipProps<T>) {
  const current = options.find((o) => o.value === value)
  return (
    <span className={`chip chip-control${active ? ' selected' : ''}`}>
      {emoji && <span className="chip-emoji">{emoji}</span>}
      <span className="chip-text">{text ?? current?.label ?? label}</span>
      <span className="chip-caret" aria-hidden="true">
        ▾
      </span>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </span>
  )
}

interface DateChipProps {
  label: string
  value: string
  /** Текст на чипі: «Сьогодні», «5 груд.». */
  text: string
  onChange: (value: string) => void
  max?: string
}

/** Чип дати: дотик відкриває системний календар. Стрілочка — та сама, що в чипів зі списком: видно, що це кнопка. */
export function DateChip({ label, value, text, onChange, max }: DateChipProps) {
  return (
    <span className="chip chip-control">
      <span className="chip-emoji">📅</span>
      <span className="chip-text">{text}</span>
      <span className="chip-caret" aria-hidden="true">
        ▾
      </span>
      <input
        type="date"
        aria-label={label}
        value={value}
        max={max}
        onClick={(e) => {
          // На комп'ютері прозоре поле саме календар не відкриває.
          try {
            e.currentTarget.showPicker?.()
          } catch {
            // Системний календар відкриється звичним способом.
          }
        }}
        onChange={(e) => {
          if (e.target.value) onChange(e.target.value)
        }}
      />
    </span>
  )
}
