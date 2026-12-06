import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useI18n } from '../app/i18n'
import { finishImport, setChoice, setChoices, useImportSession, type ImportOutcome } from '../app/importSession'
import { goUp, navigate } from '../app/router'
import { ConfirmDialog } from '../components/Dialog'
import { Notice } from '../components/Fields'
import { Icon } from '../components/Icon'
import type { MessageKey } from '../i18n/dictionaries'
import type { ExportFile } from '../lib/exchange'
import { dateTime } from '../lib/format'
import {
  MERGE_GROUPS,
  acceptAll,
  choiceOf,
  resolveChoices,
  undecided,
  type MergeChoice,
  type MergeChoices,
  type MergeGroup,
  type MergeItem,
  type MergePlan,
} from '../lib/merge'
import type { TableName } from '../lib/model'
import { mergeFromFile, previewImport, restoreFromFile, type ImportPreview } from '../services/exchange'
import { DecisionCard, NewRow, useRecordText } from './ImportItems'

const BACK = 'more/exchange'

/** Скільки записів групи видно одразу й скільки додає «Показати ще». */
const PAGE = 20
const MORE = 50

/** Спершу те, що без рішення не застосувати; нові записи — останніми, бо їх найбільше. */
const SECTION_ORDER: readonly MergeGroup[] = ['conflict', 'duplicate', 'deleted', 'changed', 'new']

const HINTS: Partial<Record<MergeGroup, MessageKey>> = {
  conflict: 'import.hint.conflict',
  duplicate: 'import.hint.duplicate',
  deleted: 'import.hint.deleted',
}

/** Перегляд вибраного файлу: злиття по групах або заміна всіх даних. Бази не змінює до підтвердження. */
export function ImportScreen() {
  const { t } = useI18n()
  const { file, choices } = useImportSession()
  const leaving = useRef(false)

  // Файл живе лише в пам'яті: після перезавантаження сторінки тут нема чого показувати.
  useEffect(() => {
    if (!file && !leaving.current) navigate(BACK, { replace: true })
  }, [file])

  const done = (outcome: ImportOutcome) => {
    leaving.current = true
    finishImport(outcome)
    goUp(BACK)
  }

  return (
    <div className="form-screen">
      <header className="page-header">
        <button type="button" className="icon-button" onClick={() => goUp(BACK)} aria-label={t('common.back')}>
          <Icon name="back" />
        </button>
        <h1>{t('import.title')}</h1>
      </header>
      {file && <ImportBody file={file} choices={choices} onDone={done} />}
    </div>
  )
}

interface ImportBodyProps {
  file: ExportFile
  choices: MergeChoices
  onDone: (outcome: ImportOutcome) => void
}

