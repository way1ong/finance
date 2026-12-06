import { useI18n } from '../app/i18n'
import { LIMITS } from '../lib/exchange'
import { MEMBER_COLORS, MEMBER_EMOJI, defaultEmoji } from '../lib/members'
import { MEMBER_KINDS, type MemberKind } from '../lib/model'
import type { MemberInput } from '../services/store'
import { EmojiPicker } from './EmojiPicker'
import { Field, FieldGroup, TextInput } from './Fields'
import { Segmented } from './Segmented'

interface MemberFieldsProps {
  value: MemberInput
  onChange: (value: MemberInput) => void
  /** Дозволені види: «я» на телефоні не може бути твариною. */
  kinds?: readonly MemberKind[]
  autoFocus?: boolean
  /** Показати помилку порожнього імені. */
  nameMissing?: boolean
}

/** Поля персонажа: ім'я, хто це, емодзі й колір. Спільні для «Ще → Персонажі» й першого запуску. */
export function MemberFields({ value, onChange, kinds = MEMBER_KINDS, autoFocus, nameMissing }: MemberFieldsProps) {
  const { t } = useI18n()

  const setKind = (kind: MemberKind) => {
    // Емодзі з готового набору йде слідом за видом; власне лишається.
    const fromSet = MEMBER_EMOJI[value.kind].includes(value.emoji)
    onChange({ ...value, kind, emoji: fromSet ? defaultEmoji(kind) : value.emoji })
  }

  return (
    <>
      <Field label={t('members.name')} error={nameMissing && !value.name.trim() ? t('members.nameRequired') : undefined}>
        <TextInput
          value={value.name}
          maxLength={LIMITS.name}
          autoFocus={autoFocus}
          autoCapitalize="words"
          enterKeyHint="done"
          onChange={(e) => onChange({ ...value, name: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
      </Field>

      {kinds.length > 1 && (
        <FieldGroup label={t('members.kind')}>
          <Segmented<MemberKind>
            label={t('members.kind')}
            value={value.kind}
            onChange={setKind}
            options={kinds.map((k) => ({ value: k, label: t(`memberKind.${k}`) }))}
          />
        </FieldGroup>
      )}

      <FieldGroup label={t('members.emoji')}>
        <EmojiPicker value={value.emoji} options={MEMBER_EMOJI[value.kind]} onChange={(emoji) => onChange({ ...value, emoji })} />
      </FieldGroup>

      <FieldGroup label={t('members.color')}>
        <div className="swatches" role="radiogroup" aria-label={t('members.color')}>
          {MEMBER_COLORS.map((color, i) => (
            <button
              key={color}
              type="button"
              role="radio"
              aria-checked={color === value.color}
              aria-label={t('members.colorN', { n: i + 1 })}
              className={color === value.color ? 'selected' : ''}
              style={{ background: color }}
              onClick={() => onChange({ ...value, color })}
            />
          ))}
        </div>
      </FieldGroup>
    </>
  )
}
