import { useState, type ReactNode } from 'react'
import { useEditorStore } from '@/stores/editorStore'
import {
  GENERAL_SETTINGS_TAB_PATH, DISPLAY_TAB_PATH, EDITOR_SETTINGS_TAB_PATH, GIT_SETTINGS_TAB_PATH, FILE_TREE_SETTINGS_TAB_PATH,
  BROWSER_SETTINGS_TAB_PATH, CLAUDE_SETTINGS_TAB_PATH, BRIDGE_SETTINGS_TAB_PATH, GRAPHIFY_SETTINGS_TAB_PATH,
  MOBILE_SETTINGS_TAB_PATH, NOTES_SETTINGS_TAB_PATH, SCRIPTS_SETTINGS_TAB_PATH,
  TODO_SETTINGS_TAB_PATH, LLAMA_SETTINGS_TAB_PATH, ABOUT_SETTINGS_TAB_PATH, STORE_SETTINGS_TAB_PATH, AGENT_TOOLING_SETTINGS_TAB_PATH, buildAppSettingsPath, buildStoreAppPath,
} from './paths'
import { useAppContribStore } from '@/apps/appContribStore'
import { StoreBagIcon } from '@/components/Store/storeUi'
import { UninstallAppConfirm } from '@/components/Store/UninstallAppConfirm'
import { AllAppsContextMenu } from '@/components/AllApps/AllAppsContextMenu'
import { useStoreStore, findStoreApp } from '@/stores/storeStore'
import { usePeekEventStore } from '@/stores/peekEventStore'
import { hasUpdate } from '@/lib/storeUpdates'
import {
  SettingsIcon, EditorIcon, DisplaySettingsIcon, FilesIcon, ClaudeIcon, BridgeIcon, GitIcon,
  BrowserIcon, GraphIcon, PhoneIcon, NotesIcon, ScriptsIcon, TodoIcon, LlamaIcon, McpIcon,
} from '@/components/ActivityBar/ActivityBar'

interface NavItem {
  path: string
  label: string
  icon: ReactNode
  // Store apps only: gives the row its ⋯ button and right-click menu.
  appId?: string
}

interface NavGroup {
  label: string
  items: NavItem[]
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'General',
    items: [
      { path: GENERAL_SETTINGS_TAB_PATH, label: 'General', icon: <SettingsIcon /> },
      { path: EDITOR_SETTINGS_TAB_PATH, label: 'Editor', icon: <EditorIcon /> },
      { path: DISPLAY_TAB_PATH, label: 'Display', icon: <DisplaySettingsIcon /> },
      { path: FILE_TREE_SETTINGS_TAB_PATH, label: 'Site Tree', icon: <FilesIcon /> },
      { path: ABOUT_SETTINGS_TAB_PATH, label: 'About', icon: <AboutIcon /> },
    ],
  },
  {
    label: 'Models',
    items: [
      { path: CLAUDE_SETTINGS_TAB_PATH, label: 'Claude', icon: <ClaudeIcon /> },
      { path: BRIDGE_SETTINGS_TAB_PATH, label: 'Bridge', icon: <BridgeIcon /> },
      { path: LLAMA_SETTINGS_TAB_PATH, label: 'Llama', icon: <LlamaIcon /> },
    ],
  },
  {
    label: 'Source Control',
    items: [
      { path: GIT_SETTINGS_TAB_PATH, label: 'Git', icon: <GitIcon /> },
    ],
  },
  {
    label: 'Integrations',
    items: [
      { path: AGENT_TOOLING_SETTINGS_TAB_PATH, label: 'Agent Tooling', icon: <McpIcon /> },
      { path: BROWSER_SETTINGS_TAB_PATH, label: 'Browser', icon: <BrowserIcon /> },
      { path: GRAPHIFY_SETTINGS_TAB_PATH, label: 'Graphify', icon: <GraphIcon /> },
      { path: MOBILE_SETTINGS_TAB_PATH, label: 'Mobile', icon: <PhoneIcon /> },
      { path: STORE_SETTINGS_TAB_PATH, label: 'Store', icon: <StoreBagIcon size={16} /> },
    ],
  },
  {
    label: 'Productivity',
    items: [
      { path: NOTES_SETTINGS_TAB_PATH, label: 'Notes', icon: <NotesIcon /> },
      { path: SCRIPTS_SETTINGS_TAB_PATH, label: 'Scripts', icon: <ScriptsIcon /> },
      { path: TODO_SETTINGS_TAB_PATH, label: 'To Do', icon: <TodoIcon /> },
    ],
  },
]

