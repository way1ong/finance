import { useEffect, useState } from 'react'
import { useI18n } from '../app/i18n'
import type { PasswordTried } from '../services/exchange'
import { Field } from './Fields'
import { PasswordInput } from './PasswordInput'
import { SwitchRow } from './SwitchRow'

interface FilePasswordDialogProps {
  /** Що вже пробували: пароль цього телефона чи щойно введений. */
  tried: PasswordTried
  /** На телефоні вже є власний пароль файлу: тоді введений його замінює лише на прохання. */
  hasOwn: boolean
  busy: boolean
  /** `remember` — зробити введений пароль паролем цього телефона. */
  onSubmit: (password: string, remember: boolean) => void
  onCancel: () => void
}

/** Запит пароля до зашифрованого файлу з другого телефона чи до власної копії. */
export function FilePasswordDialog({ tried, hasOwn, busy, onSubmit, onCancel }: FilePasswordDialogProps) {
  const { t } = useI18n()
  const [password, setPassword] = useState('')
  // Без власного пароля телефон запам'ятовує введений, якщо не відмовитися.
  const [remember, setRemember] = useState(!hasOwn)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onCancel])

  const submit = () => {
    if (password !== '' && !busy) onSubmit(password, remember)
  }
  const title = t('password.askTitle')

  return (
    <div className="dialog-backdrop" onClick={busy ? undefined : onCancel}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        <div className="dialog-text">
          <p>{t('password.askText')}</p>
          {tried === 'saved' && <p>{t('password.askSavedFailed')}</p>}
        </div>

        <div className="form-fields dialog-fields">
          <Field label={t('password.field')} error={tried === 'typed' && !busy ? t('password.wrong') : undefined}>
            <PasswordInput value={password} onChange={setPassword} onEnter={submit} autoFocus disabled={busy} />
          </Field>
          <SwitchRow
            label={t(hasOwn ? 'password.replace' : 'password.remember')}
            hint={t('password.rememberHint')}
            checked={remember}
            onChange={setRemember}
            disabled={busy}
          />
        </div>

        <div className="dialog-actions">
          <button type="button" className="button button-plain" disabled={busy} onClick={onCancel}>
            {t('common.cancel')}
          </button>
          <button type="button" className="button" disabled={busy || password === ''} onClick={submit}>
            {t('password.open')}
          </button>
        </div>
      </div>
    </div>
  )
}
