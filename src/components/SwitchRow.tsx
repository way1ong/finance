import type { ReactNode } from 'react'

interface SwitchRowProps {
  label: string
  hint?: ReactNode
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
}

/** Перемикач «так / ні» на всю ширину форми: дотик до будь-якого місця рядка його перемикає. */
export function SwitchRow({ label, hint, checked, onChange, disabled }: SwitchRowProps) {
  return (
    <button type="button" role="switch" aria-checked={checked} className="switch-row" disabled={disabled} onClick={() => onChange(!checked)}>
      <span className="switch-main">
        <span className="switch-label">{label}</span>
        {hint && <span className="field-hint">{hint}</span>}
      </span>
      <span className={`switch${checked ? ' on' : ''}`} aria-hidden="true">
        <span />
      </span>
    </button>
  )
}
