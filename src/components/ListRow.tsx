import type { ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

interface ListRowProps {
  icon?: IconName
  /** Довільний елемент ліворуч замість іконки: емодзі, аватар. */
  leading?: ReactNode
  label: ReactNode
  value?: ReactNode
  detail?: ReactNode
  onClick?: () => void
  disabled?: boolean
  selected?: boolean
  chevron?: boolean
  /** Кнопки праворуч, що не є частиною рядка-кнопки. */
  trailing?: ReactNode
}

export function ListRow({ icon, leading, label, value, detail, onClick, disabled, selected, chevron, trailing }: ListRowProps) {
  const content = (
    <>
      {icon && (
        <span className="row-icon">
          <Icon name={icon} size={20} />
        </span>
      )}
      {leading}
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

  const body = onClick ? (
    <button type="button" className="row" onClick={onClick} disabled={disabled} aria-pressed={selected}>
      {content}
    </button>
  ) : (
    <div className={`row${disabled ? ' row-disabled' : ''}`}>{content}</div>
  )
  if (!trailing) return body
  return (
    <div className="row-with-trailing">
      {body}
      <div className="row-trailing">{trailing}</div>
    </div>
  )
}
