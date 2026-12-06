import { useEffect, useRef, type ReactNode } from 'react'
import { useI18n } from '../app/i18n'

interface ConfirmDialogProps {
  title: string
  children?: ReactNode
  confirmLabel: string
  danger?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** Підтвердження дії поверх екрана. Власне вікно замість `confirm()`, яке у встановленому застосунку працює не скрізь. */
export function ConfirmDialog({ title, children, confirmLabel, danger, onConfirm, onCancel }: ConfirmDialogProps) {
  const { t } = useI18n()
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    cancelRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return (
    <div className="dialog-backdrop" onClick={onCancel}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children && <div className="dialog-text">{children}</div>}
        <div className="dialog-actions">
          <button ref={cancelRef} type="button" className="button button-plain" onClick={onCancel}>
            {t('common.cancel')}
          </button>
          <button type="button" className={`button${danger ? ' button-danger' : ''}`} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
