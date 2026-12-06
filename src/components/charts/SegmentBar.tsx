import { paintClass, paintStyle, type Paint } from './MonthChart'

export interface SegmentPart {
  key: string
  label: string
  paint: Paint
  value: number
  /** Частка в цілому; `null` — немає даних. */
  share: number | null
}

/** Від якої частки відсоток уміщається всередині відрізка. */
const LABEL_FROM = 0.11

interface SegmentBarProps {
  parts: readonly SegmentPart[]
  /** Як писати частку. */
  percent: (share: number | null) => string
  /** Назва для екранного читача. */
  label: string
}

/**
 * Структура місяця: одна смуга, поділена на частини. Частка підписана всередині, де вміщається;
 * назви й точні суми стоять у таблиці під смугою.
 */
export function SegmentBar({ parts, percent, label }: SegmentBarProps) {
  const shown = parts.filter((part) => part.value > 0)
  if (!shown.length) return null
  const summary = shown.map((part) => `${part.label} ${percent(part.share)}`).join(', ')
  return (
    <div className="segment-bar" role="img" aria-label={`${label}: ${summary}`}>
      {shown.map((part) => (
        <span key={part.key} className={`segment ${paintClass(part.paint)}`} style={{ ...paintStyle(part.paint), flexGrow: part.value }}>
          {part.share !== null && part.share >= LABEL_FROM && <span className="segment-label">{percent(part.share)}</span>}
        </span>
      ))}
    </div>
  )
}
