import { useEffect, useState } from 'react'
import type { CanvasVersionsInfo } from '@/types/api'
import { canvasIdOfUrl } from '@/lib/canvasUrl'
import { formatRelativeTime } from './formatRelativeTime'
import { CANVAS_TOOLBAR_ACTIONS } from './canvasToolbarActions'
import { CanvasShareModal } from './CanvasShareModal'
import { Select } from '@/components/ui/Select'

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

  const versionOptions = (info?.versions ?? []).map((v) => ({
    value: v.n === latest ? LATEST : String(v.n),
    label: v.n === latest ? `v${v.n} · latest` : `v${v.n} · ${formatRelativeTime(v.created)} ago`,
  }))
  if (onOld && !info?.versions.some((v) => v.n === viewing)) versionOptions.push({ value: String(viewing), label: `v${viewing}` })

  const shown = info?.versions.find((v) => v.n === (viewing ?? latest))
  const ctx = { canvasId, version: viewing, url, browserId, kind: shown?.kind, pinned: info?.pinned ?? false }
  const actions = CANVAS_TOOLBAR_ACTIONS.filter((a) => !a.visible || a.visible(ctx))

  return (
    <div className="flex items-center gap-2 px-2 h-8 border-b border-border shrink-0 bg-tab-bar text-xs" data-canvas-toolbar="">
      <span className="min-w-0 truncate text-fg font-medium" title={info?.title}>{info?.title ?? ''}</span>
      <Select
        chip
        ariaLabel="Canvas version"
        value={viewing === null || !onOld ? LATEST : String(viewing)}
        onChange={pick}
        options={versionOptions}
      />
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
