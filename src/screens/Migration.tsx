import { useState } from 'react'
import { useI18n } from '../app/i18n'
import { Notice } from '../components/Fields'
import { deliverFile } from '../services/exchange'
import type { PendingMigration } from '../services/migration'

interface MigrationScreenProps {
  pending: PendingMigration
  /** Користувач готовий оновити базу. `copySaved` — чи збережено перед цим копію. */
  onContinue: (copySaved: boolean) => void
}

/**
 * «Оновлення даних»: нова версія змінює наявні записи в базі, тому спершу пропонує зберегти копію.
 * База на цей час ще не відкрита й не змінена; якщо закрити застосунок, екран з'явиться знову.
 */
export function MigrationScreen({ pending, onContinue }: MigrationScreenProps) {
  const { t } = useI18n()
  const [saved, setSaved] = useState<'shared' | 'downloaded' | null>(null)
  const [busy, setBusy] = useState(false)

  const save = async () => {
    setBusy(true)
    try {
      const outcome = await deliverFile(pending.copy)
      if (outcome !== 'cancelled') setSaved(outcome)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="install migration">
      <img className="install-icon" src="/icons/icon-192.png" width={96} height={96} alt="" />
      <h1>{t('migration.title')}</h1>
      <p className="install-lead">{t('migration.lead')}</p>

      {saved && (
        <Notice kind="success">
          {saved === 'shared' ? t('migration.shared') : t('migration.saved', { name: pending.copy.name })}
        </Notice>
      )}

      <div className="form-actions">
        <button
          type="button"
          className={`button button-large${saved ? ' button-plain' : ''}`}
          disabled={busy}
          onClick={() => void save()}
        >
          {t('migration.save')}
        </button>
        <button
          type="button"
          className={`button button-large${saved ? '' : ' button-plain'}`}
          disabled={busy}
          onClick={() => onContinue(saved !== null)}
        >
          {saved ? t('migration.continue') : t('migration.skip')}
        </button>
      </div>
      <p className="install-warning">
        {t('migration.note')}
        {pending.copy.encrypted ? ` ${t('migration.encrypted')}` : ''}
      </p>
    </main>
  )
}
