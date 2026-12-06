import { useEffect, useMemo, useRef, useState } from 'react'
import { useData } from '../app/data'
import { useI18n } from '../app/i18n'
import { useFormat } from '../app/queries'
import { goUp, navigate } from '../app/router'
import { setStatementSetup, useStatementSession } from '../app/statementSession'
import { useToday } from '../app/today'
import { Chip } from '../components/Chip'
import { Field, FieldGroup, Notice, Select, type Option } from '../components/Fields'
import { Icon } from '../components/Icon'
import { Segmented } from '../components/Segmented'
import { SwitchRow } from '../components/SwitchRow'
import { shortDate } from '../lib/format'
import { decimalsOf } from '../lib/money'
import {
  blankMapping,
  isValidMapping,
  readStatement,
  statementColumns,
  statementWidth,
  type ColumnMapping,
  type DateFormat,
  type StatementColumn,
} from '../lib/statement'
import { flipStatement } from '../lib/statementReview'
import type { StatementFile, StatementSetup } from '../services/statement'

const START = 'more/statement'
const REVIEW = 'more/statement/review'

/** Скільки рядків заголовка можна вибрати й скільки прочитаних рядків видно в попередньому перегляді. */
const HEADER_ROWS_MAX = 30
const PREVIEW = 5
/** Найдовший зразок значення в назві колонки й найдовший рядок-підказка. */
const SAMPLE_MAX = 22
const ROW_MAX = 90

const DATE_FORMATS: readonly DateFormat[] = ['dmy', 'ymd', 'mdy']

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text)

/** Колонки, які вже мають своє значення: з них опис не складається. */
const takenColumns = (mapping: ColumnMapping) =>
  [mapping.date, mapping.amount, mapping.debit, mapping.credit, mapping.currency].filter((c): c is number => c !== null)

/** Опис без колонок дати, суми й валюти, у порядку колонок файлу. */
const tidy = (mapping: ColumnMapping): ColumnMapping => {
  const taken = takenColumns(mapping)
  return { ...mapping, description: [...new Set(mapping.description)].filter((c) => !taken.includes(c)).sort((a, b) => a - b) }
}

/**
 * Колонки виписки: де у файлі дата, сума, опис і валюта. Сюди потрапляють, коли застосунок не впізнав колонки сам
 * або впізнав не так. Вибір одразу видно на перших прочитаних рядках.
 */
export function StatementColumnsScreen() {
  const { t } = useI18n()
  const { file, setup } = useStatementSession()
  const leaving = useRef(false)

  // Файл живе лише в пам'яті: після перезавантаження сторінки тут нема чого показувати.
  useEffect(() => {
    if (!file && !leaving.current) navigate(START, { replace: true })
  }, [file])

  const done = (next: StatementSetup) => {
    leaving.current = true
    const first = setup === null
    // Нічого не змінилося — вибір по рядках лишається як був.
    if (first || JSON.stringify(next) !== JSON.stringify(setup)) setStatementSetup(next)
    // Перегляду ще не було: він заступає цей екран, і «Назад» із нього веде до вибору файлу.
    if (first) navigate(REVIEW, { replace: true })
    else goUp(REVIEW)
  }

  return (
    <div className="form-screen">
      <header className="page-header">
        <button type="button" className="icon-button" onClick={() => goUp(setup ? REVIEW : START)} aria-label={t('common.back')}>
          <Icon name="back" />
        </button>
        <h1>{t('statement.columns.title')}</h1>
      </header>
      {file && <ColumnsForm file={file} initial={setup} onDone={done} />}
    </div>
  )
}

interface ColumnsFormProps {
  file: StatementFile
  initial: StatementSetup | null
  onDone: (setup: StatementSetup) => void
}

