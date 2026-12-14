import { useEffect, useState } from 'react'
import type { AppInfo } from '@/types/api'
import { accentSolidColor } from '@/components/ui/pillButton'
import { MoreButton, useRowMenu } from '@/components/ui/RowMenu'
import { useMcpCatalogStore } from '@/stores/mcpCatalogStore'
import { findStoreApp, useStoreStore } from '@/stores/storeStore'
import { useAppContribStore } from '@/apps/appContribStore'
import { MCP_SERVERS, useMcpServerStates, type McpServerId, type McpServerMeta, type McpServerState } from '@/lib/mcpServers'
import { AppMonogram, DisabledBadge } from '@/components/Store/storeUi'
import { AgentToolList } from '@/components/Store/AgentToolList'
import { peekStoreError, useStoreAppMenu } from '@/components/Store/useStoreAppMenu'
import { AllAppsContextMenu } from '@/components/AllApps/AllAppsContextMenu'
import { BrowserIcon, NotesIcon, ScriptsIcon, TodoIcon } from '@/components/ActivityBar/ActivityBar'

interface AgentTool { name: string; description: string }

const SERVER_ICONS: Record<McpServerId, React.ReactNode> = {
  todos: <TodoIcon />,
  browser: <BrowserIcon />,
  notes: <NotesIcon />,
  scripts: <ScriptsIcon />,
  docs: <DocsIcon />,
}

const countLabel = (n: number) => `${n} ${n === 1 ? 'tool' : 'tools'}`
const isAppOn = (app: AppInfo) => app.status === 'loaded' || app.status === 'restart-required'

// The tools a card shows for a search: all of them when the card itself matches
// (or nothing was typed), else the matching ones. Null hides the card.
function searchTools(query: string, name: string, description: string, tools: AgentTool[]): AgentTool[] | null {
  const q = query.trim().toLowerCase()
  const has = (...text: string[]) => text.some((t) => t.toLowerCase().includes(q))
  if (!q || has(name, description)) return tools
  const hits = tools.filter((t) => has(t.name, t.description))
  return hits.length > 0 ? hits : null
}

