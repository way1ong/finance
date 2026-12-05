import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { captureInstallPrompt, installInfo } from './app/install'
import { PwaProvider } from './app/pwa'
import { initRouter } from './app/router'
import { SettingsProvider } from './app/settings'
import { initDevice } from './services/startup'
import './styles/app.css'

captureInstallPrompt()
initRouter()
const install = installInfo()

// Встановлений застосунок або комп'ютер: готуємо сховище. Вкладка браузера на телефоні його не готує.
if (!install.gate) void initDevice()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PwaProvider>
      <SettingsProvider>
        <App install={install} />
      </SettingsProvider>
    </PwaProvider>
  </StrictMode>,
)
