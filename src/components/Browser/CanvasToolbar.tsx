import { useEffect, useRef, useState } from 'react'
import type { CanvasVersionsInfo } from '@/types/api'
import { canvasIdOfUrl } from '@/lib/canvasUrl'
import { formatRelativeTime } from './formatRelativeTime'
import { CANVAS_TOOLBAR_ACTIONS } from './canvasToolbarActions'
import { CanvasShareModal } from './CanvasShareModal'
import { useCoverNativeViews } from '@/lib/nativeViewCover'
import { CaretIcon, DropdownItem } from './browserChrome'

interface Props {
  browserId: string
  url: string
  // Changes when the page reloads (a publish reloads the tab), to refetch.
  isLoading?: boolean
  onNavigate: (url: string) => void
}

// vide-canvas://<id>/v3/... -> 3; the latest (no v segment) -> null.
export function canvasVersionOfUrl(url: string): number | null {
  const m = /^vide-canvas:\/\/[a-z0-9]{12}\/v(\d+)(?:[/?#]|$)/.exec(url)
  return m ? Number(m[1]) : null
}

const LATEST = 'latest'

// Shown above a canvas tab's page. It is a normal row in the tab's column, so
// the native view's measured bounds shrink to make room.
export function CanvasToolbar({ browserId, url, isLoading, onNavigate }: Props) {
  const canvasId = canvasIdOfUrl(url)
  const viewing = canvasVersionOfUrl(url)
  const [info, setInfo] = useState<CanvasVersionsInfo | null>(null)
  const [busy, setBusy] = useState(false)
  // Bumped after an action, to refetch what it may have changed (pin).
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    if (!canvasId || isLoading) return
    let cancelled = false
    window.api.canvasVersions(canvasId).then((next) => { if (!cancelled) setInfo(next) }).catch(() => {})
    return () => { cancelled = true }
  }, [canvasId, url, isLoading, refresh])

  if (!canvasId) return null
  const latest = info?.latest ?? 0
  const onOld = viewing !== null && viewing !== latest

  function pick(value: string) {
    onNavigate(value === LATEST ? `vide-canvas://${canvasId}/` : `vide-canvas://${canvasId}/v${value}/`)
  }

  async function restore() {
    if (viewing === null || busy) return
    setBusy(true)
    try {
      await window.api.canvasRestore(canvasId!, viewing)
      onNavigate(`vide-canvas://${canvasId}/`)
    } catch {
      // The picker still shows the old version; nothing else to undo.
    } finally {
      setBusy(false)
    }
  }

  const versionOptions: VersionOption[] = (info?.versions ?? []).map((v) => ({
    value: v.n === latest ? LATEST : String(v.n),
    label: `v${v.n}`,
    hint: v.n === latest ? 'latest' : `${formatRelativeTime(v.created)} ago`,
  }))
  if (onOld && !info?.versions.some((v) => v.n === viewing)) versionOptions.push({ value: String(viewing), label: `v${viewing}`, hint: '' })

  const shown = info?.versions.find((v) => v.n === (viewing ?? latest))
  const ctx = { canvasId, version: viewing, url, browserId, kind: shown?.kind, pinned: info?.pinned ?? false }
  const actions = CANVAS_TOOLBAR_ACTIONS.filter((a) => !a.visible || a.visible(ctx))

  return (
    <div className="flex items-center gap-2 px-2 py-1.5 border-b border-border shrink-0 bg-tab-bar text-xs" data-canvas-toolbar="">
      <span className="min-w-0 truncate text-fg font-medium" title={info?.title}>{info?.title ?? ''}</span>
      <VersionPicker value={viewing === null || !onOld ? LATEST : String(viewing)} options={versionOptions} onPick={pick} />
      {onOld && (
        <button
          type="button"
          disabled={busy}
          onClick={restore}
          className="h-6 rounded-full border border-border bg-bg px-2.5 text-xs text-fg-muted hover:text-fg hover:bg-white/5 disabled:opacity-40"
        >
          Restore this version
        </button>
      )}
      <div className="ml-auto flex items-center gap-1">
        {actions.map((a) => {
          const active = a.active?.(ctx)
          return (
            <button
              key={a.id}
              type="button"
              title={a.labelFor?.(ctx) ?? a.label}
              aria-label={a.labelFor?.(ctx) ?? a.label}
              aria-pressed={a.active ? !!active : undefined}
              onClick={() => void Promise.resolve(a.run(ctx)).catch(() => {}).then(() => setRefresh((n) => n + 1))}
              className={`flex h-6 w-6 items-center justify-center rounded-sm hover:bg-white/5 ${active ? 'text-accent bg-accent/15' : 'text-fg-muted hover:text-fg'}`}
            >
              {a.icon}
            </button>
          )
        })}
      </div>
      <CanvasShareModal browserId={browserId} canvasId={canvasId} />
    </div>
  )
}

interface VersionOption {
  value: string
  label: string
  hint: string
}

// Looks and behaves like the browser chrome's Device menu (BrowserTab.tsx).
function VersionPicker({ value, options, onPick }: { value: string; options: VersionOption[]; onPick: (value: string) => void }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  // The menu drops over the page, which is a native view drawn above React.
  useCoverNativeViews(open)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false) }
    const closeOnEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', close, true)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      window.removeEventListener('mousedown', close, true)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  const selected = options.find((o) => o.value === value)
  return (
    <div ref={rootRef} className="relative flex items-center">
      <div className="flex items-center rounded-full border border-border bg-bg">
        <button
          type="button"
          aria-label="Canvas version"
          aria-haspopup="menu"
          aria-expanded={open}
          title="Version"
          onClick={() => setOpen((o) => !o)}
          className="flex h-6 items-center gap-1 whitespace-nowrap rounded-full px-2 text-xs text-fg-muted hover:text-fg hover:bg-white/5"
        >
          <span className="tabular-nums">{selected ? `${selected.label}${selected.hint === 'latest' ? ' · latest' : ''}` : ''}</span>
          <CaretIcon />
        </button>
      </div>
      {open && (
        <div role="menu" className="absolute left-0 top-7 z-10 min-w-max overflow-hidden rounded-sm border border-border bg-bg p-1 shadow-lg">
          {options.map((o) => (
            <DropdownItem
              key={o.value}
              checked={o.value === value}
              hint={o.hint}
              onClick={() => {
                setOpen(false)
                if (o.value !== value) onPick(o.value)
              }}
            >
              {o.label}
            </DropdownItem>
          ))}
        </div>
      )}
    </div>
  )
}
