import { useRef, useState } from 'react'
import { useI18n } from '../app/i18n'
import { navigate, withQuery } from '../app/router'
import { beginStatement, markStatementUndone, useStatementSession, type StatementOutcome } from '../app/statementSession'
import { useToday } from '../app/today'
import { ConfirmDialog } from '../components/Dialog'
import { Notice } from '../components/Fields'
import { Page, Section } from '../components/Page'
import { guessMapping } from '../lib/statement'
import { sampleStatement } from '../lib/statementSample'
import {
  MAX_STATEMENT_BYTES,
  MAX_STATEMENT_ROWS,
  STATEMENT_ACCEPT,
  openStatementFile,
  recallStatementSetup,
  undoStatementImport,
  type StatementFileError,
} from '../services/statement'

const BACK = 'more'

/**
 * «Виписка з банку»: вибір файлу CSV. Файл читається на телефоні; що з нього стане записами,
 * вирішує екран перегляду, а цей лише пояснює порядок і показує підсумок останнього додавання.
 */
export function StatementScreen() {
  const { t } = useI18n()
  const { file, setup, outcome } = useStatementSession()
  const today = useToday()
  const fileInput = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<StatementFileError | null>(null)
  const [busy, setBusy] = useState(false)

  const open = async (chosen: Blob, name: string) => {
    setError(null)
    setBusy(true)
    try {
      const check = await openStatementFile(chosen, name)
      if (!check.ok) {
        setError(check.reason)
        return
      }
      const { rows } = check.file
      const remembered = await recallStatementSetup(rows)
      const guessed = remembered ? null : guessMapping(rows)
      if (remembered) beginStatement(check.file, remembered, 'remembered')
      else beginStatement(check.file, guessed ? { mapping: guessed, currency: null, flip: false } : null, 'guessed')
      // Без здогадки про колонки перегляду ще нема з чого скласти: спершу їх вказують вручну.
      navigate(remembered || guessed ? 'more/statement/review' : 'more/statement/columns')
    } catch {
      setError('unreadable')
    } finally {
      setBusy(false)
    }
  }

  const onFile = (chosen: File | undefined) => {
    if (fileInput.current) fileInput.current.value = ''
    if (chosen) void open(chosen, chosen.name)
  }

  // Приклад іде тим самим шляхом, що й файл банку: текст CSV, з якого застосунок сам упізнає колонки.
  const openSample = () => void open(new Blob([sampleStatement(today)], { type: 'text/csv' }), t('statement.sampleName'))

  return (
    <Page title={t('statement.title')} back={BACK}>
      {outcome && <Outcome outcome={outcome} />}

      <Section title={t('statement.how')} hint={t('statement.privacy')}>
        <ol className="statement-steps">
          <li>{t('statement.step1')}</li>
          <li>{t('statement.step2')}</li>
          <li>{t('statement.step3')}</li>
        </ol>
        <div className="form-fields in-card">
          <button type="button" className="button button-large" disabled={busy} onClick={() => fileInput.current?.click()}>
            {t('statement.choose')}
          </button>
          {error && (
            <Notice kind="error">{t(`statement.error.${error}`, { rows: MAX_STATEMENT_ROWS, mb: Math.round(MAX_STATEMENT_BYTES / 1024 / 1024) })}</Notice>
          )}
          {/* Виписку вибрано, але не додано: до неї можна повернутися, доки застосунок відкритий. */}
          {file && !error && (
            <button
              type="button"
              className="button button-plain button-large"
              onClick={() => navigate(setup ? 'more/statement/review' : 'more/statement/columns')}
            >
              {t('statement.resume', { name: file.name || t('statement.unnamed') })}
            </button>
          )}
        </div>
      </Section>

      <Section hint={t('statement.sampleHint')}>
        <div className="form-fields in-card">
          <button type="button" className="button button-plain button-large" disabled={busy} onClick={openSample}>
            {t('statement.sample')}
          </button>
        </div>
      </Section>

      <input ref={fileInput} type="file" accept={STATEMENT_ACCEPT} hidden onChange={(e) => onFile(e.target.files?.[0])} />
    </Page>
  )
}

/**
 * Чим закінчилося останнє додавання. Доки застосунок відкритий і з наступної виписки нічого не додано,
 * ці записи можна прибрати одним рухом.
 */
function Outcome({ outcome }: { outcome: StatementOutcome }) {
  const { t } = useI18n()
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const count = outcome.ids.length

  const undo = async () => {
    setConfirm(false)
    setFailed(false)
    setBusy(true)
    try {
      markStatementUndone(await undoStatementImport(outcome.ids))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  if (outcome.undone !== null) return <Notice kind="success">{t('statement.undone', { n: outcome.undone })}</Notice>

  return (
    <>
      <Notice kind="success">{t('statement.done', { n: count })}</Notice>
      <div className="statement-after">
        {/* Виписка рідко вкладається в один місяць: записи відкриваються за весь час, щоб було видно всі додані. */}
        <button type="button" className="button button-small" onClick={() => navigate(withQuery('records', { scope: 'all' }))}>
          {t('statement.toRecords')}
        </button>
        <button type="button" className="button button-plain button-small" disabled={busy} onClick={() => setConfirm(true)}>
          {t('statement.undo')}
        </button>
      </div>
      {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}
      {confirm && (
        <ConfirmDialog
          title={t('statement.undoTitle')}
          confirmLabel={t('statement.undoConfirm')}
          danger
          onCancel={() => setConfirm(false)}
          onConfirm={() => void undo()}
        >
          {t('statement.undoText', { n: count })}
        </ConfirmDialog>
      )}
    </>
  )
}