export function SettingsPanel() {
  const activeTabPath = useEditorStore((s) => s.activeTabPath)
  const appSettingsPages = useAppContribStore((s) => s.settingsPages)
  const appPanels = useAppContribStore((s) => s.panels)
  // One row per store app that registered a settings page, under the built-ins.
  const appItems = Object.values(appSettingsPages).map((page) => {
    const PanelIcon = appPanels[page.appId]?.icon
    return { appId: page.appId, path: buildAppSettingsPath(page.appId), label: page.title, icon: PanelIcon ? <PanelIcon /> : <StoreBagIcon size={16} /> }
  })
  const navGroups = appItems.length > 0 ? [...NAV_GROUPS, { label: 'Apps', items: appItems }] : NAV_GROUPS

  return (
    <div className="h-full flex flex-col bg-sidebar border-r border-border overflow-hidden">
      <div className="h-9 px-3 border-b border-border shrink-0 flex items-center">
        <span className="text-xs font-semibold text-fg-muted uppercase tracking-wider truncate">
          Settings
        </span>
      </div>
      <div className="flex-1 overflow-auto py-1">
        {navGroups.map((group, i) => (
          <div key={group.label} className={i === 0 ? '' : 'mt-2'}>
            <div className="px-3 pb-0.5">
              <span className="text-[0.6875rem] font-semibold text-fg-subtle uppercase tracking-wider">
                {group.label}
              </span>
            </div>
            {group.items.map((item) => {
              const isActive = activeTabPath === item.path
              return item.appId
                ? <AppNavRow key={item.path} item={item} appId={item.appId} isActive={isActive} />
                : <NavRow key={item.path} item={item} isActive={isActive} />
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

function NavRow({ item, isActive }: { item: NavItem; isActive: boolean }) {
  return (
    <button
      type="button"
      onClick={() => {
        useEditorStore.getState().openTab({ path: item.path, content: '', dirty: false })
      }}
      className={[
        'w-full flex items-center gap-2 text-left pl-7 py-1 text-sm transition-colors',
        // Room for the ⋯ button, so a long app name never runs under it.
        item.appId ? 'pr-9' : 'pr-3',
        isActive ? 'bg-accent/10 text-fg' : 'text-fg hover:bg-white/5',
      ].join(' ')}
    >
      <span
        className={[
          'shrink-0 [&>svg]:w-4 [&>svg]:h-4',
          isActive ? 'opacity-100' : 'opacity-60',
        ].join(' ')}
      >
        {item.icon}
      </span>
      <span className="truncate">{item.label}</span>
    </button>
  )
}

function peekError(error: string) {
  usePeekEventStore.getState().show(error, 'info')
}

// A store app's row: the same nav button plus a menu (⋯ or right-click) to open
// its Store page, update it and uninstall it. Each item is left out when it
// can't apply: not in the catalog, no update, a dev app, or a request running.
function AppNavRow({ item, appId, isActive }: { item: NavItem; appId: string; isActive: boolean }) {
  const installed = useAppContribStore((s) => s.apps.find((a) => a.id === appId))
  const listing = useStoreStore((s) => findStoreApp(s.registry, appId))
  const busy = useStoreStore((s) => !!s.busy[appId])
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [confirming, setConfirming] = useState(false)

  const canUpdate = !busy && hasUpdate(listing ?? undefined, installed)
  const canUninstall = !busy && !!installed && installed.source !== 'dev'
  const hasMenu = !!listing || canUpdate || canUninstall

  const update = async () => {
    await useStoreStore.getState().install(appId)
    const error = useStoreStore.getState().errors[appId]
    if (error) peekError(error)
  }

  return (
    <div
      className="relative"
      onContextMenu={hasMenu ? (e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }) } : undefined}
    >
      <NavRow item={item} isActive={isActive} />
      {hasMenu && (
        <button
          type="button"
          aria-label={`${item.label} options`}
          aria-haspopup="menu"
          aria-expanded={!!menu}
          onClick={(e) => {
            // The menu closes on any window click, including this one.
            e.stopPropagation()
            const rect = e.currentTarget.getBoundingClientRect()
            setMenu(menu ? null : { x: rect.left, y: rect.bottom + 2 })
          }}
          className="absolute right-2 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-sm text-fg-muted transition-colors hover:bg-white/10 hover:text-fg"
        >
          <MoreIcon />
        </button>
      )}
      {menu && hasMenu && (
        <AllAppsContextMenu
          x={menu.x}
          y={menu.y}
          onOpenInStore={listing ? () => useEditorStore.getState().openTab({ path: buildStoreAppPath(appId), content: '', dirty: false }) : undefined}
          onUpdate={canUpdate ? () => void update() : undefined}
          onUninstall={canUninstall ? () => setConfirming(true) : undefined}
          onClose={() => setMenu(null)}
        />
      )}
      {confirming && (
        <UninstallAppConfirm appId={appId} name={installed?.name ?? item.label} onError={peekError} onClose={() => setConfirming(false)} />
      )}
    </div>
  )
}

function MoreIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="19" cy="12" r="1.75" />
    </svg>
  )
}

// "i" in a circle, for Settings > About (VIDE-143). Same size/stroke as
// SettingsIcon.
function AboutIcon() {
  return (
    <svg width="1.25rem" height="1.25rem" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.5" />
      <path d="M12 11v5.5M12 7.75v.01" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}
