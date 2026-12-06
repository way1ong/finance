import { useAdviceText } from '../app/adviceText'
import { useI18n } from '../app/i18n'
import type { Advice } from '../lib/advice'
import { Icon } from './Icon'

interface AdviceCardProps {
  advice: Advice
  /** Коротка картка Огляду: уся вона — кнопка переходу. */
  compact?: boolean
  onHide?: () => void
  onShow?: () => void
}

/** Порада: рівень, заголовок, пояснення із сумою та відсотком і перехід на екран, де видно причину. */
export function AdviceCard({ advice, compact, onHide, onShow }: AdviceCardProps) {
  const { t } = useI18n()
  const describe = useAdviceText()
  const text = describe(advice)
  const icon = (
    <span className="callout-icon">
      <Icon name={advice.level === 'info' ? 'info' : 'warning'} />
    </span>
  )

  if (compact) {
    return (
      <button type="button" className={`card callout callout-button callout-long advice advice-${advice.level}`} onClick={text.open}>
        {icon}
        <span className="callout-main">
          <strong>{text.title}</strong>
          <span className="callout-text">{text.text}</span>
        </span>
        <span className="row-chevron">
          <Icon name="chevron" size={18} />
        </span>
      </button>
    )
  }

  return (
    <div className={`card callout callout-long advice advice-${advice.level}`}>
      {icon}
      <div className="callout-main">
        <span className="advice-level">{t(`advice.level.${advice.level}`)}</span>
        <strong>{text.title}</strong>
        <p>{text.text}</p>
        <div className="advice-actions">
          <button type="button" className="button button-small" onClick={text.open}>
            {text.action}
          </button>
          {onHide && (
            <button type="button" className="button button-small button-plain" onClick={onHide}>
              {t('advice.hide')}
            </button>
          )}
          {onShow && (
            <button type="button" className="button button-small button-plain" onClick={onShow}>
              {t('advice.show')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
