import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { clampToViewport } from '@/components/ui/clampToViewport'
import { MenuButton, MenuDivider } from '@/components/ui/MenuItems'
import { formatRelativeTime } from '@/components/Browser/formatRelativeTime'
import { useCoverNativeViews } from '@/lib/nativeViewCover'
import { activeCanvasId, openCanvasInCanvasTab, shareCanvasInCanvasTab } from '@/lib/canvasTab'
import { useBrowserStore } from '@/stores/browserStore'
import { useEditorStore } from '@/stores/editorStore'
import { useFileStore } from '@/stores/fileStore'
import { useGitPromptStore } from '@/stores/gitPromptStore'
import { selectCanvasSections, useCanvasStore, type CanvasKindFilter, type CanvasView } from '@/stores/canvasStore'
import type { CanvasListItem } from '@/types/api'

// While the panel is showing, canvases are re-read this often: agents write
// them from another process and nothing pushes a change.
const REFRESH_MS = 10_000

const KIND_FILTERS: { id: CanvasKindFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'board', label: 'Boards' },
  { id: 'page', label: 'Pages' },
  { id: 'deck', label: 'Decks' },
]

const VIEWS: { id: CanvasView; label: string; icon: React.ReactNode }[] = [
  { id: 'list', label: 'List', icon: <path d="M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1" strokeLinecap="round" /> },
  { id: 'grid', label: 'Two a row', icon: <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" strokeLinejoin="round" /> },
  { id: 'large', label: 'One a row', icon: <path d="M4 4h16v10H4zM4 18h16" strokeLinejoin="round" strokeLinecap="round" /> },
]

const KIND_BADGE: Record<CanvasListItem['kind'], { label: string; className: string }> = {
  board: { label: 'Board', className: 'bg-accent/15 text-accent' },
  page: { label: 'Page', className: 'bg-blue-500/15 text-blue-500' },
  deck: { label: 'Deck', className: 'bg-purple-500/15 text-purple-500' },
}

function projectName(root: string): string {
  return root.split('/').filter(Boolean).pop() ?? root
}

function relativeAgo(ms: number): string {
  const t = formatRelativeTime(ms)
  if (t === 'now') return 'just now'
  if (t === 'Yesterday') return 'yesterday'
  return `${t} ago`
}

function metaLine(c: CanvasListItem): string {
  const parts = [`v${c.latest}`]
  if (c.kind !== 'page' && c.frameCount > 0) parts.push(`${c.frameCount} ${c.frameCount === 1 ? 'frame' : 'frames'}`)
  parts.push(relativeAgo(c.updated))
  return parts.join(' · ')
}

// The sidebar panel of the Canvas app: this project's canvases, pinned first.
// A row opens the canvas in the shared canvas browser tab.
export function CanvasPanel({ open = true }: { open?: boolean }) {
  const projectRoot = useFileStore((s) => s.projectRoot)
  const items = useCanvasStore((s) => s.items)
  const loaded = useCanvasStore((s) => s.loaded)
  const query = useCanvasStore((s) => s.query)
  const kind = useCanvasStore((s) => s.kind)
  const sort = useCanvasStore((s) => s.sort)
  const load = useCanvasStore((s) => s.load)
  const setQuery = useCanvasStore((s) => s.setQuery)
  const setKind = useCanvasStore((s) => s.setKind)
  const setSort = useCanvasStore((s) => s.setSort)
  const view = useCanvasStore((s) => s.view)
  const setView = useCanvasStore((s) => s.setView)
  const [menu, setMenu] = useState<{ x: number; y: number; canvas: CanvasListItem } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])

  // The canvas the active tab shows, for the selected row.
  useEditorStore((s) => s.activeTabPath)
  useBrowserStore((s) => s.tabs)
  const selectedId = activeCanvasId()

  useEffect(() => {
    if (!open) return
    void load()
    const timer = setInterval(() => { void load() }, REFRESH_MS)
    const onFocus = () => { void load() }
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [open, projectRoot, load])

  const { pinned, rest, total } = selectCanvasSections(items, projectRoot, query, kind, sort)
  const name = projectRoot ? projectName(projectRoot) : ''
  const filtering = query.trim() !== '' || kind !== 'all'

  function confirmDelete(c: CanvasListItem) {
    useGitPromptStore.getState().open({
      kind: 'confirm',
      cwd: '',
      title: 'Delete Canvas',
      message: `Delete the canvas "${c.title}" and all its versions? This can't be undone.`,
      confirmLabel: 'Delete',
      onConfirm: () => { void useCanvasStore.getState().remove(c.id) },
    })
  }

  function renderRows(list: CanvasListItem[]) {
    const rows = list.map((c) => {
      const Item = view === 'list' ? CanvasRow : CanvasCard
      return (
        <Item
          key={c.id}
          canvas={c}
          selected={c.id === selectedId}
          menuOpen={menu?.canvas.id === c.id}
          onOpen={() => openCanvasInCanvasTab(c.id)}
          onMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY, canvas: c }) }}
        />
      )
    })
    if (view === 'list') return rows
    return <div data-view={view} className={`px-3 pt-0.5 grid gap-3 ${view === 'grid' ? 'grid-cols-2' : 'grid-cols-1'}`}>{rows}</div>
  }

  return (
    <div className="h-full flex flex-col bg-sidebar border-r border-border overflow-hidden">
      <div className="h-9 pl-3 pr-1.5 border-b border-border shrink-0 flex items-center gap-0.5">
        <span className="flex-1 text-xs font-semibold text-fg-muted uppercase tracking-wider">Canvases</span>
        <div role="group" aria-label="Size" className="mr-1 flex items-center rounded-sm border border-border p-px">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              title={v.label}
              aria-label={v.label}
              aria-pressed={view === v.id}
              onClick={() => setView(v.id)}
              className={[
                'w-[22px] h-5 rounded-[2px] flex items-center justify-center transition-colors',
                view === v.id ? 'bg-accent/15 text-accent' : 'text-fg-subtle hover:text-fg hover:bg-white/5',
              ].join(' ')}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">{v.icon}</svg>
            </button>
          ))}
        </div>
        <HeaderButton
          label={sort === 'recent' ? 'Sort: Recent' : 'Sort: Title'}
          onClick={() => setSort(sort === 'recent' ? 'title' : 'recent')}
        >
          <path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3" strokeLinecap="round" strokeLinejoin="round" />
        </HeaderButton>
      </div>
      <div className="px-3 py-2 border-b border-border shrink-0 flex flex-col gap-2">
        <div className="relative">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search canvases"
            aria-label="Search canvases"
            className="w-full h-7 rounded-sm border border-border bg-bg pl-2 pr-6 text-xs text-fg placeholder:text-fg-subtle focus:outline-hidden focus:ring-1 focus:ring-accent/70"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery('')}
              className="absolute right-1 top-1/2 -translate-y-1/2 w-4 h-4 flex items-center justify-center rounded-sm text-fg-subtle hover:text-fg hover:bg-white/10"
            >
              ×
            </button>
          )}
        </div>
        <div className="flex h-7 rounded-sm border border-border bg-bg p-0.5" role="group" aria-label="Filter by kind">
          {KIND_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={kind === f.id}
              onClick={() => setKind(f.id)}
              className={[
                'flex-1 rounded-[2px] text-[11px] transition-colors',
                kind === f.id ? 'bg-accent/15 text-accent font-medium' : 'text-fg-muted hover:text-fg hover:bg-white/5',
              ].join(' ')}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto">
        {loaded && total === 0 ? (
          <div className="h-full flex flex-col items-center justify-center gap-1 px-6 text-center">
            <p className="text-xs text-fg-muted">No canvases in this project yet.</p>
            <p className="text-xs text-fg-subtle">Ask an agent for a page, a board of options or a deck.</p>
          </div>
        ) : (
          <>
            {pinned.length > 0 && (
              <section aria-label="Pinned" className="pb-1.5">
                <SectionHeading title="Pinned" count={pinned.length} />
                {renderRows(pinned)}
              </section>
            )}
            {rest.length > 0 && (
              <section aria-label="This project" className="pb-1.5">
                <SectionHeading title="This project" count={rest.length} />
                {renderRows(rest)}
              </section>
            )}
            {loaded && filtering && pinned.length === 0 && rest.length === 0 && (
              <p className="px-3 pt-3 text-xs text-fg-subtle">No canvases match.</p>
            )}
          </>
        )}
      </div>
      <div className="h-8 px-3 border-t border-border shrink-0 flex items-center gap-2 text-[11px] text-fg-subtle">
        <span className="flex-1 truncate">{total} {total === 1 ? 'canvas' : 'canvases'} in {name}</span>
      </div>
      {menu && (
        <CanvasContextMenu
          x={menu.x}
          y={menu.y}
          canvas={menu.canvas}
          onOpen={() => openCanvasInCanvasTab(menu.canvas.id)}
          onTogglePin={() => void useCanvasStore.getState().pin(menu.canvas.id, !menu.canvas.pinned)}
          onShare={() => shareCanvasInCanvasTab(menu.canvas.id)}
          onDelete={() => confirmDelete(menu.canvas)}
          onClose={closeMenu}
        />
      )}
    </div>
  )
}

