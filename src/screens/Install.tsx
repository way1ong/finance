import { useI18n } from '../app/i18n'
import { promptInstall, useCanPromptInstall, type InstallInfo } from '../app/install'
import { useSettings } from '../app/settings'
import { LANGUAGES } from '../lib/language'
import type { MessageKey } from '../i18n/dictionaries'

const IOS_STEPS: MessageKey[] = ['install.iosStep1', 'install.iosStep2', 'install.iosStep3', 'install.iosStep4']
const ANDROID_STEPS: MessageKey[] = [
  'install.androidStep1',
  'install.androidStep2',
  'install.androidStep3',
  'install.androidStep4',
]

/** Телефон у вкладці браузера: лише інструкція встановлення, без введення даних. */
export function InstallScreen({ info }: { info: InstallInfo }) {
  const { t, lang } = useI18n()
  const { setLanguage } = useSettings()
  const canPrompt = useCanPromptInstall()
  const steps = info.platform === 'ios' ? IOS_STEPS : ANDROID_STEPS

  return (
    <main className="install">
      <div className="install-langs" role="radiogroup" aria-label={t('language.title')}>
        {LANGUAGES.map((l) => (
          <button
            key={l}
            type="button"
            role="radio"
            aria-checked={l === lang}
            className={l === lang ? 'active' : ''}
            onClick={() => void setLanguage(l)}
          >
            {t(`lang.${l}`)}
          </button>
        ))}
      </div>

      <img className="install-icon" src="/icons/icon-192.png" width={96} height={96} alt="" />
      <h1>{t('install.title')}</h1>
      <p className="install-lead">{t('install.lead')}</p>

      {info.platform === 'ios' && !info.iosSafari && <p className="notice">{t('install.iosNotSafari')}</p>}

      {info.platform === 'android' && canPrompt && (
        <button type="button" className="button button-large" onClick={() => void promptInstall()}>
          {t('install.androidButton')}
        </button>
      )}

      <ol className="card install-steps">
        {steps.map((key) => (
          <li key={key}>{t(key)}</li>
        ))}
      </ol>

      <p className="install-address">
        {t('install.address')}: <strong>{location.host}</strong>
      </p>
      <p className="install-warning">{t('install.warning')}</p>
    </main>
  )
}
