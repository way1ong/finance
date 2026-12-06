import type { ReactNode } from 'react'
import { DataGate } from './app/data'
import { useI18n } from './app/i18n'
import type { InstallInfo } from './app/install'
import { PlanProvider } from './app/plan'
import { useRoute, type Route } from './app/router'
import { ViewMonthProvider } from './app/viewMonth'
import { TabBar } from './components/TabBar'
import { UpdateBanner } from './components/UpdateBanner'
import { WallpaperLayer } from './components/Wallpaper'
import { analysisScreen } from './screens/Analysis'
import { BalanceCheckScreen } from './screens/BalanceCheck'
import { BiometricScreen } from './screens/Biometric'
import { CurrenciesScreen, CurrencyScreen } from './screens/Currencies'
import { ExchangeScreen } from './screens/Exchange'
import { ExportPasswordScreen } from './screens/ExportPassword'
import { HouseholdScreen } from './screens/Household'
import { ImportScreen } from './screens/Import'
import { InstallScreen } from './screens/Install'
import { LanguageScreen } from './screens/Language'
import { MemberFormScreen, MembersScreen } from './screens/Members'
import { More } from './screens/More'
import { Onboarding } from './screens/Onboarding'
import { Overview } from './screens/Overview'
import { PinScreen } from './screens/Pin'
import { planScreen } from './screens/Plan'
import { RecordForm } from './screens/RecordForm'
import { Records } from './screens/Records'
import { StatementScreen } from './screens/Statement'
import { StatementColumnsScreen } from './screens/StatementColumns'
import { StatementReviewScreen } from './screens/StatementReview'
import { TypeFormScreen, TypesScreen } from './screens/Types'
import { WallpaperScreen } from './screens/Wallpaper'

export function App({ install }: { install: InstallInfo }) {
  if (install.gate) return <InstallScreen info={install} />
  return (
    <DataGate setup={(state) => <Onboarding state={state} />}>
      <ViewMonthProvider>
        <PlanProvider>
          <Shell />
        </PlanProvider>
      </ViewMonthProvider>
    </DataGate>
  )
}

/** Екран розділу «Ще» за рештою шляху: `more/types/new`, `more/currencies/EUR`, `more/household/check/<id>`. */
function moreScreen({ rest, query }: Route): ReactNode {
  const [section, item, sub] = rest
  const id = item === 'new' ? undefined : item
  switch (section) {
    case 'language':
      return <LanguageScreen />
    case 'wallpaper':
      return <WallpaperScreen />
    case 'members':
      return item ? <MemberFormScreen id={id} query={query} /> : <MembersScreen />
    case 'types':
      return item ? <TypeFormScreen id={id} query={query} /> : <TypesScreen query={query} />
    case 'currencies':
      return item ? <CurrencyScreen code={item} /> : <CurrenciesScreen />
    case 'household':
      return item === 'check' ? <BalanceCheckScreen id={sub} /> : <HouseholdScreen />
    case 'exchange':
      return item === 'import' ? <ImportScreen /> : item === 'password' ? <ExportPasswordScreen /> : <ExchangeScreen />
    case 'statement':
      return item === 'review' ? <StatementReviewScreen /> : item === 'columns' ? <StatementColumnsScreen /> : <StatementScreen />
    case 'pin':
      return <PinScreen />
    case 'biometric':
      return <BiometricScreen />
    default:
      return <More />
  }
}

function Shell() {
  const route = useRoute()
  const { t } = useI18n()
  const [item] = route.rest

  let screen: ReactNode
  // Форма запису займає весь екран: нижні вкладки поступаються місцем клавіатурі суми.
  // Імпорт і перегляд виписки теж: унизу стоїть головна кнопка, а вкладки не відводять від незавершеного вибору.
  let fullScreen = false
  switch (route.tab) {
    case 'overview':
      screen = <Overview />
      break
    case 'records':
      if (item) {
        screen = <RecordForm id={item === 'new' ? undefined : item} query={route.query} />
        fullScreen = true
      } else {
        screen = <Records query={route.query} />
      }
      break
    case 'plan':
      screen = planScreen(route)
      break
    case 'analysis':
      screen = analysisScreen(route)
      break
    case 'more':
      screen = moreScreen(route)
      fullScreen =
        (item === 'exchange' && route.rest[1] === 'import') || (item === 'statement' && (route.rest[1] === 'review' || route.rest[1] === 'columns'))
      break
  }

  return (
    <>
      <WallpaperLayer />
      <div className={`app${fullScreen ? ' app-full' : ''}`} aria-label={t('app.name')}>
        <UpdateBanner />
        <main className="screen" key={`${route.tab}/${route.rest.join('/')}`}>
          {screen}
        </main>
        {!fullScreen && <TabBar active={route.tab} />}
      </div>
    </>
  )
}
