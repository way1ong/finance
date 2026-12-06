import {
  AVERAGE_WINDOWS,
  BREAKDOWNS,
  DEFAULT_PERIOD,
  DIMENSIONS,
  MEASURES,
  NOBODY_KEY,
  OTHER_KEY,
  SHARED_KEY,
  UNITS,
  UNRECORDED_KEY,
  type AverageWindow,
  type Breakdown,
  type Dimension,
  type Measure,
  type Period,
  type Scope,
  type Unit,
} from './analysis'
import { isMonthKey, type MonthKey } from './month'

/**
 * Що відкрито на вкладці «Аналіз»: показник, період, розріз, вибране й перемикачі графіка.
 * Стан живе в адресі після `?`, тож кнопка «Назад» повертає попередній перегляд, а порада може
 * відкрити графік одразу на потрібному типі.
 */

export const FORMS = ['stack', 'lines'] as const
/** Вигляд графіка з кількома рядами: складені стовпці або лінії для порівняння. */
export type Form = (typeof FORMS)[number]

export interface AnalysisState {
  measure: Measure
  period: Period
  breakdown: Breakdown
  scope: Scope | null
  unit: Unit
  form: Form
  /** Місяць таблиці; `null` — останній повний. */
  month: MonthKey | null
  window: AverageWindow
  /** Лінія тренду. */
  trend: boolean
  /** Ковзне середнє. */
  average: boolean
  /** Незареєстровані транзакції: окремим рядом і в підсумках. */
  unrecorded: boolean
}

export const DEFAULT_STATE: AnalysisState = {
  measure: 'expense',
  period: DEFAULT_PERIOD,
  breakdown: 'category',
  scope: null,
  unit: 'money',
  form: 'stack',
  month: null,
  window: 3,
  trend: true,
  average: false,
  unrecorded: true,
}

const oneOf = <T extends string | number>(list: readonly T[], value: unknown): value is T => (list as readonly unknown[]).includes(value)

function parseScope(text: string | undefined): Scope | null {
  if (!text) return null
  const at = text.indexOf(':')
  if (at <= 0) return null
  const by = text.slice(0, at)
  const key = text.slice(at + 1)
  return oneOf(DIMENSIONS, by) && key ? { by, key } : null
}

/** Розрізи, які мають зміст для вибраного: сам себе ділити можна лише тип — на підтипи. */
export function breakdownsFor(scope: Scope | null): Breakdown[] {
  return BREAKDOWNS.filter((item) => item === 'total' || !scope || item !== scope.by || scope.by === 'category')
}

/** Чи має показник розрізи й вибране: чистий потік і залишок — лише одним числом на місяць. */
export const hasParts = (measure: Measure): measure is 'expense' | 'income' => measure === 'expense' || measure === 'income'

/** Читає стан з параметрів адреси; усе незрозуміле стає типовим. */
export function parseAnalysisState(query: Readonly<Record<string, string | undefined>>): AnalysisState {
  const measure = oneOf(MEASURES, query.m) ? query.m : DEFAULT_STATE.measure
  const period: Period = query.p === 'all' ? 'all' : oneOf([3, 6, 12] as const, Number(query.p)) ? (Number(query.p) as Period) : DEFAULT_STATE.period
  const parts = hasParts(measure)
  const scope = parts ? parseScope(query.s) : null
  let breakdown: Breakdown = oneOf(BREAKDOWNS, query.by) ? query.by : DEFAULT_STATE.breakdown
  if (!parts) breakdown = 'total'
  else if (!breakdownsFor(scope).includes(breakdown)) breakdown = 'total'
  return {
    measure,
    period,
    breakdown,
    scope,
    unit: oneOf(UNITS, query.u) ? query.u : DEFAULT_STATE.unit,
    form: oneOf(FORMS, query.f) ? query.f : DEFAULT_STATE.form,
    month: isMonthKey(query.mo) ? query.mo : null,
    window: oneOf(AVERAGE_WINDOWS, Number(query.w)) ? (Number(query.w) as AverageWindow) : DEFAULT_STATE.window,
    trend: query.t !== '0',
    average: query.a === '1',
    unrecorded: query.x !== '0',
  }
}

/** Параметри адреси для стану: типові значення пропускаються, щоб адреса лишалась короткою. */
export function analysisQuery(state: AnalysisState): Record<string, string | undefined> {
  const parts = hasParts(state.measure)
  return {
    m: state.measure === DEFAULT_STATE.measure ? undefined : state.measure,
    p: state.period === DEFAULT_STATE.period ? undefined : String(state.period),
    by: !parts || state.breakdown === DEFAULT_STATE.breakdown ? undefined : state.breakdown,
    s: parts && state.scope ? `${state.scope.by}:${state.scope.key}` : undefined,
    u: state.unit === DEFAULT_STATE.unit ? undefined : state.unit,
    f: !parts || state.form === DEFAULT_STATE.form ? undefined : state.form,
    mo: state.month ?? undefined,
    w: state.window === DEFAULT_STATE.window ? undefined : String(state.window),
    t: state.trend ? undefined : '0',
    a: state.average ? '1' : undefined,
    x: state.unrecorded ? undefined : '0',
  }
}

/**
 * Куди веде дотик до рядка таблиці: тип відкриває свої підтипи, а ритм, персонаж і автор — свої типи.
 * `null` — рядок нікуди не веде: службові ряди, уже вибране і все, що лежить усередині вибраного
 * ритму, персонажа чи автора (вибране буває лише одне).
 */
export function drillInto(state: AnalysisState, key: string): AnalysisState | null {
  if (!hasParts(state.measure) || state.breakdown === 'total') return null
  if (key === UNRECORDED_KEY || key === OTHER_KEY) return null
  const by: Dimension = state.breakdown
  if (state.scope) {
    // Усередині типу рядки — його підтипи: підтип відкривається так само, як тип.
    if (state.scope.by !== 'category' || by !== 'category' || key === state.scope.key) return null
  }
  return { ...state, scope: { by, key }, breakdown: 'category' }
}

/** Чи є в розрізі ряд без назви-запису: «Спільне» серед персонажів і «Невідомо» серед авторів. */
export const isNoMember = (key: string): boolean => key === SHARED_KEY || key === NOBODY_KEY
