import type { ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

interface ListRowProps {
  icon?: IconName
  label: ReactNode
  value?: ReactNode
  detail?: ReactNode
  onClick?: () => void
  disabled?: boolean
  selected?: boolean
  chevron?: boolean
}

export function ListRow({ icon, label, value, detail, onClick, disabled, selected, chevron }: ListRowProps) {
  const content = (
    <>
      {icon && (
        <span className="row-icon">
          <Icon name={icon} size={20} />
        </span>
      )}
      <span className="row-main">
        <span className="row-label">{label}</span>
        {detail && <span className="row-detail">{detail}</span>}
      </span>
      {value !== undefined && <span className="row-value">{value}</span>}
      {selected && (
        <span className="row-check">
          <Icon name="check" size={20} />
        </span>
      )}
      {chevron && (
        <span className="row-chevron">
          <Icon name="chevron" size={18} />
        </span>
      )}
    </>
  )

  if (!onClick) return <div className={`row${disabled ? ' row-disabled' : ''}`}>{content}</div>
  return (
    <button type="button" className="row" onClick={onClick} disabled={disabled} aria-pressed={selected}>
      {content}
    </button>
  )
}