function ColumnsForm({ file, initial, onDone }: ColumnsFormProps) {
  const { t, locale } = useI18n()
  const { household } = useData()
  const fmt = useFormat()
  const today = useToday()
  const { rows } = file
  const [draft, setDraft] = useState<StatementSetup>(() => initial ?? { mapping: blankMapping(rows), currency: null, flip: false })

  const mapping = useMemo(() => tidy(draft.mapping), [draft.mapping])
  const base = household.baseCurrency
  const currency = draft.currency ?? base
  const twoColumns = mapping.amount === null
  const flip = draft.flip && !twoColumns

  const columns = useMemo(() => statementColumns(rows, mapping.headerRows), [rows, mapping.headerRows])
  const valid = isValidMapping(mapping, statementWidth(rows, mapping.headerRows))
  const read = useMemo(() => {
    if (!valid) return null
    const result = readStatement(rows, mapping, (code) => decimalsOf(code ?? currency))
    return flip ? { ...result, lines: flipStatement(result.lines) } : result
  }, [rows, mapping, valid, currency, flip])

  const patch = (over: Partial<ColumnMapping>) => setDraft({ ...draft, mapping: { ...draft.mapping, ...over } })

  const columnLabel = (column: StatementColumn) => {
    const name = column.name.trim()
    const sample = clip(column.sample.trim(), SAMPLE_MAX)
    return `${column.index + 1}. ${name && sample ? `${name} — ${sample}` : name || sample}`
  }
  // Колонка, вибрана раніше, лишається у списку, навіть якщо з новою кількістю рядків заголовка вона порожня.
  const columnOptions: Option[] = [
    ...columns.map((column) => ({ value: String(column.index), label: columnLabel(column) })),
    ...takenColumns(mapping)
      .filter((index) => !columns.some((column) => column.index === index))
      .map((index) => ({ value: String(index), label: `${index + 1}.` })),
  ]
  const optional: Option[] = [{ value: '', label: t('statement.columns.none') }, ...columnOptions]
  const toColumn = (value: string) => (value === '' ? null : Number(value))

  // Хоч один рядок має лишитися на операції.
  const headerMax = Math.max(mapping.headerRows, Math.min(HEADER_ROWS_MAX, rows.length - 1))
  const headerOptions: Option[] = Array.from({ length: headerMax + 1 }, (_, n) => ({
    value: String(n),
    label: n === 0 ? t('statement.columns.none') : String(n),
  }))
  const firstRow = clip((rows[mapping.headerRows] ?? []).filter((cell) => cell.trim() !== '').join(' · '), ROW_MAX)

  const setMode = (mode: 'one' | 'two') => {
    if ((mode === 'two') === twoColumns) return
    const next: Partial<ColumnMapping> =
      mode === 'two'
        ? { amount: null, debit: mapping.amount, credit: null }
        : { amount: mapping.debit ?? mapping.credit ?? columns.find((column) => column.index !== mapping.date)?.index ?? null, debit: null, credit: null }
    setDraft({ ...draft, mapping: { ...draft.mapping, ...next } })
  }

  const taken = takenColumns(mapping)
  const textColumns = columns.filter((column) => !taken.includes(column.index))
  const toggleText = (index: number) =>
    patch({ description: mapping.description.includes(index) ? mapping.description.filter((c) => c !== index) : [...mapping.description, index] })

  const lines = read?.lines ?? []
  const skipped = read?.skipped.length ?? 0
  // Валюта, запам'ятана для такої виписки, лишається у списку, навіть якщо її вже прибрали з обліку: інакше її не змінити.
  const currencyOptions: Option[] = [...new Set([...household.currencies, currency])].map((code) => ({ value: code, label: code }))

  return (
    <>
      <div className="page-body import-body">
        {!initial && <Notice kind="info">{t('statement.columns.unknown')}</Notice>}

        <section className="section">
          <div className="card">
            <div className="form-fields in-card">
              <Field
                label={t('statement.columns.headerRows')}
                hint={
                  <>
                    {t('statement.columns.headerRowsHint')}
                    {firstRow && <span className="statement-sample">{t('statement.columns.firstRow', { row: firstRow })}</span>}
                  </>
                }
              >
                <Select value={String(mapping.headerRows)} options={headerOptions} onChange={(next) => patch({ headerRows: Number(next) })} />
              </Field>

              <Field label={t('statement.columns.date')}>
                <Select value={String(mapping.date)} options={columnOptions} onChange={(next) => patch({ date: Number(next) })} />
              </Field>
              <Field label={t('statement.columns.dateFormat')}>
                <Select
                  value={mapping.dateFormat}
                  options={DATE_FORMATS.map((value) => ({ value, label: t(`statement.columns.format.${value}`) }))}
                  onChange={(dateFormat) => patch({ dateFormat })}
                />
              </Field>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="card">
            <div className="form-fields in-card">
              <FieldGroup label={t('statement.columns.amountMode')}>
                <Segmented
                  label={t('statement.columns.amountMode')}
                  value={twoColumns ? 'two' : 'one'}
                  options={[
                    { value: 'one', label: t('statement.columns.mode.one') },
                    { value: 'two', label: t('statement.columns.mode.two') },
                  ]}
                  onChange={setMode}
                />
              </FieldGroup>
              {twoColumns ? (
                <>
                  <Field label={t('statement.columns.debit')}>
                    <Select value={mapping.debit === null ? '' : String(mapping.debit)} options={optional} onChange={(next) => patch({ debit: toColumn(next) })} />
                  </Field>
                  <Field label={t('statement.columns.credit')}>
                    <Select value={mapping.credit === null ? '' : String(mapping.credit)} options={optional} onChange={(next) => patch({ credit: toColumn(next) })} />
                  </Field>
                </>
              ) : (
                <>
                  <Field label={t('statement.columns.amount')} hint={t('statement.columns.amountHint')}>
                    <Select value={String(mapping.amount)} options={columnOptions} onChange={(next) => patch({ amount: Number(next) })} />
                  </Field>
                  <SwitchRow
                    label={t('statement.columns.flip')}
                    hint={t('statement.columns.flipHint')}
                    checked={draft.flip}
                    onChange={(next) => setDraft({ ...draft, flip: next })}
                  />
                </>
              )}
            </div>
          </div>
        </section>

        <section className="section">
          <div className="card">
            <div className="form-fields in-card">
              <FieldGroup label={t('statement.columns.description')} hint={t('statement.columns.descriptionHint')}>
                <div className="chips statement-chips">
                  {textColumns.map((column) => (
                    <Chip key={column.index} selected={mapping.description.includes(column.index)} onClick={() => toggleText(column.index)}>
                      {columnLabel(column)}
                    </Chip>
                  ))}
                </div>
              </FieldGroup>

              <Field label={t('statement.columns.currency')}>
                <Select
                  value={mapping.currency === null ? '' : String(mapping.currency)}
                  options={[{ value: '', label: t('statement.columns.currencyOne') }, ...columnOptions]}
                  onChange={(next) => patch({ currency: toColumn(next) })}
                />
              </Field>
              {mapping.currency === null && currencyOptions.length > 1 && (
                <Field label={t('statement.columns.currencyOf')}>
                  <Select value={currency} options={currencyOptions} onChange={(next) => setDraft({ ...draft, currency: next === base ? null : next })} />
                </Field>
              )}
            </div>
          </div>
        </section>

        <section className="section">
          <h2 className="section-title">{t('statement.columns.preview')}</h2>
          {!valid && <Notice kind="error">{t('statement.columns.invalid')}</Notice>}
          {valid && lines.length === 0 && <Notice kind="error">{t('statement.columns.nothing')}</Notice>}
          {lines.length > 0 && (
            <>
              <div className="card statement-preview">
                {lines.slice(0, PREVIEW).map((line) => (
                  <div key={line.line} className="statement-row">
                    <div className="statement-main">
                      <div className="statement-head">
                        <span className="statement-text">{line.description || t('statement.row.noDescription')}</span>
                        <span className={`tx-amount ${line.kind}`}>
                          {fmt.moneyIn(line.kind === 'income' ? line.amount : -line.amount, line.currency ?? currency, line.kind === 'income' ? 'always' : 'auto')}
                        </span>
                      </div>
                      <span className="statement-sub">{shortDate(line.date, locale, today)}</span>
                    </div>
                  </div>
                ))}
              </div>
              <p className="section-hint">
                {skipped > 0 ? t('statement.columns.readSkipped', { n: lines.length, skipped }) : t('statement.columns.read', { n: lines.length })}
              </p>
            </>
          )}
        </section>
      </div>

      <div className="form-bottom">
        <button
          type="button"
          className="button button-large"
          disabled={!valid || lines.length === 0}
          onClick={() => onDone({ mapping, currency: draft.currency, flip })}
        >
          {t('common.done')}
        </button>
      </div>
    </>
  )
}
