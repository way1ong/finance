import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { AnalysisMonth } from '../../lib/analysis'
import { niceScale } from '../../lib/chartScale'

/**
 * Графік по місяцях: стовпці зі складенням, стовпці зі знаком або лінії, а поверх них —
 * лінія тренду, ковзне середнє й рівень (резервний фонд). Усі числа приходять готовими з `lib/analysis.ts`;
 * тут лише геометрія. Без сторонніх бібліотек: звичайний SVG.
 */

/** Чим намальовано ряд: колір із палітри, власний колір персонажа або службова заливка. */
export type Paint =
  | { type: 'slot'; slot: number }
  | { type: 'own'; color: string }
  | { type: 'other' }
  /** Записи без персонажа («Спільне») і без автора. */
  | { type: 'shared' }
  | { type: 'unrecorded' }
  | { type: 'accent' }

export function paintClass(paint: Paint): string {
  return paint.type === 'slot' ? `paint paint-slot-${paint.slot}` : `paint paint-${paint.type}`
}

/** Власний колір персонажа передається змінною: клас підбирає для нього відтінок у темній темі. */
export function paintStyle(paint: Paint): CSSProperties | undefined {
  return paint.type === 'own' ? ({ '--paint-own': paint.color } as CSSProperties) : undefined
}

export interface ChartSeries {
  key: string
  label: string
  paint: Paint
  values: (number | null)[]
  /** Лінія тренду й ковзне середнє саме цього ряду (вид «лінії»). */
  line?: (number | null)[]
  average?: (number | null)[]
}

export type ChartForm =
  /** Стовпці, складені з рядів. */
  | 'stack'
  /** Стовпці одного ряду вгору й униз від нуля: чистий потік. */
  | 'signed'
  /** Лінії рядів. */
  | 'lines'

interface MonthChartProps {
  months: readonly AnalysisMonth[]
  form: ChartForm
  series: readonly ChartSeries[]
  /** Лінія тренду й ковзне середнє суми: поверх стовпців. */
  overlay?: { line?: (number | null)[] | null; average?: (number | null)[] | null }
  /** Рівень резервного фонду по місяцях; нуль — рівня немає. */
  level?: readonly number[]
  /** Вісь починається з нуля. Для лінії залишку — ні: інакше великих сум не розгледіти. */
  zero?: boolean
  /** Неповні місяці малюються блідо: їхня сума ще не остаточна. */
  dimPartial?: boolean
  /**
   * Як лінія доходить до неповного місяця: блідим відрізком (залишок на сьогодні — справжня точка)
   * або окремою блідою точкою (сума місяця ще росте, і відрізок униз читався б як падіння).
   */
  partialLine?: 'segment' | 'dot'
  selected: number
  onSelect: (index: number) => void
  /** Підпис поділки осі. */
  tick: (value: number) => string
  /** Коротка назва місяця під стовпцем. */
  monthLabel: (month: AnalysisMonth) => string
  /** Що читає екранний читач на кнопці місяця. */
  describe: (index: number) => string
  /** Назва графіка для екранного читача. */
  label: string
}

const TOP = 14
const PLOT = 168
const AXIS = 34
const HEIGHT = TOP + PLOT + AXIS
/** Найвужча смуга місяця: якщо місяців більше, ніж уміщається, графік гортається. */
const MIN_BAND = 16
const BAR_MAX = 24
const GAP = 2
const RADIUS = 4
/** Скільки місця треба підпису місяця, щоб сусідні не зливались: і тоді, коли крайній притиснуто до краю. */
const LABEL_ROOM = 36

