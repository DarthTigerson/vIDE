import { useCallback, useEffect, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import type { CanvasShareInfo } from '@/types/api'
import { CANVAS_SHARE_EVENT } from './canvasShareActions'

interface Props {
  browserId: string
  canvasId: string
}

// The toolbar sits above the native page view, which draws over any DOM that
// overlaps it, so Share opens as a Modal (it covers the native views) rather
// than a popover under the button.
export function CanvasShareModal({ browserId, canvasId }: Props) {
  const [open, setOpen] = useState(false)
  const [share, setShare] = useState<CanvasShareInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const onShare = (event: Event) => {
      const detail = (event as CustomEvent<{ browserId: string }>).detail
      if (detail?.browserId !== browserId) return
      setOpen(true)
      setError(null)
      setCopied(false)
      window.api.canvasShare(canvasId).then(setShare).catch((err) => setError(err instanceof Error ? err.message : 'Could not start sharing'))
    }
    window.addEventListener(CANVAS_SHARE_EVENT, onShare)
    return () => window.removeEventListener(CANVAS_SHARE_EVENT, onShare)
  }, [browserId, canvasId])

  const close = useCallback(() => {
    setOpen(false)
    setShare(null)
  }, [])

  async function stop() {
    await window.api.canvasUnshare(canvasId).catch(() => {})
    close()
  }

  async function copy() {
    if (!share) return
    try {
      await navigator.clipboard.writeText(share.url)
      setCopied(true)
    } catch {
      // The URL is selectable in the field.
    }
  }

  if (!open) return null
  return (
    <Modal onClose={close}>
      <h2 className="text-sm font-semibold text-fg mb-1">Share this canvas</h2>
      <p className="text-sm text-fg-muted mb-3">
        Anyone on the same network with this link can view it, read only. It stops when you stop sharing or quit vIDE.
      </p>
      {error && <p className="text-sm text-red-400 mb-3">{error}</p>}
      {!share && !error && <p className="text-sm text-fg-muted mb-3">Starting…</p>}
      {share && (
        <>
          <div className="flex items-center gap-2 mb-3">
            <input
              readOnly
              value={share.url}
              aria-label="Share link"
              onFocus={(e) => e.currentTarget.select()}
              className="h-7 min-w-0 flex-1 rounded-sm bg-bg border border-border px-2 text-xs text-fg"
            />
            <button type="button" onClick={() => void copy()} className="h-7 rounded-sm border border-border px-2 text-xs text-fg hover:bg-white/5">
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <img src={share.qrDataUrl} alt="QR code for the share link" className="mx-auto mb-3 h-40 w-40 rounded-sm bg-white" />
        </>
      )}
      <div className="flex justify-end gap-2">
        {share && (
          <button type="button" onClick={() => void stop()} className="h-7 rounded-sm border border-border px-3 text-xs text-red-400 hover:bg-white/5">
            Stop sharing
          </button>
        )}
        <button type="button" onClick={close} className="h-7 rounded-sm border border-border px-3 text-xs text-fg hover:bg-white/5">
          Close
        </button>
      </div>
    </Modal>
  )
}
