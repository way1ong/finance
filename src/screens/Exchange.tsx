import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../app/i18n'
import { beginImport, dismissOutcome, useImportSession, type ImportOutcome } from '../app/importSession'
import { useLocal } from '../app/queries'
import { navigate } from '../app/router'
import { ConfirmDialog } from '../components/Dialog'
import { Notice } from '../components/Fields'
import { FilePasswordDialog } from '../components/FilePasswordDialog'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { dateTime } from '../lib/format'
import { isValidPassword } from '../lib/secretBox'
import {
  checkImport,
  checkImportFile,
  deliverExport,
  getSnapshotTime,
  IMPORT_ACCEPT,
  prepareExport,
  setExportPassword,
  undoLastImport,
  type ImportCheck,
  type PasswordTried,
  type PreparedExport,
} from '../services/exchange'
import type { MessageKey } from '../i18n/dictionaries'

/** Як часто готується свіжий файл, доки екран відкритий. */
const REFRESH_MS = 30_000

/** Повідомлення стоїть у картці тієї дії, якої стосується: так його видно без прокрутки. */
type Message = { kind: 'success' | 'error' | 'info'; text: string; place: 'export' | 'import' }

/** Файл, який не можна імпортувати й на який пароля не питають. */
export type ImportRefusal = Exclude<ImportCheck, { ok: true } | { reason: 'password' }>

/** Текст помилки для файлу, який не можна імпортувати. */
export function importErrorKey(check: ImportRefusal): MessageKey {
  switch (check.reason) {
    case 'newer':
      return 'exchange.errorNewer'
    case 'invalid':
      return 'exchange.errorInvalid'
    case 'unreadable':
      return 'exchange.errorRead'
    case 'damaged':
      return 'exchange.errorDamaged'
    default:
      return 'exchange.errorNotFinance'
  }
}

/** Зашифрований файл, що чекає на пароль. */
export interface LockedFile {
  text: string
  tried: PasswordTried
}

