import { useI18n } from '../app/i18n'
import { LIMITS } from '../lib/exchange'

interface EmojiPickerProps {
  value: string
  options: readonly string[]
  onChange: (emoji: string) => void
}

/** Вибір емодзі: готовий набір і поле для свого з клавіатури телефона. */
export function EmojiPicker({ value, options, onChange }: EmojiPickerProps) {
  const { t } = useI18n()
  return (
    <div className="emoji-picker">
      <div className="emoji-grid">
        {options.map((emoji) => (
          <button
            key={emoji}
            type="button"
            className={emoji === value ? 'selected' : ''}
            aria-pressed={emoji === value}
            onClick={() => onChange(emoji)}
          >
            {emoji}
          </button>
        ))}
      </div>
      <input
        className="input emoji-own"
        value={options.includes(value) ? '' : value}
        placeholder={t('members.emojiOwn')}
        aria-label={t('members.emojiOwn')}
        maxLength={LIMITS.emoji}
        onChange={(e) => onChange(e.target.value.trim())}
      />
    </div>
  )
}
