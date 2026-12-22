import { useEffect, useState } from 'react'
import { useCanvasThumbnail } from '@/lib/canvasThumbnail'
import { openCanvasInCanvasTab } from '@/lib/canvasTab'
import { KIND_BADGE } from '@/components/Canvas/canvasKind'
import type { CanvasVersionsInfo } from '@/types/api'

// What a vIDE Canvas publish made, under its step in the chat: the version's
// preview, title and kind. One click opens it in the canvas tab.
export function CanvasChatCard({ id, version }: { id: string; version: number }) {
  const src = useCanvasThumbnail(id, version)
  const [info, setInfo] = useState<CanvasVersionsInfo | null>(null)

  useEffect(() => {
    let cancelled = false
    window.api.canvasVersions(id).then((i) => { if (!cancelled) setInfo(i) }).catch(() => {})
    return () => { cancelled = true }
  }, [id, version])

  const entry = info?.versions.find((v) => v.n === version)
  const badge = entry ? KIND_BADGE[entry.kind] : null
  const latest = !info || info.latest === version
  const frames = entry && entry.kind !== 'page' && entry.frameCount > 0 ? `${entry.frameCount} ${entry.kind === 'deck' ? 'slides' : 'frames'}` : null

  return (
    <button
      type="button"
      onClick={() => openCanvasInCanvasTab(id, latest ? undefined : version)}
      title="Open in vIDE"
      className="group mt-1.5 flex w-full max-w-[22rem] flex-col overflow-hidden rounded-md border border-border bg-panel text-left transition-colors hover:border-accent"
    >
      <span className="relative block aspect-[16/10] w-full overflow-hidden border-b border-border bg-bg">
        {src
          ? <img src={src} alt="" draggable={false} className="h-full w-full object-cover object-top" />
          : <span className="absolute inset-0 flex items-center justify-center text-[0.6875rem] text-fg-subtle">{info === null ? '' : 'Preparing preview…'}</span>}
        <span className="absolute right-2 bottom-2 rounded-full bg-black/65 px-2.5 py-0.5 text-[0.6875rem] text-white opacity-0 transition-opacity group-hover:opacity-100">Open</span>
      </span>
      <span className="flex min-w-0 flex-col gap-0.5 px-2.5 py-2">
        <span className="truncate text-xs font-medium text-fg">{info?.title ?? 'Canvas'}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-[0.6875rem] text-fg-subtle">
          {badge && <span className={`shrink-0 rounded-full px-1.5 text-[0.625rem] font-medium ${badge.className}`}>{badge.label}</span>}
          <span className="truncate">{[`v${version}`, frames, latest ? null : 'older version'].filter(Boolean).join(' · ')}</span>
        </span>
      </span>
    </button>
  )
}
