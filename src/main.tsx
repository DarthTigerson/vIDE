import './lib/migrateStorageKeys'
import React from 'react'
import ReactDOM from 'react-dom/client'
import { flushSync } from 'react-dom'
import './index.css'
import { showBootSplash } from './components/BootSplash/BootSplash'
import { DEFAULT_SPLASH_PALETTE, loadSplashPalette } from './lib/splashPalette'
import { installCloseMenusOnRightClick } from './lib/closeMenusOnRightClick'

if (import.meta.env.VITE_MOBILE_CLIENT === 'true') {
  const { createMobileApi } = await import('./lib/mobileApiShim/createMobileApi')
  ;(window as unknown as { api: unknown }).api = createMobileApi(
    `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/relay`
  )
}

const root = ReactDOM.createRoot(document.getElementById('root')!)

// The splash is up on every launch, over the app, until there is something to
// uncover. With sync it starts in fixed default colours — no synced theme exists
// yet — and takes on the synced ones once the pull has landed. Without sync the
// saved theme is already on this machine.
const { isSyncOn, runPreMountSync, preMountSyncResult } = await import('./lib/preBootSync')
const syncOn = await isSyncOn()
const splash = showBootSplash({ sync: syncOn, palette: syncOn ? DEFAULT_SPLASH_PALETTE : loadSplashPalette() })

// Runs alongside the sync. Only worth a line on the splash: the notification
// in the app is where an update is acted on.
const { launchUpdateCheck } = await import('./lib/launchUpdateCheck')
const updateCheck = launchUpdateCheck()
void updateCheck.then((info) => { if (info) splash.updateFound(info.version) })

// Run sync BEFORE importing App. Zustand stores read localStorage at module-load
// time (module-level constants), so they must see the synced values on first import.
await runPreMountSync()

// After the pull, so a value synced in from another machine is carried too.
const { migrateGitRemoteSettings } = await import('./lib/gitpageMigration')
const { migrateUsageView } = await import('./lib/usageViewMigration')
try { migrateGitRemoteSettings(localStorage); migrateUsageView(localStorage) } catch { /* storage unavailable */ }

if (syncOn) splash.settingsLanded(loadSplashPalette(), preMountSyncResult.lastSyncAt !== null)

// A release marked critical blocks the app until it's installed
// (src/lib/updateSeverity.ts). Mobile has no install.
await updateCheck
const { requiredUpdateVersion } = await import('./lib/updateSeverity')
const requiredVersion =
  import.meta.env.VITE_MOBILE_CLIENT !== 'true' && typeof __APP_VERSION__ === 'string'
    ? requiredUpdateVersion(__APP_VERSION__)
    : null

// Committed before the splash opens, or it would uncover an empty window.
const mount = (view: React.ReactNode) => flushSync(() => root.render(<React.StrictMode>{view}</React.StrictMode>))

let unfold: ((from: DOMRect) => Promise<boolean>) | undefined
let uncoverNativeViews: (() => void) | undefined

try {
  if (requiredVersion) {
    const { SyncIncompatibleWall } = await import('./components/BootSplash/SyncIncompatibleWall')
    mount(<SyncIncompatibleWall reason="critical" requiredVersion={requiredVersion} />)
  } else if (preMountSyncResult.incompatible) {
    // Config came from a newer vIDE. Show only the update wall — App never mounts,
    // so every panel stays closed and there's nothing to dismiss (VIDE-162).
    const { SyncIncompatibleWall } = await import('./components/BootSplash/SyncIncompatibleWall')
    mount(<SyncIncompatibleWall />)
  } else {
    // Cache total RAM before App mounts so synchronous low-RAM checks (e.g. the
    // Chat spawn gate) don't race an async fetch on launch (VIDE-163).
    try {
      const { setCachedTotalBytes } = await import('./lib/lowRam')
      const mem = await window.api.getSystemMemoryUsage()
      setCachedTotalBytes(mem.totalBytes)
    } catch { /* fetch failed — treated as not low RAM */ }

    // Dynamic import — stores initialize NOW with the already-updated localStorage.
    const { default: App } = await import('./App')
    // A right-click anywhere closes open popup menus, like a left-click does.
    installCloseMenusOnRightClick()

    if (import.meta.env.VITE_MOBILE_CLIENT !== 'true') {
      unfold = (await import('./lib/projectOpenTransition')).unfoldFromSplash
      // A restored browser tab would be drawn over the splash and the opening.
      const { useNativeViewCoverStore } = await import('./lib/nativeViewCover')
      uncoverNativeViews = useNativeViewCoverStore.getState().cover()
    }

    mount(<App />)

    // Store apps: import each installed app's renderer half once App is mounted.
    if (import.meta.env.VITE_MOBILE_CLIENT !== 'true') {
      const { startAppRuntime } = await import('./apps/appRuntime')
      void startAppRuntime()
      // Ask now, so the dev-only palette commands are there on the first open.
      const { askDevMode } = await import('./components/Search/appCommands')
      askDevMode()
    }
  }
} finally {
  // Even if loading failed, so the splash never hides what went wrong.
  void splash.open(unfold).finally(() => uncoverNativeViews?.())
}
