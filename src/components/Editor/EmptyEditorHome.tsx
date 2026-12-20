import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useFileStore } from '@/stores/fileStore'
import { useEditorStore } from '@/stores/editorStore'
import { useDisplayStore } from '@/stores/displayStore'
import { useEditorSettingsStore } from '@/stores/editorSettingsStore'
import { useClosedHistoryStore, type ClosedItem } from '@/stores/closedHistoryStore'
import { useEditorSessionStore } from '@/lib/editorSession'
import { openFile } from '@/lib/openFile'
import { isMac } from '@/lib/platform'
import { openUrlInBrowserTab } from '@/components/Chat/terminalLinks'
import { useTypeToSearch } from '@/hooks/useTypeToSearch'
import { BrowserIcon } from '@/components/ActivityBar/ActivityBar'
import { BrowserTabIcon, FileIcon, FolderIcon } from '@/components/Sidebar/FileIcon'
import { formatRelativeTime } from '@/components/Browser/formatRelativeTime'

interface Row {
  id: string
  site?: boolean
  icon: ReactNode
  name: string
  detail: string
  at: number
  // A project can take a moment: its row shows that until the promise settles.
  open: () => void | Promise<void>
}

const basename = (path: string) => path.split('/').pop() || path
const dirname = (path: string) => path.slice(0, path.lastIndexOf('/'))
const tildify = (path: string) => path.replace(/^\/(?:Users|home)\/[^/]+/, '~')

function shortAge(at: number): string {
  const age = formatRelativeTime(at)
  return age === 'Yesterday' ? '1d' : age
}

