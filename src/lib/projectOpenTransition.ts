import { useEditorStore } from '@/stores/editorStore'
import { useFileStore } from '@/stores/fileStore'
import { useEditorSessionStore } from './editorSession'

// Opening a project from the "No project open" page (EmptyEditorHome): its
// panel grows to the edges of the editor as an outline, and the side panels
// that were open fold out from there. The real layout is already in place at
// its final size underneath, so nothing (a terminal above all) is resized on
// the way and everything takes clicks and typing throughout.
//
// The background must not change while this runs. With a see-through panel
// style each layer counts, so wherever the empty editor's own background is
// hidden or not there yet, a copy of it (`backdrop`) stands in.

export const MAIN_PANEL_GROUP_ID = 'main-layout'
// On <html> while the project loads: hides the layout (index.css) until it unfolds.
const LOADING_ATTR = 'data-project-opening'
// Past this the project is simply shown, wherever it got to.
const MAX_WAIT_MS = 2500

const OUT = 'cubic-bezier(.2,.8,.2,1)'
const IN_OUT = 'cubic-bezier(.65,0,.2,1)'

const box = (r: DOMRect) => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` })
const sameBox = (a: DOMRect | undefined, b: DOMRect) =>
  !!a && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height

// `home` is the panel as it is on screen now. Returns a function that ends it early.
export function playProjectOpen(home: HTMLElement, root: string, onDone: () => void): () => void {
  const from = home.getBoundingClientRect()
  const page = home.parentElement!
  const html = document.documentElement

  // Inside the app root, as the layout is: see-through styles blend with what
  // is behind the element they are in, so outside it they'd come out lighter.
  const parent = home.closest('.isolate') ?? document.body
  const layer = (className: string, rect: DOMRect) => {
    const el = document.createElement('div')
    el.className = `fixed pointer-events-none ${className}`
    Object.assign(el.style, box(rect))
    parent.append(el)
    layers.push(el)
    return el
  }
  const layers: HTMLElement[] = []
  // Same layers as Editor's empty state. The picture is pinned to the window,
  // so a copy of any size and place lines up with it.
  const picture = document.querySelector('.empty-editor-bg')
  const backdrop = (rect: DOMRect) => {
    const el = layer('z-30 bg-panel', rect)
    if (picture) el.append(picture.cloneNode())
    return el
  }

  const cover = backdrop(page.getBoundingClientRect())
  const outline = layer('z-40 rounded-md border border-border', from)
  outline.style.opacity = '0'
  const fill = getComputedStyle(home).backgroundColor
  // Copied with the page around it, whose size its own sizes depend on.
  const copy = layer('z-40', page.getBoundingClientRect())
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  copy.append(page.cloneNode(true))
  copy.querySelector('[data-editor-home]')?.removeAttribute('data-editor-home')
  html.setAttribute(LOADING_ATTR, '')

  let ended = false
  let frame = 0
  const animations: Animation[] = []
  const end = () => {
    if (ended) return
    ended = true
    cancelAnimationFrame(frame)
    clearTimeout(timeout)
    stopWatching()
    html.removeAttribute(LOADING_ATTR)
    animations.forEach((animation) => animation.cancel())
    layers.forEach((el) => el.remove())
    onDone()
  }
  // A timer as well as frames: those stop while the window is hidden.
  const timeout = setTimeout(end, MAX_WAIT_MS)
  const stopWatching = useFileStore.subscribe((s) => { if (s.projectRoot !== root) end() })

  const play = (el: Element | null | undefined, frames: Keyframe[], duration: number, delay = 0, easing = OUT) => {
    if (el) animations.push(el.animate(frames, { duration, delay, easing, fill: 'both' }))
  }

  const unfold = (center: HTMLElement) => {
    clearTimeout(timeout)
    html.removeAttribute(LOADING_ATTR)
    const to = center.getBoundingClientRect()
    play(copy, [{ opacity: 1 }, { opacity: 0 }], 130)
    play(outline, [{ opacity: 0 }, { opacity: 1 }], 80)
    play(outline, [{ backgroundColor: fill }, { backgroundColor: 'transparent' }], 300, 60)
    play(outline, [box(from), { ...box(to), borderRadius: '0' }], 360, 40, IN_OUT)
    play(outline, [{ opacity: 1 }, { opacity: 0 }], 200, 430)

    const page = center.querySelector('[data-editor-home]')
    if (page) {
      // The same background as the cover's, so it can take over right away.
      play(page, [{ opacity: 0 }, { opacity: 1 }], 200, 400)
      page.querySelectorAll('li').forEach((row, i) =>
        play(row, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], 280, 430 + i * 28))
    } else {
      play(center, [{ opacity: 0 }, { opacity: 1 }], 200, 380)
      play(backdrop(to), [{ opacity: 1 }, { opacity: 0 }], 200, 380)
    }

    for (const el of document.querySelectorAll('#sidebar, #chat, [data-agent-bar]')) {
      const rect = el.getBoundingClientRect()
      if (rect.width < 1) continue // closed: nothing to unfold
      const onLeft = rect.left < to.left
      // The element with the see-through background itself: clipping one
      // around it would switch its blur off (glossy and glass panel styles).
      const surface = el.querySelector('.bg-bg, .bg-sidebar, .bg-panel') ?? el
      play(surface, [{ clipPath: onLeft ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)' }, { clipPath: 'inset(0)' }], 300, 390)
      // One pixel more, for the divider that isn't there yet.
      const stillEmpty = new DOMRect(onLeft ? rect.left : rect.left - 1, rect.top, rect.width + 1, rect.height)
      play(backdrop(stillEmpty), [box(stillEmpty), { ...box(stillEmpty), width: '0px', left: `${onLeft ? rect.left : rect.right}px` }], 300, 390)
      for (const child of surface.children) {
        play(child, [{ opacity: 0, transform: `translateX(${onLeft ? 16 : -16}px)` }, { opacity: 1, transform: 'none' }], 280, 430)
      }
    }
    document.querySelectorAll(`#${MAIN_PANEL_GROUP_ID} > [data-separator]`)
      .forEach((el) => play(el, [{ opacity: 0 }, { opacity: 1 }], 220, 390))
    cover.remove()

    Promise.allSettled(animations.map((animation) => animation.finished)).then(end)
  }

  // Ready once the project's tabs are back (or its own empty page is up) and
  // the panels have stopped moving to their sizes.
  let last: DOMRect | undefined
  const wait = () => {
    const center = document.getElementById('center')
    const restored = useEditorSessionStore.getState().restoredRoot === root
    if (center && restored && (useEditorStore.getState().tabs.length > 0 || center.querySelector('[data-editor-home]'))) {
      const rect = center.getBoundingClientRect()
      if (sameBox(last, rect)) return unfold(center)
      last = rect
    }
    frame = requestAnimationFrame(wait)
  }
  frame = requestAnimationFrame(wait)
  return end
}
