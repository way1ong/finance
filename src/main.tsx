import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { Boot } from './app/boot'
import { captureInstallPrompt, installInfo } from './app/install'
import { PwaProvider } from './app/pwa'
import { initRouter } from './app/router'
import { SettingsProvider } from './app/settings'
import './styles/app.css'

captureInstallPrompt()
initRouter()
const install = installInfo()

// `Boot` пускає до бази лише після перевірки, чи не чекає на телефоні оновлення даних.
// Встановлений застосунок або комп'ютер готує сховище; вкладка браузера на телефоні — ні.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PwaProvider>
      <Boot prepareDevice={!install.gate}>
        <SettingsProvider>
          <App install={install} />
        </SettingsProvider>
      </Boot>
    </PwaProvider>
  </StrictMode>,
)
