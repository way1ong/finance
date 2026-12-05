import { useI18n } from '../app/i18n'
import { numberSeparators, type AmountKey } from '../lib/amountInput'

const DIGITS: AmountKey[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9']

interface KeypadProps {
  onKey: (key: AmountKey) => void
  /** Валюта без копійок: кома вимкнена. */
  allowSeparator: boolean
}

/** Екранна цифрова клавіатура для суми: не залежить від клавіатури телефона. */
export function Keypad({ onKey, allowSeparator }: KeypadProps) {
  const { t, locale } = useI18n()
  return (
    <div className="keypad">
      {DIGITS.map((d) => (
        <button key={d} type="button" onClick={() => onKey(d)}>
          {d}
        </button>
      ))}
      <button type="button" onClick={() => onKey('sep')} disabled={!allowSeparator} aria-label={t('form.keySeparator')}>
        {numberSeparators(locale).decimal}
      </button>
      <button type="button" onClick={() => onKey('0')}>
        0
      </button>
      <button type="button" onClick={() => onKey('back')} aria-label={t('form.keyBackspace')}>
        ⌫
      </button>
    </div>
  )
}
