import { useState } from 'react'
import { useI18n } from '../app/i18n'
import { useLocal } from '../app/queries'
import { ConfirmDialog } from '../components/Dialog'
import { Field, Notice } from '../components/Fields'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { PasswordInput } from '../components/PasswordInput'
import { PASSWORD_MAX, PASSWORD_MIN, isValidPassword } from '../lib/secretBox'
import { removeExportPassword, setExportPassword } from '../services/exchange'

type Done = 'set' | 'changed' | 'removed'

/** Скільки знаків у паролі так, як їх бачить людина: емодзі чи літера зі значком — один знак. */
const lengthOf = (password: string) => [...password.normalize('NFC')].length

/** «Ще → Обмін файлом → Пароль файлу»: встановити, показати, змінити чи прибрати пароль. */
export function ExportPasswordScreen() {
  const { t } = useI18n()
  const stored = useLocal<unknown>('exportPassword')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [done, setDone] = useState<Done | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const back = 'more/exchange'
  if (stored === undefined) {
    return (
      <Page title={t('exchange.password')} back={back}>
        {null}
      </Page>
    )
  }
  const current = typeof stored === 'string' && isValidPassword(stored) ? stored : null

  const run = async (action: () => Promise<void>, result: Done) => {
    setBusy(true)
    setFailed(false)
    try {
      await action()
      setDone(result)
      setEditing(false)
      setRevealed(false)
      setDraft('')
      setSubmitted(false)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const open = () => {
    setDone(null)
    setFailed(false)
    setDraft('')
    setSubmitted(false)
    setEditing(true)
  }

  if (editing) {
    const length = lengthOf(draft)
    const error = !submitted || isValidPassword(draft) ? undefined : length > PASSWORD_MAX ? t('password.tooLong', { max: PASSWORD_MAX }) : t('password.tooShort', { min: PASSWORD_MIN })
    const save = () => {
      setSubmitted(true)
      if (!isValidPassword(draft)) return
      void run(() => setExportPassword(draft), current ? 'changed' : 'set')
    }
    return (
      <Page title={t(current ? 'password.change' : 'password.set')} back={back}>
        <div className="form-fields">
          <Field label={t(current ? 'password.fieldNew' : 'password.field')} hint={t('password.hint', { min: PASSWORD_MIN })} error={error}>
            <PasswordInput value={draft} onChange={setDraft} onEnter={save} autoFocus disabled={busy} />
          </Field>
          <Notice>{t('password.aboutStored')}</Notice>
        </div>

        {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}

        <div className="form-actions">
          <button type="button" className="button button-large" disabled={busy} onClick={save}>
            {t('common.save')}
          </button>
          <button type="button" className="button button-plain button-large" disabled={busy} onClick={() => setEditing(false)}>
            {t('common.cancel')}
          </button>
        </div>
      </Page>
    )
  }

  return (
    <Page title={t('exchange.password')} back={back}>
      {done && <Notice kind="success">{t(`password.done.${done}`)}</Notice>}
      {failed && <Notice kind="error">{t('common.saveFailed')}</Notice>}

      <Section hint={t('password.about')}>
        {current ? (
          <>
            <ListRow icon="lock" label={t('password.on')} detail={revealed ? current : t('password.onDetail')} />
            <ListRow icon="search" label={t(revealed ? 'password.conceal' : 'password.reveal')} onClick={() => setRevealed(!revealed)} />
            <ListRow icon="edit" label={t('password.change')} chevron onClick={open} />
            <ListRow icon="trash" label={t('password.remove')} disabled={busy} onClick={() => setConfirmRemove(true)} />
          </>
        ) : (
          <ListRow icon="lock" label={t('password.set')} chevron onClick={open} />
        )}
      </Section>

      <Notice>{t('password.aboutBoth')}</Notice>
      <p className="section-hint">{t('password.aboutStored')}</p>
      <p className="section-hint">{t('password.aboutForgot')}</p>

      {confirmRemove && (
        <ConfirmDialog
          title={t('password.removeTitle')}
          confirmLabel={t('password.remove')}
          danger
          onCancel={() => setConfirmRemove(false)}
          onConfirm={() => {
            setConfirmRemove(false)
            setDone(null)
            void run(removeExportPassword, 'removed')
          }}
        >
          {t('password.removeText')}
        </ConfirmDialog>
      )}
    </Page>
  )
}
