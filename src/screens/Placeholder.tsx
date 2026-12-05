import { useI18n } from '../app/i18n'
import type { MessageKey } from '../i18n/dictionaries'
import { Page } from '../components/Page'

/** Порожня вкладка етапу 0: що тут з'явиться і на якому етапі. */
export function Placeholder({ title, text, stage }: { title: MessageKey; text: MessageKey; stage: number }) {
  const { t } = useI18n()
  return (
    <Page title={t(title)}>
      <div className="card empty">
        <span className="badge">{t('common.stage', { n: stage })}</span>
        <p>{t(text)}</p>
      </div>
    </Page>
  )
}