const round = (value: number) => Math.round(value * 10) / 10

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const measure = () => setWidth(node.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

/** Стовпець із заокругленим кінцем: низ (або верх для від'ємного) стоїть рівно на осі. */
function barPath(x: number, top: number, width: number, height: number, down = false): string {
  const r = Math.min(RADIUS, width / 2, height)
  const right = x + width
  const bottom = top + height
  if (down) {
    return `M${round(x)},${round(top)}H${round(right)}V${round(bottom - r)}Q${round(right)},${round(bottom)} ${round(right - r)},${round(bottom)}H${round(x + r)}Q${round(x)},${round(bottom)} ${round(x)},${round(bottom - r)}Z`
  }
  return `M${round(x)},${round(bottom)}V${round(top + r)}Q${round(x)},${round(top)} ${round(x + r)},${round(top)}H${round(right - r)}Q${round(right)},${round(top)} ${round(right)},${round(top + r)}V${round(bottom)}Z`
}

export function MonthChart(props: MonthChartProps) {
  const { months, form, series, overlay, level, selected, onSelect, tick, monthLabel, describe, label } = props
  const zero = props.zero ?? true
  const dimPartial = props.dimPartial ?? true
  const partialLine = props.partialLine ?? 'segment'
  // Міряється саме місце під стовпці: підписи осі стоять поруч і не гортаються.
  const [scrollRef, width] = useWidth()
  const patternId = useId().replace(/:/g, '')
  const clipId = `${patternId}c`
  const count = months.length

  const scale = useMemo(() => {
    let min = Infinity
    let max = -Infinity
    const see = (value: number | null | undefined) => {
      if (value == null || !Number.isFinite(value)) return
      if (value < min) min = value
      if (value > max) max = value
    }
    if (form === 'stack') {
      for (let i = 0; i < count; i++) {
        let sum = 0
        for (const item of series) sum += Math.max(0, item.values[i] ?? 0)
        see(sum)
      }
    } else {
      for (const item of series) item.values.forEach(see)
    }
    const dataMin = min
    for (const item of series) {
      item.line?.forEach(see)
      item.average?.forEach(see)
    }
    overlay?.line?.forEach(see)
    overlay?.average?.forEach(see)
    level?.forEach((value) => value > 0 && see(value))
    if (zero || form !== 'lines') see(0)
    if (min === Infinity) {
      min = 0
      max = 0
    }
    // Лінія тренду може піти нижче нуля, а самі суми — ні: заради неї вісь униз не росте.
    if (dataMin >= 0 && min < 0) min = 0
    return niceScale(min, max, 4)
  }, [form, series, overlay, level, zero, count])

  const inner = Math.max(width, count * MIN_BAND)
  const band = count ? inner / count : inner
  const bar = Math.max(4, Math.min(BAR_MAX, band * 0.62))
  const centre = (i: number) => (i + 0.5) * band
  const y = (value: number) => TOP + PLOT * (1 - (value - scale.min) / (scale.max - scale.min))
  const base = y(Math.min(Math.max(0, scale.min), scale.max))

  // Найсвіжіші місяці — праворуч: якщо графік гортається, він відкривається на них.
  // Полотно з'являється лише після вимірювання ширини, тому ширина теж серед залежностей.
  useLayoutEffect(() => {
    const node = scrollRef.current
    if (node) node.scrollLeft = node.scrollWidth
  }, [scrollRef, width, inner, count])

  /** Ламана через наявні точки; `partial` — відрізки до неповних місяців. */
  const paths = (values: readonly (number | null)[], split: boolean) => {
    let solid = ''
    let partial = ''
    for (let i = 0; i < values.length - 1; i++) {
      const a = values[i]
      const b = values[i + 1]
      if (a == null || b == null) continue
      const segment = `M${round(centre(i))},${round(y(a))}L${round(centre(i + 1))},${round(y(b))}`
      if (split && !(months[i]!.full && months[i + 1]!.full)) partial += segment
      else solid += segment
    }
    return { solid, partial }
  }

  const levelPath = useMemo(() => {
    if (!level) return ''
    let path = ''
    let open = false
    level.forEach((value, i) => {
      if (value <= 0) {
        open = false
        return
      }
      const at = round(TOP + PLOT * (1 - (value - scale.min) / (scale.max - scale.min)))
      path += open ? `V${at}H${round((i + 1) * band)}` : `M${round(i * band)},${at}H${round((i + 1) * band)}`
      open = true
    })
    return path
  }, [level, scale, band])

  const every = Math.max(1, Math.ceil(LABEL_ROOM / band))
  // Підписи відлічуються від останнього місяця: він найважливіший і завжди підписаний.
  const labelled = (i: number) => (count - 1 - i) % every === 0
  let yearShown = ''

  return (
    <div className="chart">
      <div className="chart-frame">
        <div className="chart-scroll" ref={scrollRef}>
          {width > 0 && (
            <div className="chart-canvas" style={{ width: inner }}>
              <svg className="chart-svg" width={inner} height={HEIGHT} role="img" aria-label={label}>
                <defs>
                  <pattern id={patternId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <rect className="hatch-ground" width="6" height="6" />
                    <rect className="hatch-ink" width="2.5" height="6" />
                  </pattern>
                  {/* Лінії не виходять за поле графіка на підписи місяців. */}
                  <clipPath id={clipId}>
                    <rect x={0} y={0} width={inner} height={TOP + PLOT + 1} />
                  </clipPath>
                </defs>

                {selected >= 0 && selected < count && (
                  <rect className="chart-band" x={round(selected * band)} y={0} width={round(band)} height={TOP + PLOT + AXIS - 2} rx={6} />
                )}

                {scale.ticks.map((value) => (
                  <line
                    key={value}
                    className={value === 0 ? 'chart-zero' : 'chart-grid'}
                    x1={0}
                    x2={inner}
                    y1={round(y(value))}
                    y2={round(y(value))}
                  />
                ))}

                {form === 'stack' &&
                  months.map((month, i) => {
                    const parts: { item: ChartSeries; from: number; to: number }[] = []
                    let sum = 0
                    for (const item of series) {
                      const value = Math.max(0, item.values[i] ?? 0)
                      if (value <= 0) continue
                      parts.push({ item, from: sum, to: sum + value })
                      sum += value
                    }
                    return (
                      <g key={month.month} className={dimPartial && !month.full ? 'chart-partial' : undefined}>
                        {parts.map(({ item, from, to }, k) => {
                          const top = y(to)
                          // Між частинами стовпця лишається проміжок кольору тла: частини не зливаються.
                          const height = y(from) - top - (k > 0 ? GAP : 0)
                          if (height < 0.75) return null
                          const x = centre(i) - bar / 2
                          const fill = item.paint.type === 'unrecorded' ? `url(#${patternId})` : undefined
                          return k === parts.length - 1 ? (
                            <path key={item.key} className={paintClass(item.paint)} style={paintStyle(item.paint)} d={barPath(x, top, bar, height)} fill={fill} />
                          ) : (
                            <rect
                              key={item.key}
                              className={paintClass(item.paint)}
                              style={paintStyle(item.paint)}
                              x={round(x)}
                              y={round(top)}
                              width={round(bar)}
                              height={round(height)}
                              fill={fill}
                            />
                          )
                        })}
                      </g>
                    )
                  })}

                {form === 'signed' &&
                  months.map((month, i) => {
                    const value = series[0]?.values[i]
                    if (value == null || value === 0) return null
                    const top = Math.min(y(value), base)
                    const height = Math.abs(y(value) - base)
                    if (height < 0.75) return null
                    return (
                      <path
                        key={month.month}
                        className={`${value < 0 ? 'sign-neg' : 'sign-pos'}${dimPartial && !month.full ? ' chart-partial' : ''}`}
                        d={barPath(centre(i) - bar / 2, top, bar, height, value < 0)}
                      />
                    )
                  })}

                {levelPath && <path className="chart-level" d={levelPath} />}

                {form === 'lines' &&
                  series.map((item) => {
                    const data = paths(item.values, dimPartial)
                    const dots = dimPartial && partialLine === 'dot'
                    return (
                      <g key={item.key} className={paintClass(item.paint)} style={paintStyle(item.paint)} clipPath={`url(#${clipId})`}>
                        {item.average && <path className="chart-average own" d={paths(item.average, false).solid} />}
                        {item.line && <path className="chart-trend own" d={paths(item.line, false).solid} />}
                        {data.solid && <path className="chart-line" d={data.solid} />}
                        {data.partial && !dots && <path className="chart-line chart-partial" d={data.partial} />}
                        {dots &&
                          item.values.map((value, i) =>
                            value == null || months[i]!.full || i === selected ? null : (
                              <circle key={i} className="chart-dot chart-partial" cx={round(centre(i))} cy={round(y(value))} r={3} />
                            ),
                          )}
                        {series.length === 1 &&
                          item.values.map((value, i) =>
                            value == null || (dots && !months[i]!.full) ? null : (
                              <circle key={i} className="chart-dot" cx={round(centre(i))} cy={round(y(value))} r={i === selected ? 0 : 2.5} />
                            ),
                          )}
                        {item.values[selected] != null && (
                          <circle className="chart-marker" cx={round(centre(selected))} cy={round(y(item.values[selected]!))} r={5} />
                        )}
                      </g>
                    )
                  })}

                <g clipPath={`url(#${clipId})`}>
                  {overlay?.average && <path className="chart-average" d={paths(overlay.average, false).solid} />}
                  {overlay?.line && <path className="chart-trend" d={paths(overlay.line, false).solid} />}
                </g>

                {months.map((month, i) => {
                  if (!labelled(i)) return null
                  const year = month.month.slice(0, 4)
                  const withYear = year !== yearShown
                  yearShown = year
                  // Крайні підписи притискаються до країв, щоб не обрізатися.
                  const middle = centre(i)
                  const anchor = middle < LABEL_ROOM / 2 ? 'start' : middle > inner - LABEL_ROOM / 2 ? 'end' : 'middle'
                  const x = round(anchor === 'start' ? 0 : anchor === 'end' ? inner : middle)
                  return (
                    <text key={month.month} className={`chart-month${i === selected ? ' selected' : ''}`} x={x} y={TOP + PLOT + 15} textAnchor={anchor}>
                      {monthLabel(month)}
                      {withYear && (
                        <tspan className="chart-year" x={x} dy={12}>
                          {year}
                        </tspan>
                      )}
                    </text>
                  )
                })}
              </svg>

              {months.map((month, i) => (
                <button
                  key={month.month}
                  type="button"
                  className="chart-hit"
                  style={{ left: i * band, width: band }}
                  aria-pressed={i === selected}
                  aria-label={describe(i)}
                  onClick={() => onSelect(i)}
                />
              ))}
            </div>
          )}
        </div>
        <div className="chart-axis" aria-hidden="true">
          {width > 0 &&
            scale.ticks.map((value) => (
              <span key={value} style={{ top: y(value) }}>
                {tick(value)}
              </span>
            ))}
        </div>
      </div>
    </div>
  )
}
