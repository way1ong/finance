import { useI18n } from './app/i18n'
import type { InstallInfo } from './app/install'
import { useRoute } from './app/router'
import { TabBar } from './components/TabBar'
import { UpdateBanner } from './components/UpdateBanner'
import { WallpaperLayer } from './components/Wallpaper'
import { InstallScreen } from './screens/Install'
import { LanguageScreen } from './screens/Language'
import { More } from './screens/More'
import { Placeholder } from './screens/Placeholder'
import { WallpaperScreen } from './screens/Wallpaper'

export function App({ install }: { install: InstallInfo }) {
  const route = useRoute()
  const { t } = useI18n()

  if (install.gate) return <InstallScreen info={install} />

  let screen
  switch (route.tab) {
    case 'overview':
      screen = <Placeholder title="tab.overview" text="overview.soon" stage={1} />
      break
    case 'records':
      screen = <Placeholder title="tab.records" text="records.soon" stage={1} />
      break
    case 'plan':
      screen = <Placeholder title="tab.plan" text="plan.soon" stage={3} />
      break
    case 'analysis':
      screen = <Placeholder title="tab.analysis" text="analysis.soon" stage={4} />
      break
    case 'more':
      screen =
        route.rest[0] === 'language' ? (
          <LanguageScreen />
        ) : route.rest[0] === 'wallpaper' ? (
          <WallpaperScreen />
        ) : (
          <More />
        )
      break
  }

  return (
    <>
      <WallpaperLayer />
      <div className="app" aria-label={t('app.name')}>
        <UpdateBanner />
        <main className="screen" key={`${route.tab}/${route.rest.join('/')}`}>
          {screen}
        </main>
        <TabBar active={route.tab} />
      </div>
    </>
  )
}
