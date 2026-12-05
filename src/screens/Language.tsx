import { useI18n } from '../app/i18n'
import { useSettings } from '../app/settings'
import { ListRow } from '../components/ListRow'
import { Page, Section } from '../components/Page'
import { LANGUAGES } from '../lib/language'

export function LanguageScreen() {
  const { t, lang } = useI18n()
  const { setLanguage } = useSettings()
  return (
    <Page title={t('language.title')} back="more">
      <Section hint={t('language.hint')}>
        {LANGUAGES.map((l) => (
          <ListRow key={l} label={t(`lang.${l}`)} selected={l === lang} onClick={() => void setLanguage(l)} />
        ))}
      </Section>
    </Page>
  )
}
