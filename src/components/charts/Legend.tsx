import { paintClass, paintStyle, type Paint } from './MonthChart'

export interface LegendItem {
  key: string
  label: string
  paint: Paint
}

/** Кольорова позначка ряду: той самий колір, що й на графіку. */
export function Swatch({ paint }: { paint: Paint }) {
  return <i className={`swatch ${paintClass(paint)}`} style={paintStyle(paint)} aria-hidden="true" />
}

/** Підписи рядів під графіком: назва ніколи не тримається на самому лише кольорі. */
export function Legend({ items }: { items: readonly LegendItem[] }) {
  return (
    <ul className="legend">
      {items.map((item) => (
        <li key={item.key}>
          <Swatch paint={item.paint} />
          <span>{item.label}</span>
        </li>
      ))}
    </ul>
  )
}