function ImportBody({ file, choices, onDone }: ImportBodyProps) {
  const { t, locale } = useI18n()
  const live = useLiveQuery(() => previewImport(file), [file])
  const [confirmReplace, setConfirmReplace] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  // Доки зміни записуються, на екрані лишається те, що користувач підтвердив.
  const shown = useRef<ImportPreview | undefined>(undefined)
  if (!busy && live) shown.current = live
  const preview = shown.current

  if (!preview) return <div className="page-body import-body" />

  const counts = (c: Record<TableName, number>) =>
    t('exchange.counts', {
      transactions: c.transactions,
      members: c.members,
      categories: c.categories,
      planItems: c.planItems,
      goals: c.goals,
    })
  const author = file.tables.members.find((m) => m.id === file.memberId)?.name

  const run = async (work: () => Promise<ImportOutcome>) => {
    setConfirmReplace(false)
    setFailed(false)
    setBusy(true)
    try {
      onDone(await work())
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }
  const merge = () => run(async () => ({ kind: 'merged', result: await mergeFromFile(file, choices) }))
  const replace = () =>
    run(async () => {
      await restoreFromFile(file)
      return { kind: 'restored' }
    })

  const plan = preview.mode === 'merge' ? preview.plan : null
  const open = plan ? undecided(plan, choices).length : 0

  return (
    <>
      <div className="page-body import-body">
        <div className="card import-file">
          <p className="import-file-title">
            <strong>{t('exchange.fileFrom', { time: dateTime(file.exportedAt, locale) })}</strong>
            {author && <span>{t('exchange.fileBy', { name: author })}</span>}
          </p>
          <p>{t('exchange.inFile', { counts: counts(preview.inFile) })}</p>
          <p>{t('exchange.onPhone', { counts: counts(preview.onPhone) })}</p>
        </div>

        {plan ? (
          <MergeView file={file} plan={plan} choices={choices} disabled={busy} onReplace={() => setConfirmReplace(true)} />
        ) : (
          <RestoreOnly preview={preview} />
        )}

        {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}
      </div>

      <div className="form-bottom">
        {plan ? (
          <>
            {plan.items.length > 0 && <Status plan={plan} choices={choices} open={open} />}
            <button type="button" className="button button-large" disabled={busy || open > 0} onClick={() => void merge()}>
              {plan.items.length > 0 ? t('import.apply') : t('common.done')}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="button button-plain button-danger button-large"
            disabled={busy}
            onClick={() => setConfirmReplace(true)}
          >
            {t('import.replace')}
          </button>
        )}
      </div>

      {confirmReplace && (
        <ConfirmDialog
          title={t('exchange.replaceTitle')}
          confirmLabel={t('exchange.replaceConfirm')}
          danger
          onCancel={() => setConfirmReplace(false)}
          onConfirm={() => void replace()}
        >
          <p>{t('exchange.inFile', { counts: counts(preview.inFile) })}</p>
          <p>{t('exchange.onPhone', { counts: counts(preview.onPhone) })}</p>
          <p>{t('exchange.replaceText')}</p>
        </ConfirmDialog>
      )}
    </>
  )
}

/** Файл, який не можна злити: пояснення, чому з нього лишається тільки повне відновлення. */
function RestoreOnly({ preview }: { preview: ImportPreview }) {
  const { t, locale } = useI18n()
  const { mode, file } = preview
  const theirs = file.tables.household[0]?.baseCurrency ?? ''
  const text =
    mode === 'stale'
      ? t('import.stale.text', { time: preview.lastImportedAt ? dateTime(preview.lastImportedAt, locale) : '' })
      : mode === 'currency'
        ? t('import.currency.text', { currency: theirs })
        : t('import.own.text')
  const title = mode === 'stale' ? t('import.stale.title') : mode === 'currency' ? t('import.currency.title') : t('import.own.title')

  return (
    <>
      <div className="card callout callout-long">
        <span className="callout-icon">
          <Icon name={mode === 'own' ? 'info' : 'warning'} />
        </span>
        <div className="callout-main">
          <strong>{title}</strong>
          <p>{text}</p>
        </div>
      </div>
      <p className="section-hint">{t('import.replaceHint')}</p>
    </>
  )
}

interface MergeViewProps {
  file: ExportFile
  plan: MergePlan
  choices: MergeChoices
  disabled: boolean
  onReplace: () => void
}

function MergeView({ file, plan, choices, disabled, onReplace }: MergeViewProps) {
  const { t } = useI18n()
  const text = useRecordText(file.tables)
  const [limits, setLimits] = useState<Record<MergeGroup, number>>(() => ({
    new: PAGE,
    changed: PAGE,
    deleted: PAGE,
    conflict: PAGE,
    duplicate: PAGE,
  }))

  const byGroup = useMemo(() => {
    const out: Record<MergeGroup, MergeItem[]> = { new: [], changed: [], deleted: [], conflict: [], duplicate: [] }
    for (const item of plan.items) out[item.group].push(item)
    return out
  }, [plan])
  // Те, що справді буде застосовано: потрібний тип чи персонаж приймається разом із записом.
  const decided = useMemo(() => resolveChoices(plan, choices), [plan, choices])

  const canAcceptAll = plan.items.some((item) => item.group !== 'conflict' && item.group !== 'duplicate' && choiceOf(item, choices) !== 'accept')

  return (
    <>
      <div className="card merge-summary">
        {MERGE_GROUPS.map((group) => {
          const count = plan.counts[group]
          const waiting = byGroup[group].some((item) => choiceOf(item, choices) === null)
          return (
            <div key={group} className={`merge-stat${count === 0 ? ' zero' : ''}${waiting ? ' waiting' : ''}`}>
              <strong>{count}</strong>
              <span>{t(`import.short.${group}`)}</span>
            </div>
          )
        })}
      </div>

      {plan.items.length === 0 && <Notice kind="success">{t('import.nothing')}</Notice>}

      {plan.separateStart && (
        <div className="card callout callout-long">
          <span className="callout-icon">
            <Icon name="warning" />
          </span>
          <div className="callout-main">
            <strong>{t('import.separate.title')}</strong>
            <p>{t('import.separate.text')}</p>
          </div>
        </div>
      )}

      {canAcceptAll && (
        <>
          <button
            type="button"
            className="button button-plain button-large merge-accept-all"
            disabled={disabled}
            onClick={() => setChoices(acceptAll(plan, choices))}
          >
            {t('import.acceptAll')}
          </button>
          <p className="section-hint">{t('import.acceptAllHint')}</p>
        </>
      )}

      {SECTION_ORDER.map((group) => {
        const items = byGroup[group]
        if (items.length === 0) return null
        const limit = limits[group]
        const hint = HINTS[group]
        return (
          <section className="section" key={group}>
            <h2 className="section-title">
              {t(`import.group.${group}`)} · {items.length}
            </h2>
            {hint && <p className="section-hint merge-hint">{t(hint)}</p>}
            <div className="card">
              {items.slice(0, limit).map((item) => {
                const choice = choiceOf(item, choices)
                if (group !== 'new') {
                  return (
                    <DecisionCard
                      key={item.key}
                      item={item}
                      text={text}
                      choice={choice}
                      onChoose={(next: MergeChoice) => setChoice(item.key, next)}
                    />
                  )
                }
                const accepted = decided.get(item.key) === 'accept'
                return (
                  <NewRow
                    key={item.key}
                    item={item}
                    text={text}
                    accepted={accepted}
                    needed={accepted && choice !== 'accept'}
                    onToggle={() => setChoice(item.key, choice === 'accept' ? 'skip' : 'accept')}
                  />
                )
              })}
            </div>
            {items.length > limit && (
              <button
                type="button"
                className="button button-plain button-large merge-more"
                onClick={() => setLimits({ ...limits, [group]: limit + MORE })}
              >
                {t('common.showMore')}
              </button>
            )}
          </section>
        )
      })}

      <section className="section">
        <button type="button" className="link" disabled={disabled} onClick={onReplace}>
          {t('import.replace')}
        </button>
        <p className="section-hint">{t('import.replaceHint')}</p>
      </section>
    </>
  )
}

/** Рядок над кнопкою: скільки ще вирішити або що буде зроблено. */
function Status({ plan, choices, open }: { plan: MergePlan; choices: MergeChoices; open: number }) {
  const { t } = useI18n()
  if (open > 0) return <p className="import-status waiting">{t('import.left', { n: open })}</p>

  const decided = resolveChoices(plan, choices)
  const tally = { accept: 0, keep: 0, duplicate: 0, skip: 0 }
  for (const item of plan.items) {
    const choice = decided.get(item.key)
    if (choice === 'accept') tally.accept++
    else if (choice === 'skip') tally.skip++
    else if (item.group === 'duplicate') tally.duplicate++
    else tally.keep++
  }
  const parts = [
    tally.accept > 0 && t('import.will.accept', { n: tally.accept }),
    tally.keep > 0 && t('import.will.keep', { n: tally.keep }),
    tally.duplicate > 0 && t('import.will.duplicate', { n: tally.duplicate }),
    tally.skip > 0 && t('import.will.skip', { n: tally.skip }),
  ].filter(Boolean)
  return <p className="import-status">{parts.join(' · ')}</p>
}