function SectionHeading({ title, count }: { title: string; count: number }) {
  return (
    <div className="px-3 pt-2.5 pb-1.5 flex items-center gap-2 text-[0.6875rem] font-semibold uppercase tracking-wider text-fg-muted">
      {title}
      <span className="px-1.5 rounded-full bg-border text-fg-muted font-medium tracking-normal">{count}</span>
    </div>
  )
}

function HeaderButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="w-6 h-6 rounded-sm flex items-center justify-center text-fg-subtle hover:text-fg hover:bg-white/5"
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        {children}
      </svg>
    </button>
  )
}

function CanvasRow({ canvas, selected, menuOpen, onOpen, onMenu }: {
  canvas: CanvasListItem
  selected: boolean
  menuOpen: boolean
  onOpen: () => void
  onMenu: (e: React.MouseEvent) => void
}) {
  const badge = KIND_BADGE[canvas.kind]
  return (
    <button
      type="button"
      onClick={onOpen}
      onContextMenu={onMenu}
      aria-current={selected ? 'true' : undefined}
      className={[
        'relative w-full pl-3 pr-2 py-1.5 flex items-center gap-2.5 text-left transition-colors',
        selected ? 'bg-accent/12' : menuOpen ? 'bg-white/5' : 'hover:bg-white/5',
      ].join(' ')}
    >
      {selected && <span aria-hidden="true" className="absolute left-0 top-0 bottom-0 w-0.5 bg-accent" />}
      <Thumbnail canvas={canvas} className="w-14 h-[38px]" />
      <span className="min-w-0 flex-1 flex flex-col gap-0.5">
        <span className="flex items-center gap-1.5 min-w-0">
          {canvas.pinned && (
            <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-label="Pinned" className="shrink-0 text-accent">
              <path d="M12 17v5M9 3h6l-1 6 3 3v2H7v-2l3-3z" />
            </svg>
          )}
          <span className="truncate text-xs text-fg">{canvas.title}</span>
          <span className={`shrink-0 px-1.5 rounded-full text-[0.625rem] font-medium ${badge.className}`}>{badge.label}</span>
        </span>
        <span className="truncate text-[0.6875rem] text-fg-subtle">{metaLine(canvas)}</span>
      </span>
    </button>
  )
}