// Settings > Integrations > Agent Tooling: every tool an agent can call,
// vIDE's own and the ones Store apps add. A card's icon is in the accent colour
// while it is on; right-click or ⋯ turns it on or off. Built-in switches are
// the ones on the Notes, Scripts, To Do and Browser pages; an app's is the
// app's own enable/disable.
export function AgentToolingSettingsPage() {
  const states = useMcpServerStates()
  const catalog = useMcpCatalogStore((s) => s.tools)
  const loadCatalog = useMcpCatalogStore((s) => s.load)
  const apps = useAppContribStore((s) => s.apps)
  const registry = useStoreStore((s) => s.registry)
  const openWithCategory = useStoreStore((s) => s.openWithCategory)
  const [query, setQuery] = useState('')

  useEffect(() => { loadCatalog().catch(() => {}) }, [loadCatalog])

  const toolApps = apps.filter((a) => (a.agentTools?.length ?? 0) > 0)
  const all = [
    ...MCP_SERVERS.map((s) => ({ on: states[s.id].enabled, count: catalog?.[s.id]?.length ?? 0 })),
    ...toolApps.map((a) => ({ on: isAppOn(a), count: a.agentTools!.length })),
  ]
  const sum = (list: typeof all) => list.reduce((n, s) => n + s.count, 0)

  const servers = MCP_SERVERS.flatMap((server) => {
    const tools = searchTools(query, server.name, server.description, catalog?.[server.id] ?? [])
    return tools ? [{ server, tools }] : []
  })
  const appCards = toolApps.flatMap((app) => {
    // Installed apps carry no description of their own; the catalog's, else the tool names.
    const description = findStoreApp(registry, app.id)?.description ?? app.agentTools!.map((t) => t.name).join(', ')
    const tools = searchTools(query, app.name, description, app.agentTools!)
    return tools ? [{ app, description, tools }] : []
  })

  return (
    <div className="h-full overflow-auto bg-panel p-6">
      <div className="max-w-[1000px]">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <div className="min-w-0 flex-[1_1_300px]">
            <h1 className="mb-1 text-base font-semibold text-fg">Agent Tooling</h1>
            <p className="text-sm text-fg-muted">
              Tools Claude Code, Bridge and Llama can call. Changes apply to new sessions.
            </p>
          </div>
          {catalog && <span className="whitespace-nowrap text-xs text-fg">{sum(all.filter((s) => s.on))} of {sum(all)} tools on</span>}
        </div>

        <input
          type="search"
          aria-label="Search tools"
          placeholder="Search tools"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="mb-4 h-8 w-full rounded-md border border-border bg-bg px-2.5 text-sm text-fg placeholder:text-fg-subtle focus:border-accent focus:outline-none"
        />

        {servers.length === 0 && appCards.length === 0 && (
          <p className="mb-4 text-xs text-fg-subtle">No tool matches that search.</p>
        )}

        {servers.length > 0 && (
          <Group title="Built in">
            {servers.map(({ server, tools }) => (
              <BuiltInCard
                key={server.id}
                server={server}
                state={states[server.id]}
                count={catalog ? catalog[server.id]?.length ?? 0 : null}
                tools={tools}
                searching={query.trim() !== ''}
              />
            ))}
          </Group>
        )}

        {appCards.length > 0 && (
          <Group title="From the Store">
            {appCards.map((card) => <AppCard key={card.app.id} {...card} searching={query.trim() !== ''} />)}
          </Group>
        )}
        {toolApps.length === 0 && !query.trim() && (
          <p className="mb-4 rounded-lg border border-border px-3.5 py-3.5 text-xs text-fg-subtle">
            No installed Store app adds agent tools yet.
          </p>
        )}

        <button
          type="button"
          className={`h-8 rounded-full px-4 text-xs font-bold transition-colors ${accentSolidColor}`}
          onClick={() => openWithCategory('agent-tools')}
        >
          Get more tools in the Store
        </button>
      </div>
    </div>
  )
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-5">
      <h2 className="mb-2 text-xs font-semibold text-fg-muted">{title}</h2>
      <ul aria-label={title} className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,250px),1fr))] gap-2.5">
        {children}
      </ul>
    </section>
  )
}

