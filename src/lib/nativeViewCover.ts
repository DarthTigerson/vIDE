import { useEffect } from 'react'
import { create } from 'zustand'

// Browser tabs are native WebContentsViews, which Electron draws above the
// whole renderer: no z-index puts a modal, palette or right-click menu on top
// of one. So every popup that can sit over the editor area calls
// useCoverNativeViews while it's open; while anything is covering, each
// BrowserTab swaps its live page for a still snapshot and hides the native
// view, so the popup shows over what looks like the page. A test
// (nativeViewCover.guard.test.ts) fails if a full-window popup forgets it.

interface NativeViewCoverStore {
  count: number
  // How many of `count` must be visible even if the page has no snapshot to
  // show in its place (a page still loading has nothing to capture yet).
  required: number
  // Returns the release function; calling it more than once is a no-op.
  // optional: a hover tooltip, not worth blanking the page for.
  cover: (optional?: boolean) => () => void
}

export const useNativeViewCoverStore = create<NativeViewCoverStore>((set) => ({
  count: 0,
  required: 0,
  cover: (optional = false) => {
    const weight = optional ? 0 : 1
    set((s) => ({ count: s.count + 1, required: s.required + weight }))
    let released = false
    return () => {
      if (released) return
      released = true
      set((s) => ({ count: Math.max(0, s.count - 1), required: Math.max(0, s.required - weight) }))
    }
  },
}))

export function useCoverNativeViews(active = true, optional = false): void {
  useEffect(() => {
    if (!active) return
    return useNativeViewCoverStore.getState().cover(optional)
  }, [active, optional])
}

// Marks the element a browser tab's native view is drawn over.
export const BROWSER_PAGE_ATTR = 'data-browser-page'

// Whether a popup at this position would sit over a browser page. For small
// hover tooltips, so that they only freeze the page when they'd be behind it.
export function overlapsBrowserPage(left: number, top: number, width: number, height: number): boolean {
  return [...document.querySelectorAll(`[${BROWSER_PAGE_ATTR}]`)].some((el) => {
    const page = el.getBoundingClientRect()
    return left < page.right && left + width > page.left && top < page.bottom && top + height > page.top
  })
}