export function ExchangeScreen() {
  const { t, locale } = useI18n()
  const { outcome } = useImportSession()
  const lastExportAt = useLocal<string>('lastExportAt')
  const storedPassword = useLocal<unknown>('exportPassword')
  const hasPassword = typeof storedPassword === 'string' && isValidPassword(storedPassword)
  const snapshotAt = useLiveQuery(async () => (await getSnapshotTime()) ?? null, [])
  const fileInput = useRef<HTMLInputElement>(null)
  const prepared = useRef<PreparedExport | null>(null)
  const [ready, setReady] = useState(false)
  const [message, setMessageState] = useState<Message | null>(null)
  const [confirmUndo, setConfirmUndo] = useState(false)
  const [busy, setBusy] = useState(false)
  const [locked, setLocked] = useState<LockedFile | null>(null)
  const [unlocking, setUnlocking] = useState(false)

  // Нове повідомлення заступає підсумок останнього імпорту.
  const setMessage = (next: Message | null) => {
    if (next) dismissOutcome()
    setMessageState(next)
  }

  // Файл готується наперед: «Поділитися» має викликатися одразу по натисканню.
  useEffect(() => {
    let cancelled = false
    const refresh = () =>
      void prepareExport(__APP_VERSION__).then((next) => {
        if (cancelled) return
        prepared.current = next
        setReady(true)
      })
    // Зі зміною пароля старий готовий файл уже не годиться: кнопка чекає на новий.
    prepared.current = null
    setReady(false)
    refresh()
    const timer = setInterval(refresh, REFRESH_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [snapshotAt, hasPassword])

  const doExport = async () => {
    const file = prepared.current
    if (!file) return
    setMessage(null)
    try {
      const outcome = await deliverExport(file)
      if (outcome === 'shared') setMessage({ kind: 'success', text: t('exchange.shared'), place: 'export' })
      if (outcome === 'downloaded')
        setMessage({ kind: 'success', text: t('exchange.downloaded', { name: file.name }), place: 'export' })
    } catch {
      setMessage({ kind: 'error', text: t('common.saveFailed'), place: 'export' })
    }
  }

  const onFile = async (file: File | undefined) => {
    if (fileInput.current) fileInput.current.value = ''
    if (!file) return
    setMessage(null)
    accept(await checkImportFile(file))
  }

  const accept = (check: ImportCheck) => {
    if (check.ok) {
      setLocked(null)
      // Що з файлом можна зробити, показує екран імпорту; база до підтвердження не змінюється.
      beginImport(check.file)
      navigate('more/exchange/import')
      return
    }
    if (check.reason === 'password') return setLocked({ text: check.text, tried: check.tried })
    setLocked(null)
    setMessage({ kind: 'error', text: t(importErrorKey(check)), place: 'import' })
  }

  const unlock = async (password: string, remember: boolean) => {
    if (!locked) return
    setUnlocking(true)
    try {
      const check = await checkImport(locked.text, password)
      if (check.ok && remember) await setExportPassword(password)
      accept(check)
    } catch {
      setLocked(null)
      setMessage({ kind: 'error', text: t('exchange.errorRead'), place: 'import' })
    } finally {
      setUnlocking(false)
    }
  }

  const undo = async () => {
    setConfirmUndo(false)
    setBusy(true)
    try {
      if (await undoLastImport()) setMessage({ kind: 'success', text: t('exchange.undone'), place: 'import' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Page title={t('more.exchange')} back="more">
      {!message && outcome && <OutcomeNotice outcome={outcome} />}

      <Section title={t('exchange.export')} hint={t('exchange.exportHint')}>
        <div className="form-fields in-card">
          <button type="button" className="button button-large" disabled={!ready || busy} onClick={() => void doExport()}>
            {t('exchange.exportButton')}
          </button>
          <span className="field-hint">
            {lastExportAt ? t('exchange.lastExport', { time: dateTime(lastExportAt, locale) }) : t('exchange.neverExported')}
          </span>
          {storedPassword !== undefined && <span className="field-hint">{t(hasPassword ? 'exchange.encrypted' : 'exchange.notEncrypted')}</span>}
          {message?.place === 'export' && <Notice kind={message.kind}>{message.text}</Notice>}
        </div>
        <ListRow
          icon="lock"
          label={t('exchange.password')}
          value={storedPassword === undefined ? undefined : t(hasPassword ? 'exchange.passwordOn' : 'exchange.passwordOff')}
          chevron
          onClick={() => navigate('more/exchange/password')}
        />
      </Section>

      <Section title={t('exchange.import')} hint={t('exchange.importHint')}>
        <div className="form-fields in-card">
          <button type="button" className="button button-plain button-large" disabled={busy} onClick={() => fileInput.current?.click()}>
            {t('exchange.chooseFile')}
          </button>
          {message?.place === 'import' && <Notice kind={message.kind}>{message.text}</Notice>}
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

      <input
        ref={fileInput}
        type="file"
        accept={IMPORT_ACCEPT}
        hidden
        onChange={(e) => void onFile(e.target.files?.[0])}
      />

      {locked && (
        <FilePasswordDialog
          tried={locked.tried}
          hasOwn={hasPassword}
          busy={unlocking}
          onSubmit={(password, remember) => void unlock(password, remember)}
          onCancel={() => setLocked(null)}
        />
      )}

      {confirmUndo && (
        <ConfirmDialog
          title={t('exchange.undoTitle')}
          confirmLabel={t('common.restore')}
          danger
          onCancel={() => setConfirmUndo(false)}
          onConfirm={() => void undo()}
        >
          {t('exchange.undoText', { time: snapshotAt ? dateTime(snapshotAt, locale) : '' })}
        </ConfirmDialog>
      )}
    </Page>
  )
}

/** Чим закінчився останній імпорт і чи треба передавати файл назад. */
function OutcomeNotice({ outcome }: { outcome: ImportOutcome }) {
  const { t } = useI18n()
  if (outcome.kind === 'restored') return <Notice kind="success">{t('exchange.restored')}</Notice>

  const { accepted, kept, duplicates, skipped, outgoing } = outcome.result
  const parts = [
    accepted > 0 && t('import.done.accepted', { n: accepted }),
    kept > 0 && t('import.done.kept', { n: kept }),
    duplicates > 0 && t('import.done.duplicates', { n: duplicates }),
    skipped > 0 && t('import.done.skipped', { n: skipped }),
  ].filter(Boolean)
  return (
    <>
      <Notice kind="success">
        {parts.length ? t('import.done', { summary: parts.join(' · ') }) : t('import.done.nothing')}
        {skipped > 0 ? ` ${t('import.done.skippedHint')}` : ''}
      </Notice>
      <Notice kind={outgoing > 0 ? 'info' : 'success'}>
        {outgoing > 0 ? t('import.sendBack', { n: outgoing }) : t('import.inSync')}
      </Notice>
    </>
  )
}
