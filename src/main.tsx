import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { captureInstallPrompt, installInfo } from './app/install'
import { PwaProvider } from './app/pwa'
import { SettingsProvider } from './app/settings'
import { ViewMonthProvider } from './app/viewMonth'
import { initDevice } from './services/startup'
import './styles/app.css'

captureInstallPrompt()
const install = installInfo()

// Встановлений застосунок або комп'ютер: готуємо сховище. Вкладка браузера на телефоні його не готує.
if (!install.gate) void initDevice()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PwaProvider>
      <SettingsProvider>
        <ViewMonthProvider>
          <App install={install} />
        </ViewMonthProvider>
      </SettingsProvider>
    </PwaProvider>
  </StrictMode>,
)
