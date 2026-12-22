import { useEffect, useState } from 'react'

// Thumbnails by canvas version. A version never changes, so each is fetched
// once a session; main renders it once and keeps it on disk.
const thumbnails = new Map<string, Promise<string | null>>()

// A data URL of the version's snapshot (a board or deck's first frame), or
// null until it arrives or when it can't be rendered.
export function useCanvasThumbnail(id: string, version: number): string | null {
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
