import type { ReactNode } from 'react'
import { useI18n } from '../app/i18n'
import { goUp } from '../app/router'
import { Icon } from './Icon'

interface PageProps {
  title: string
  /** Куди вести кнопку «Назад», якщо історії немає. Без неї кнопки немає. */
  back?: string
  children: ReactNode
}

export function Page({ title, back, children }: PageProps) {
  const { t } = useI18n()
  return (
    <div className="page">
      <header className="page-header">
        {back !== undefined && (
          <button type="button" className="icon-button" onClick={() => goUp(back)} aria-label={t('common.back')}>
            <Icon name="back" />
          </button>
        )}
        <h1>{title}</h1>
      </header>
      <div className="page-body">{children}</div>
    </div>
  )
}

export function Section({ title, children, hint }: { title?: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      {title && <h2 className="section-title">{title}</h2>}
      <div className="card">{children}</div>
      {hint && <p className="section-hint">{hint}</p>}
    </section>
  )
}
