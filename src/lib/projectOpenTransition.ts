import { useEditorStore } from '@/stores/editorStore'
import { useFileStore } from '@/stores/fileStore'
import { useEditorSessionStore } from './editorSession'

// Opening a project from the "No project open" page (EmptyEditorHome): its
// panel grows to the edges of the editor, the side panels that were open fold
// out from there, then it clears. The real layout is already in place at its
// final size underneath, so nothing (a terminal above all) is resized on the
// way and everything takes clicks and typing throughout.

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

  const plate = document.createElement('div')
  plate.className = 'fixed z-40 rounded-md border border-border bg-panel pointer-events-none'
  Object.assign(plate.style, box(from), { opacity: '0' })
  // Copied with the page around it, whose size its own sizes depend on.
  const copy = document.createElement('div')
  copy.className = 'fixed z-40 pointer-events-none'
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  Object.assign(copy.style, box(page.getBoundingClientRect()))
  copy.append(page.cloneNode(true))
  copy.querySelector('[data-editor-home]')?.removeAttribute('data-editor-home')
  document.body.append(plate, copy)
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
    plate.remove()
    copy.remove()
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
    play(plate, [{ opacity: 0 }, { opacity: 1 }], 80)
    play(plate, [box(from), { ...box(to), borderRadius: '0' }], 360, 40, IN_OUT)

    for (const id of ['sidebar', 'chat']) {
      const panel = document.getElementById(id)
      const rect = panel?.getBoundingClientRect()
      if (!panel || !rect || rect.width < 1) continue // closed: nothing to unfold
      const onLeft = rect.left < to.left
      // The element with the see-through background itself: clipping one
      // around it would switch its blur off (glossy and glass panel styles).
      const surface = panel.querySelector('.bg-bg, .bg-sidebar, .bg-panel') ?? panel
      play(surface, [{ clipPath: onLeft ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)' }, { clipPath: 'inset(0)' }], 300, 390)
      for (const child of surface.children) {
        play(child, [{ opacity: 0, transform: `translateX(${onLeft ? 16 : -16}px)` }, { opacity: 1, transform: 'none' }], 280, 430)
      }
    }
    document.querySelectorAll(`#${MAIN_PANEL_GROUP_ID} > [data-separator], [data-agent-bar]`)
      .forEach((el) => play(el, [{ opacity: 0 }, { opacity: 1 }], 220, 390))

    play(center, [{ opacity: 0 }, { opacity: 1 }], 200, 430)
    play(plate, [{ opacity: 1 }, { opacity: 0 }], 200, 430)
    center.querySelectorAll('[data-editor-home] li').forEach((row, i) =>
      play(row, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], 280, 460 + i * 28))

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