// One card per canvas in the two-a-row and one-a-row sizes.
function CanvasCard({ canvas, selected, menuOpen, onOpen, onMenu }: {
  canvas: CanvasListItem
  selected: boolean
  menuOpen: boolean
  onOpen: () => void
  onMenu: (e: React.MouseEvent) => void
}) {
  const badge = KIND_BADGE[canvas.kind]
  return (
    <button
      type="button"
      onClick={onOpen}
      onContextMenu={onMenu}
      aria-current={selected ? 'true' : undefined}
      className={[
        'group min-w-0 flex flex-col gap-1.5 rounded-sm p-1 -m-1 text-left transition-colors',
        selected ? 'bg-accent/12' : menuOpen ? 'bg-white/5' : 'hover:bg-white/5',
      ].join(' ')}
    >
      <Thumbnail canvas={canvas} selected={selected} className="w-full aspect-[16/10]" />
      <span className="min-w-0 flex flex-col gap-0.5 px-0.5">
        <span className="flex items-center gap-1.5 min-w-0">
          {canvas.pinned && (
            <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-label="Pinned" className="shrink-0 text-accent">
              <path d="M12 17v5M9 3h6l-1 6 3 3v2H7v-2l3-3z" />
            </svg>
          )}
          <span className="truncate text-xs text-fg">{canvas.title}</span>
        </span>
        <span className="flex items-center gap-1.5 min-w-0 text-[0.6875rem] text-fg-subtle">
          <span className={`shrink-0 px-1.5 rounded-full text-[0.625rem] font-medium ${badge.className}`}>{badge.label}</span>
          <span className="truncate">{metaLine(canvas)}</span>
        </span>
      </span>
    </button>
  )
}