// The time of day, or the date once it's from another day.
function exactTime(at: number): string {
  const date = new Date(at)
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

function hostOf(url: string): string {
  try { return new URL(url).host || url } catch { return url }
}

function closedRow(item: ClosedItem, root: string): Row {
  if (item.kind === 'page') {
    const host = hostOf(item.url)
    const name = item.title || host
    return { id: item.url, site: true, icon: <BrowserTabIcon />, name, detail: name === host ? '' : host, at: item.closedAt, open: () => openUrlInBrowserTab(item.url) }
  }
  const name = basename(item.path)
  const dir = dirname(item.path)
  return {
    id: item.path,
    icon: <FileIcon name={name} />,
    name,
    detail: dir === root ? '' : dir.startsWith(`${root}/`) ? dir.slice(root.length + 1) : tildify(dir),
    at: item.closedAt,
    open: () => {
      const { markdownOpenMode, svgOpenMode } = useEditorSettingsStore.getState()
      openFile(item.path, { markdownMode: markdownOpenMode, svgMode: svgOpenMode })
        .catch((error) => console.error('Open file failed', error))
    },
  }
}

async function openProject(path: string): Promise<void> {
  if (await window.api.focusProjectIfOpen(path)) return
  await useFileStore.getState().openRecentProject(path)
}

// The rows, newest first, whose file or folder still exists. Null until that's known,
// so the list never appears first and then loses rows.
async function loadRows(root: string | null, closed: ClosedItem[]): Promise<Row[]> {
  const exists = (path: string) => window.api.pathExists(path).catch(() => false)
  if (root) {
    const kept = await Promise.all(closed.map((item) => item.kind === 'page' || exists(item.path)))
    return closed.filter((_, i) => kept[i]).map((item) => closedRow(item, root))
  }
  const recents = await window.api.recentProjectsList()
  const kept = await Promise.all(recents.map((recent) => exists(recent.path)))
  return recents.filter((_, i) => kept[i]).map(({ path, lastOpened }) => ({
    id: path, icon: <FolderIcon open={false} />, name: basename(path), detail: tildify(dirname(path)), at: lastOpened,
    open: () => openProject(path).catch((error) => console.error('Open project failed', error)),
  }))
}

const NONE: ClosedItem[] = []

type Filter = 'all' | 'files' | 'sites'
const FILTERS: { id: Filter; label: string; icon: ReactNode }[] = [
  { id: 'all', label: 'All', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16" /></svg> },
  { id: 'files', label: 'Files', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"><path d="M6 3h8l5 5v13H6V3Z" /><path d="M14 3v5h5" /></svg> },
  { id: 'sites', label: 'Sites', icon: <BrowserIcon /> },
]

// Fills the editor area while no tab is open, growing with it (cqw/cqh, @5xl): start something, or pick up what
// was closed last. With no project open it lists recent projects instead.
export function EmptyEditorHome({ onNewBrowser }: { onNewBrowser: () => void }) {
  const projectRoot = useFileStore((s) => s.projectRoot)
  const rootResolved = useFileStore((s) => s.rootResolved)
  const restoredRoot = useEditorSessionStore((s) => s.restoredRoot)
  const closed = useClosedHistoryStore((s) => (projectRoot ? s.byProject[projectRoot] : undefined)) ?? NONE
  const overPicture = useDisplayStore((s) => s.backgroundImage !== 'none')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [opening, setOpening] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const listRef = useRef<HTMLDivElement>(null)
  const homeRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  useTypeToSearch(homeRef, searchRef)

  useEffect(() => {
    let current = true
    setRows(null)
    loadRows(projectRoot, closed).catch(() => []).then((next) => { if (current) setRows(next) })
    return () => { current = false }
  }, [projectRoot, closed])

  useEffect(() => { setQuery(''); setFilter('all') }, [projectRoot])
  useEffect(() => { if (listRef.current) listRef.current.scrollTop = 0 }, [query, filter])

  // Keeps the ages right while the page just sits there.
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(timer)
  }, [])

  // A project about to open, or its tabs about to come back, would only flash this.
  const settled = projectRoot ? restoredRoot === projectRoot : rootResolved
  if (!settled || !rows) return null

  const openRow = async (row: Row) => {
    const opened = row.open()
    if (!opened) return
    setOpening(row.id)
    await opened
    setOpening(null)
  }

  const needle = query.trim().toLowerCase()
  const shown = rows.filter((row) =>
    (filter === 'all' || (filter === 'sites') === !!row.site) && `${row.name} ${row.detail}`.toLowerCase().includes(needle))
  const searchLabel = projectRoot ? 'Search closed files and pages' : 'Search projects'

  const key = (mac: string, other: string) => (isMac ? mac : other)
  return (
    <div ref={homeRef} className="absolute inset-0 overflow-y-auto flex p-4 [container-type:size]">
      <div data-editor-home className={['m-auto w-full max-w-[clamp(30rem,38cqw,46rem)]', overPicture ? 'rounded-md border border-border bg-popover p-3.5 @5xl:p-5' : ''].join(' ')}>
        <div className="mb-2 flex flex-wrap items-center justify-end gap-x-2 border-b border-border pb-2 pl-2">
          <h2 className="min-w-0 grow basis-full truncate @sm:basis-0 text-sm @5xl:text-base font-semibold text-fg">
            {projectRoot ? basename(projectRoot) : 'No project open'}
          </h2>
          {projectRoot
            ? <HeadingButton label="File" title={`New file (${key('⌘N', 'Ctrl+N')})`} onClick={() => useEditorStore.getState().openScratchTab()} />
            : <HeadingButton label="Open project" title={`Open project (${key('⌘O', 'Ctrl+O')})`} onClick={() => { void useFileStore.getState().openFolder() }} />}
          <HeadingButton label="Browser" icon={<BrowserIcon />} title={`New browser tab (${key('⇧⌘B', 'Ctrl+Shift+B')})`} onClick={onNewBrowser} />
        </div>
        {rows.length > 0 && (
          <div className="mb-2 flex gap-2">
            <div className="flex h-7 @5xl:h-8 min-w-0 flex-1 items-center gap-2 rounded-sm border border-border bg-bg pl-2 pr-1 text-fg-subtle focus-within:ring-1 focus-within:ring-accent/70">
              <svg className="size-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Escape') setQuery('')
                  if (e.key === 'Enter' && needle && shown[0]) void openRow(shown[0])
                }}
                placeholder={searchLabel}
                aria-label={searchLabel}
                className="min-w-0 flex-1 bg-transparent text-xs @5xl:text-sm text-fg outline-none placeholder:text-fg-subtle"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setQuery('')}
                  className="flex size-5 shrink-0 items-center justify-center rounded-sm hover:bg-white/10 hover:text-fg"
                >
                  ×
                </button>
              )}
            </div>
            {projectRoot && (
              <div role="radiogroup" aria-label="Show" className="flex h-7 @5xl:h-8 shrink-0 items-center gap-0.5 rounded-sm border border-border bg-bg px-0.5">
                {FILTERS.map(({ id, label, icon }) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={filter === id}
                    aria-label={label}
                    title={label}
                    onClick={() => setFilter(id)}
                    className={`flex h-[calc(100%-4px)] items-center rounded-[3px] px-2 outline-none transition-colors focus-visible:ring-1 focus-visible:ring-accent/70 [&>svg]:size-[0.9375rem] ${
                      filter === id ? 'bg-white/10 text-fg' : 'text-fg-subtle hover:bg-white/5 hover:text-fg'
                    }`}
                  >
                    {icon}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {/* Always five rows tall, so a new project doesn't get a sliver; more rows scroll. */}
        <div ref={listRef} className="flex h-[calc(5*var(--row))] flex-col overflow-y-auto [--row:clamp(2.25rem,3.4cqh,3rem)]">
          {shown.length === 0 ? (
            <p className="m-auto px-4 text-center text-sm text-fg-subtle @5xl:text-base">
              {rows.length > 0 ? 'No matches' : projectRoot ? 'Files and pages you close show up here' : 'Projects you open show up here'}
            </p>
          ) : (
            <ul aria-label={projectRoot ? 'Closed recently' : 'Recent projects'}>
              {shown.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    onClick={() => { void openRow(row) }}
                    className="group relative flex h-(--row) w-full items-center gap-3 rounded-sm px-2 text-left outline-none transition-colors hover:bg-white/5 focus-visible:bg-white/5"
                  >
                    <time dateTime={new Date(row.at).toISOString()} className="w-14 @5xl:w-16 shrink-0 whitespace-nowrap text-right text-xs @5xl:text-sm tabular-nums text-fg-subtle">
                      <span className="group-hover:hidden group-focus-visible:hidden">{shortAge(row.at)}</span>
                      <span className="hidden text-accent group-hover:inline group-focus-visible:inline">{exactTime(row.at)}</span>
                    </time>
                    <span className="flex w-[1.125rem] shrink-0 justify-center text-fg-muted">{row.icon}</span>
                    <span className="min-w-0 truncate text-sm @5xl:text-base font-medium text-fg">
                      {row.name}
                      {row.detail && <span className="ml-2 text-xs @5xl:text-sm font-normal text-fg-subtle">{row.detail}</span>}
                    </span>
                    {opening === row.id && <span className="project-opening-line" aria-hidden="true" />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}

const PLUS = <svg viewBox="0 0 12 12" stroke="currentColor" strokeWidth="1.3"><path d="M6 1v10M1 6h10" /></svg>

function HeadingButton({ label, title, icon, onClick }: { label: string; title: string; icon?: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="flex h-7 shrink-0 items-center gap-1.5 rounded-sm px-2 text-sm @5xl:text-base text-fg-muted outline-none transition-colors hover:bg-white/5 hover:text-fg focus-visible:bg-white/5 focus-visible:text-fg"
    >
      <span className={`text-accent ${icon ? '[&>svg]:size-4' : '[&>svg]:size-3'}`} aria-hidden="true">{icon ?? PLUS}</span>
      {label}
    </button>
  )
}
