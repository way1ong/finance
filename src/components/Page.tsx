import type { ReactNode } from 'react'
import { useI18n } from '../app/i18n'
import { goUp } from '../app/router'
import { Icon } from './Icon'

interface PageProps {
  title?: string
  /** Власний вміст заголовка замість назви (наприклад, перемикач місяця). */
  header?: ReactNode
  /** Куди вести кнопку «Назад», якщо історії немає. Без неї кнопки немає. */
  back?: string
  /** Кнопки праворуч у заголовку. */
  actions?: ReactNode
  children: ReactNode
}

export function Page({ title, header, back, actions, children }: PageProps) {
  const { t } = useI18n()
  return (
    <div className="page">
      <header className="page-header">
        {back !== undefined && (
          <button type="button" className="icon-button" onClick={() => goUp(back)} aria-label={t('common.back')}>
            <Icon name="back" />
          </button>
        )}
        {header ?? <h1>{title}</h1>}
        {actions && <div className="page-actions">{actions}</div>}
      </header>
      <div className="page-body">{children}</div>
    </div>
  )
}

interface SectionProps {
  title?: string
  hint?: ReactNode
  /** Кнопка праворуч від назви розділу. */
  action?: ReactNode
  children: ReactNode
}

export function Section({ title, children, hint, action }: SectionProps) {
  return (
    <section className="section">
      {(title || action) && (
        <div className="section-title-row">
          {title ? <h2 className="section-title">{title}</h2> : <span />}
          {action}
        </div>
      )}
      <div className="card">{children}</div>
      {hint && <p className="section-hint">{hint}</p>}
    </section>
  )
}
