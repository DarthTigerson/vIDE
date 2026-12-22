import { useEffect, useState } from 'react'
import type { CanvasVersionsInfo } from '@/types/api'
import { canvasIdOfUrl } from '@/lib/canvasUrl'
import { formatRelativeTime } from './formatRelativeTime'
import { CANVAS_TOOLBAR_ACTIONS } from './canvasToolbarActions'
import { CanvasShareModal } from './CanvasShareModal'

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

  const shown = info?.versions.find((v) => v.n === (viewing ?? latest))
  const ctx = { canvasId, version: viewing, url, browserId, kind: shown?.kind, pinned: info?.pinned ?? false }
  const actions = CANVAS_TOOLBAR_ACTIONS.filter((a) => !a.visible || a.visible(ctx))

  return (
    <div className="flex items-center gap-2 px-2 h-8 border-b border-border shrink-0 bg-tab-bar text-xs" data-canvas-toolbar="">
      <span className="min-w-0 truncate text-fg font-medium" title={info?.title}>{info?.title ?? ''}</span>
      <select
        aria-label="Canvas version"
        value={viewing === null || !onOld ? LATEST : String(viewing)}
        onChange={(e) => pick(e.target.value)}
        className="h-6 rounded-sm bg-bg border border-border px-1 text-xs text-fg focus:outline-hidden focus:border-accent/60"
      >
        {(info?.versions ?? []).map((v) => (
          <option key={v.n} value={v.n === latest ? LATEST : String(v.n)}>
            {v.n === latest ? `v${v.n} · latest` : `v${v.n} · ${formatRelativeTime(v.created)} ago`}
          </option>
        ))}
        {onOld && !info?.versions.some((v) => v.n === viewing) && <option value={String(viewing)}>{`v${viewing}`}</option>}
      </select>
      {onOld && (
        <button
          type="button"
          disabled={busy}
          onClick={restore}
          className="h-6 rounded-sm border border-border px-2 text-xs text-fg-muted hover:text-fg hover:bg-white/5 disabled:opacity-40"
        >
          Restore this version
        </button>
      )}
      <div className="ml-auto flex items-center gap-1">
        {actions.map((a) => (
          <button
            key={a.id}
            type="button"
            title={a.labelFor?.(ctx) ?? a.label}
            aria-label={a.labelFor?.(ctx) ?? a.label}
            onClick={() => void Promise.resolve(a.run(ctx)).catch(() => {}).then(() => setRefresh((n) => n + 1))}
            className="flex h-6 w-6 items-center justify-center rounded-sm text-fg-muted hover:text-fg hover:bg-white/5"
          >
            {a.icon}
          </button>
        ))}
      </div>
      <CanvasShareModal browserId={browserId} canvasId={canvasId} />
    </div>
  )
}
