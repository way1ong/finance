import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../app/i18n'
import { useLocal } from '../app/queries'
import { ConfirmDialog } from '../components/Dialog'
import { Notice } from '../components/Fields'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { countRecords, type ExportFile } from '../lib/exchange'
import { dateTime } from '../lib/format'
import type { TableName } from '../lib/model'
import {
  checkImportFile,
  deliverExport,
  getSnapshotTime,
  IMPORT_ACCEPT,
  prepareExport,
  readTables,
  restoreFromFile,
  undoRestore,
  type ImportCheck,
  type PreparedExport,
} from '../services/exchange'
import type { MessageKey } from '../i18n/dictionaries'

/** Як часто готується свіжий файл, доки екран відкритий. */
const REFRESH_MS = 30_000

type Message = { kind: 'success' | 'error' | 'info'; text: string }

/** Текст помилки для файлу, який не можна імпортувати. */
export function importErrorKey(check: Exclude<ImportCheck, { ok: true }>): MessageKey {
  switch (check.reason) {
    case 'newer':
      return 'exchange.errorNewer'
    case 'invalid':
      return 'exchange.errorInvalid'
    case 'stale':
      return 'exchange.errorStale'
    case 'unreadable':
      return 'exchange.errorRead'
    default:
      return 'exchange.errorNotFinance'
  }
}

export function ExchangeScreen() {
  const { t, locale } = useI18n()
  const lastExportAt = useLocal<string>('lastExportAt')
  const snapshotAt = useLiveQuery(async () => (await getSnapshotTime()) ?? null, [])
  const fileInput = useRef<HTMLInputElement>(null)
  const prepared = useRef<PreparedExport | null>(null)
  const [ready, setReady] = useState(false)
  const [message, setMessage] = useState<Message | null>(null)
  const [pending, setPending] = useState<{ file: ExportFile; now: Record<TableName, number> } | null>(null)
  const [confirmUndo, setConfirmUndo] = useState(false)
  const [busy, setBusy] = useState(false)

  // Файл готується наперед: «Поділитися» має викликатися одразу по натисканню.
  useEffect(() => {
    let cancelled = false
    const refresh = () =>
      void prepareExport(__APP_VERSION__).then((next) => {
        if (cancelled) return
        prepared.current = next
        setReady(true)
      })
    refresh()
    const timer = setInterval(refresh, REFRESH_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [snapshotAt])

  const counts = (c: Record<TableName, number>) =>
    t('exchange.counts', { transactions: c.transactions, members: c.members, categories: c.categories })

  const doExport = async () => {
    const file = prepared.current
    if (!file) return
    setMessage(null)
    try {
      const outcome = await deliverExport(file)
      if (outcome === 'shared') setMessage({ kind: 'success', text: t('exchange.shared') })
      if (outcome === 'downloaded') setMessage({ kind: 'success', text: t('exchange.downloaded', { name: file.name }) })
    } catch {
      setMessage({ kind: 'error', text: t('common.saveFailed') })
    }
  }

  const onFile = async (file: File | undefined) => {
    if (fileInput.current) fileInput.current.value = ''
    if (!file) return
    setMessage(null)
    const check = await checkImportFile(file)
    if (!check.ok) {
      const time = check.reason === 'stale' ? dateTime(check.lastImportedAt, locale) : ''
      return setMessage({ kind: 'error', text: t(importErrorKey(check), { time }) })
    }
    setPending({ file: check.file, now: countRecords(await readTables()) })
  }

  const restore = async () => {
    if (!pending) return
    setBusy(true)
    try {
      await restoreFromFile(pending.file)
      setMessage({ kind: 'success', text: t('exchange.restored') })
    } catch {
      setMessage({ kind: 'error', text: t('exchange.errorInvalid') })
    } finally {
      setPending(null)
      setBusy(false)
    }
  }

  const undo = async () => {
    setConfirmUndo(false)
    setBusy(true)
    try {
      if (await undoRestore()) setMessage({ kind: 'success', text: t('exchange.undone') })
    } finally {
      setBusy(false)
    }
  }

  const author = pending?.file.tables.members.find((m) => m.id === pending.file.memberId)?.name

  return (
    <Page title={t('more.exchange')} back="more">
      <Section title={t('exchange.export')} hint={t('exchange.exportHint')}>
        <div className="form-fields in-card">
          <button type="button" className="button button-large" disabled={!ready || busy} onClick={() => void doExport()}>
            {t('exchange.exportButton')}
          </button>
          <span className="field-hint">
            {lastExportAt ? t('exchange.lastExport', { time: dateTime(lastExportAt, locale) }) : t('exchange.neverExported')}
          </span>
        </div>
      </Section>

      <Section title={t('exchange.restore')} hint={t('exchange.restoreHint')}>
        <div className="form-fields in-card">
          <button type="button" className="button button-plain button-large" disabled={busy} onClick={() => fileInput.current?.click()}>
            {t('exchange.chooseFile')}
          </button>
        </div>
        {snapshotAt && (
          <ListRow
            icon="undo"
            label={t('exchange.undo')}
            detail={t('exchange.undoHint', { time: dateTime(snapshotAt, locale) })}
            onClick={() => setConfirmUndo(true)}
            disabled={busy}
          />
        )}
      </Section>

      {message && <Notice kind={message.kind}>{message.text}</Notice>}

      <input
        ref={fileInput}
        type="file"
        accept={IMPORT_ACCEPT}
        hidden
        onChange={(e) => void onFile(e.target.files?.[0])}
      />

      {pending && (
        <ConfirmDialog
          title={t('exchange.replaceTitle')}
          confirmLabel={t('exchange.replaceConfirm')}
          danger
          onCancel={() => setPending(null)}
          onConfirm={() => void restore()}
        >
          <p>
            {t('exchange.fileFrom', { time: dateTime(pending.file.exportedAt, locale) })}
            {author ? ` · ${t('exchange.fileBy', { name: author })}` : ''}
          </p>
          <p>{t('exchange.replaceFile', { counts: counts(countRecords(pending.file.tables)) })}</p>
          <p>{t('exchange.replaceNow', { counts: counts(pending.now) })}</p>
          <p>{t('exchange.replaceText')}</p>
        </ConfirmDialog>
      )}

      {confirmUndo && (
        <ConfirmDialog
          title={t('exchange.undoTitle')}
          confirmLabel={t('common.restore')}
          danger
          onCancel={() => setConfirmUndo(false)}
          onConfirm={() => void undo()}
        >
          {t('exchange.undoText')}
        </ConfirmDialog>
      )}
    </Page>
  )
}