// Thumbnails by canvas version. A version never changes, so each is fetched
// once a session; main renders it once and keeps it on disk.
const thumbnails = new Map<string, Promise<string | null>>()

function useThumbnail(id: string, version: number): string | null {
  const key = `${id}:${version}`
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    let pending = thumbnails.get(key)
    if (!pending) {
      pending = window.api.canvasThumbnail(id, version).catch(() => null)
      thumbnails.set(key, pending)
    }
    void pending.then((url) => { if (!cancelled) setSrc(url) })
    return () => { cancelled = true }
  }, [key, id, version])
  return src
}

// The version's snapshot (the first frame of a board or deck); a drawn
// stand-in for its kind until it arrives, or if it can't be rendered.
function Thumbnail({ canvas, selected, className }: { canvas: CanvasListItem; selected?: boolean; className: string }) {
  const src = useThumbnail(canvas.id, canvas.latest)
  const kind = canvas.kind
  return (
    <span
      aria-hidden="true"
      data-thumb={kind}
      className={`shrink-0 relative rounded-sm border overflow-hidden bg-panel flex ${selected ? 'border-accent' : 'border-border'} ${className}`}
    >
      {src ? (
        <img src={src} alt="" draggable={false} className="w-full h-full object-cover object-top" />
      ) : (
        <span className="flex-1 flex p-1">
          {kind === 'board' && (
            <span className="flex-1 grid grid-cols-2 grid-rows-2 gap-0.5">
              {[0, 1, 2, 3].map((i) => <span key={i} className="rounded-[2px] bg-border" />)}
            </span>
          )}
          {kind === 'page' && (
            <span className="flex-1 flex flex-col gap-0.5">
              <span className="h-1.5 rounded-[2px] bg-fg-subtle/60" />
              <span className="flex-1 rounded-[2px] bg-border" />
            </span>
          )}
          {kind === 'deck' && (
            <span className="relative flex-1">
              <span className="absolute inset-x-0.5 top-0 bottom-1 rounded-[2px] bg-border/60" />
              <span className="absolute inset-x-0 top-1 bottom-0 rounded-[2px] border border-border bg-border" />
            </span>
          )}
        </span>
      )}
      {kind !== 'page' && canvas.frameCount > 1 && (
        <span className="absolute right-1 bottom-1 px-1 rounded-[2px] bg-black/60 text-[0.5625rem] leading-[14px] text-white">{canvas.frameCount}</span>
      )}
    </span>
  )
}

function CanvasContextMenu({ x, y, canvas, onOpen, onTogglePin, onShare, onDelete, onClose }: {
  x: number
  y: number
  canvas: CanvasListItem
  onOpen: () => void
  onTogglePin: () => void
  onShare: () => void
  onDelete: () => void
  onClose: () => void
}) {
  useCoverNativeViews()
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const close = () => onClose()
    const closeOnEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('click', close)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [onClose])

  useLayoutEffect(() => {
    if (!menuRef.current) return
    const rect = menuRef.current.getBoundingClientRect()
    const clamped = clampToViewport(x, y, rect.width, rect.height)
    menuRef.current.style.left = `${clamped.x}px`
    menuRef.current.style.top = `${clamped.y}px`
  }, [x, y])

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      className="fixed z-[200] w-40 rounded-sm border border-border bg-popover p-1 shadow-2xl shadow-black/50"
      style={{ left: x, top: y }}
      onClick={(e) => e.stopPropagation()}
    >
      <MenuButton onClick={() => { onOpen(); onClose() }}>Open</MenuButton>
      <MenuButton onClick={() => { onTogglePin(); onClose() }}>{canvas.pinned ? 'Unpin' : 'Pin'}</MenuButton>
      <MenuButton onClick={() => { onShare(); onClose() }}>Share…</MenuButton>
      <MenuDivider />
      <MenuButton danger onClick={() => { onDelete(); onClose() }}>Delete…</MenuButton>
    </div>,
    document.body
  )
}