function BuiltInCard({ server, state, count, tools, searching }: {
  server: McpServerMeta
  state: McpServerState
  count: number | null
  tools: AgentTool[]
  searching: boolean
}) {
  const { enabled, pending, error, setEnabled } = state
  const canSwitch = !!setEnabled && !pending
  return (
    <ToolCard
      name={server.name}
      description={server.description}
      icon={
        <span
          aria-hidden="true"
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[9px] transition-colors ${enabled ? 'bg-accent/15 text-accent' : 'bg-white/5 text-fg-subtle'}`}
        >
          {SERVER_ICONS[server.id]}
        </span>
      }
      on={enabled}
      note={setEnabled ? undefined : 'Always on'}
      error={error}
      count={count}
      tools={tools}
      searching={searching}
      menu={{
        onEnable: canSwitch && !enabled ? () => void setEnabled(true) : undefined,
        onDisable: canSwitch && enabled ? () => void setEnabled(false) : undefined,
      }}
    />
  )
}

function AppCard({ app, description, tools, searching }: {
  app: AppInfo
  description: string
  tools: AgentTool[]
  searching: boolean
}) {
  const busy = useStoreStore((s) => s.busy[app.id])
  const { listing, actions, confirm } = useStoreAppMenu(app.id, app.name)
  const on = isAppOn(app)
  const setEnabled = (value: boolean) =>
    void useStoreStore.getState().setEnabled(app.id, value).then(() => peekStoreError(app.id))
  const canSwitch = !busy && app.source !== 'dev'
  const source = app.source === 'dev' ? ' · Dev app' : app.source === 'file' ? ' · From file' : ''
  return (
    <>
      <ToolCard
        name={app.name}
        meta={`v${app.version}${source}`}
        description={description}
        // An app's own picture keeps its colours; switched off, it goes grey.
        icon={<span className={`shrink-0 transition ${on ? '' : 'opacity-60 grayscale'}`}><AppMonogram name={app.name} icon={app.icon} /></span>}
        on={on}
        disabled={app.status === 'disabled'}
        note={busy === 'installing' ? 'Updating…' : busy === 'uninstalling' ? 'Uninstalling…' : app.status === 'restart-required' ? 'Restart to finish' : undefined}
        error={app.status === 'failed' ? app.error ?? 'Failed to load' : null}
        count={app.agentTools?.length ?? 0}
        tools={tools}
        searching={searching}
        update={actions.onUpdate && listing ? { version: listing.latest.version, run: actions.onUpdate } : undefined}
        menu={{
          ...actions,
          onEnable: canSwitch && app.status === 'disabled' ? () => setEnabled(true) : undefined,
          onDisable: canSwitch && app.status === 'loaded' ? () => setEnabled(false) : undefined,
        }}
      />
      {confirm}
    </>
  )
}

type CardMenu = Pick<React.ComponentProps<typeof AllAppsContextMenu>, 'onEnable' | 'onDisable' | 'onOpenInStore' | 'onUpdate' | 'onUninstall'>

// One source of tools. Opening its tool list makes the card span the full row.
function ToolCard({ name, meta, description, icon, on, disabled = !on, note, error, count, tools, searching, update, menu: items }: {
  name: string
  meta?: string
  description: string
  icon: React.ReactNode
  on: boolean
  // Shows the Disabled badge; differs from !on for an app that failed to load.
  disabled?: boolean
  note?: string
  error: string | null
  // Null while the catalog loads.
  count: number | null
  tools: AgentTool[]
  searching: boolean
  update?: { version: string; run: () => void }
  menu: CardMenu
}) {
  const [open, setOpen] = useState(false)
  const menu = useRowMenu(Object.values(items).some(Boolean))
  // A search that hit only some of the card's tools shows those right away.
  const expanded = open || (searching && tools.length < (count ?? 0))
  return (
    <li
      aria-label={name}
      onContextMenu={menu.onContextMenu}
      className={`flex min-w-0 flex-col gap-2 rounded-[10px] border border-border bg-bg/40 p-3 ${expanded ? 'col-span-full' : ''}`}
    >
      <div className="flex items-center gap-2.5">
        {icon}
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
          <span className={`min-w-0 break-words text-sm font-medium ${on ? 'text-fg' : 'text-fg-muted'}`}>{name}</span>
          {meta && <span className="text-[0.6875rem] text-fg-subtle">{meta}</span>}
          {disabled && <DisabledBadge />}
        </div>
        {menu.available && (
          <MoreButton label={`${name} options`} expanded={!!menu.position} onClick={menu.onButtonClick} className="self-start" />
        )}
      </div>
      <p className="flex-1 text-xs leading-relaxed text-fg-muted">{description}</p>
      {error && <p className="text-xs text-red-500">{error}</p>}
      <div className="flex min-h-6 items-center gap-2.5">
        {count !== null && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setOpen(!open)}
            className="flex items-center gap-1.5 text-xs text-fg-muted transition-colors hover:text-fg"
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`transition-transform ${expanded ? 'rotate-90' : ''}`}>
              <path d="M9 5l7 7-7 7" />
            </svg>
            {countLabel(count)}
          </button>
        )}
        {note && <span className="ml-auto text-[0.6875rem] text-fg-subtle">{note}</span>}
        {update && (
          <button
            type="button"
            onClick={update.run}
            className="ml-auto h-6 whitespace-nowrap rounded-full border border-accent px-2.5 text-[0.6875rem] font-bold text-accent transition-colors hover:bg-accent/10"
          >
            Update to v{update.version}
          </button>
        )}
      </div>
      {expanded && (
        <div className="border-t border-border pt-2.5">
          <AgentToolList tools={tools} label={`${name} tools`} />
        </div>
      )}
      {menu.position && <AllAppsContextMenu {...menu.position} {...items} onClose={menu.close} />}
    </li>
  )
}

// An open book, same size and stroke as the activity-bar icons.
function DocsIcon() {
  return (
    <svg width="1.25rem" height="1.25rem" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5zm0 0v13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
