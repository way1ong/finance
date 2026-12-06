interface SegmentedProps<T extends string> {
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  label: string
  /** Менший перемикач для тісних місць: над графіком, у заголовку таблиці. */
  compact?: boolean
}

export function Segmented<T extends string>({ value, options, onChange, label, compact }: SegmentedProps<T>) {
  return (
    <div className={`segmented${compact ? ' segmented-compact' : ''}`} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          className={o.value === value ? 'active' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
