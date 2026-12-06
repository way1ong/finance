import { useState, type KeyboardEvent } from 'react'
import { useI18n } from '../app/i18n'

interface PasswordInputProps {
  value: string
  onChange: (value: string) => void
  /** Enter у полі: зберегти чи відкрити. */
  onEnter?: () => void
  autoFocus?: boolean
  disabled?: boolean
  /** Підпис для читача екрана, коли над полем немає власного. */
  label?: string
}

/**
 * Поле пароля з кнопкою «Показати»: пароль вводять один раз, без повторення, тож набране можна
 * перевірити очима. Клавіатура телефона таке поле не запам'ятовує й не виправляє.
 */
export function PasswordInput({ value, onChange, onEnter, autoFocus, disabled, label }: PasswordInputProps) {
  const { t } = useI18n()
  const [shown, setShown] = useState(false)
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && onEnter) {
      e.preventDefault()
      onEnter()
    }
  }
  return (
    <span className="input-row">
      <input
        className="input"
        type={shown ? 'text' : 'password'}
        value={value}
        aria-label={label}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="done"
        autoFocus={autoFocus}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <button type="button" className="button button-plain" aria-pressed={shown} disabled={disabled} onClick={() => setShown(!shown)}>
        {t(shown ? 'password.hide' : 'password.show')}
      </button>
    </span>
  )
}
