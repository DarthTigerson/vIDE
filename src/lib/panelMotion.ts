import { isTerminalTab } from '@/components/Settings/paths'
import { useBottomTerminalStore } from '@/stores/bottomTerminalStore'
import { useEditorStore } from '@/stores/editorStore'
import { BROWSER_PAGE_ATTR } from './nativeViewCover'
import { PROJECT_OPENING_ATTR } from './projectOpenTransition'

// The panels around the editor open and close like a drawer: one slides in
// from its window edge and pushes the editor along.
//
// Only pictures move. The layout changes once, so editors and terminals are
// resized a single time: whichever side of the change is larger (the editor
// while a panel opens, the panel while it closes) is held at that size until
// the end, and clipped where it would stick out.

export const PANEL_MS = 200
const EASING = 'cubic-bezier(.33,1,.68,1)'

type Side = 'left' | 'right' | 'bottom'

// The element with the see-through background itself: clipping or moving one
// around it would switch its blur off (glossy and glass panel styles).
const surfaceOf = (el: Element | null) =>
  el?.querySelector<HTMLElement>('.bg-bg, .bg-sidebar, .bg-panel') ?? null

// No motion under the splash or while a project is opening (they bring the
// panels in themselves), or when the system asks for less of it.
const canAnimate = () =>
  !!document.body.animate
  && !document.documentElement.hasAttribute(PROJECT_OPENING_ATTR)
  && !document.querySelector('.boot-splash')
  && !window.matchMedia('(prefers-reduced-motion: reduce)').matches

// A browser page is drawn over the window by Electron: it can't be clipped, so
// the editor stays put and only the panel moves.
const showsBrowserPage = () => !!document.querySelector(`#center [${BROWSER_PAGE_ATTR}]`)

const inset = (side: Side, px: number) =>
  `inset(0px ${side === 'right' ? px : 0}px ${side === 'bottom' ? px : 0}px ${side === 'left' ? px : 0}px)`
const opposite = { left: 'right', right: 'left' } as const
// Moved `px` towards the panel's own window edge.
const towards = (side: Side, px: number) =>
  side === 'bottom' ? `translateY(${px}px)` : `translateX(${side === 'left' ? -px : px}px)`

class Motion {
  private animations: Animation[] = []
  private cleanups: (() => void)[] = []
  private ended = false

  // `from` is how far open the panel is at the start, 0 to 1. `onEnd` gets
  // the id of the panel that interrupts it, if one does.
  constructor(readonly id: string, readonly open: boolean, readonly from: number, private onEnd?: (by?: string) => void) {
    current = this
  }

  // How far open it is now.
  get at(): number {
    const progress = this.animations[0]?.effect?.getComputedTiming().progress ?? 0
    return this.from + ((this.open ? 1 : 0) - this.from) * progress
  }

  // `frame` gives the look at a given openness; it must be linear in it.
  play(el: Element | null | undefined, frame: (openness: number) => Keyframe) {
    if (!el) return
    // Or a panel would show a scrollbar for what is moved out of it.
    const panel = el.closest<HTMLElement>('[data-panel] > *')
    if (panel && panel !== el && !panel.style.getPropertyPriority('overflow')) {
      const before = panel.style.overflow
      panel.style.setProperty('overflow', 'hidden', 'important')
      this.cleanups.push(() => { panel.style.overflow = before })
    }
    this.animations.push(el.animate([frame(this.from), frame(this.open ? 1 : 0)], { duration: PANEL_MS, easing: EASING, fill: 'both' }))
  }

  hold(el: HTMLElement, rect: DOMRect) {
    const before = el.style.cssText
    Object.assign(el.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` })
    this.cleanups.push(() => { el.style.cssText = before })
  }

  holdHeight(el: HTMLElement, height: number) {
    const before = el.style.height
    el.style.height = `${height}px`
    this.cleanups.push(() => { el.style.height = before })
  }

  cleanup(fn: () => void) {
    this.cleanups.push(fn)
  }

  // A timer, not the animations' end: that never comes in a hidden window.
  run(start: () => void) {
    start()
    const timer = setTimeout(() => this.end(), PANEL_MS)
    this.cleanups.push(() => clearTimeout(timer))
  }

  // Before the next paint, when the new layout is in place.
  runNextFrame(start: () => void) {
    const frame = requestAnimationFrame(() => this.run(start))
    this.cleanups.push(() => cancelAnimationFrame(frame))
  }

  end(by?: string) {
    if (this.ended) return
    this.ended = true
    if (current === this) current = null
    this.onEnd?.(by)
    this.cleanups.forEach((fn) => fn())
    this.animations.forEach((animation) => animation.cancel())
  }
}

// One at a time: a second panel lets the first one finish at once.
let current: Motion | null = null

// The panel itself, `size` px deep.
function slidePanel(motion: Motion, surface: Element, side: Side, size: number) {
  motion.play(surface, (o) => ({
    transform: towards(side, size * (1 - o)),
    clipPath: inset(side === 'bottom' ? 'bottom' : side, size * (1 - o)),
  }))
}

// What is in the editor area, making room for a side panel.
function pushEditor(motion: Motion, surfaces: HTMLElement[], side: 'left' | 'right', size: number) {
  for (const surface of surfaces) {
    const home = surface.querySelector('[data-editor-home]')
    if (side === 'left' && !home) {
      motion.play(surface, (o) => ({ transform: towards('right', size * o), clipPath: inset('right', size * o) }))
      continue
    }
    // Text starts at the left, so a panel on the right doesn't move it. Nor may
    // the empty editor's background picture move, which is pinned to the window.
    motion.play(surface, (o) => ({ clipPath: inset(side, size * o) }))
    // Its page is centred, though: half as far.
    if (home) motion.play(home, (o) => ({ transform: towards(opposite[side], (size / 2) * o) }))
  }
}

const editorSurfaces = () => ['editor', 'bottom-terminal']
  .map((part) => surfaceOf(document.getElementById(part)))
  .filter((el) => el !== null)

// Opens or closes a side panel; `apply` changes the layout.
export function moveSidePanel(id: 'sidebar' | 'chat', open: boolean, apply: () => void): void {
  const panel = document.getElementById(id)
  const interrupted = current?.id === id && current.open !== open ? current : null
  const from = interrupted ? interrupted.at : open ? 0 : 1
  const wasShown = interrupted ? interrupted.open : (panel?.getBoundingClientRect().width ?? 0) >= 1
  // Same state as before: it only changes what it shows, or was dragged shut.
  if (!panel || !canAnimate() || wasShown === open) {
    if (!open || !wasShown) current?.end(id)
    apply()
    return
  }
  current?.end(id)

  const center = document.getElementById('center')
  const sideOf = (rect: DOMRect): 'left' | 'right' =>
    rect.left < (center?.getBoundingClientRect().left ?? 0) ? 'left' : 'right'
  const withBrowserPage = showsBrowserPage()

  if (open) {
    const surfaces = withBrowserPage ? [] : editorSurfaces()
    const wide = surfaces.map((el) => el.getBoundingClientRect())
    const motion = new Motion(id, true, from)
    apply()
    motion.runNextFrame(() => {
      const rect = panel.getBoundingClientRect()
      const surface = surfaceOf(panel)
      if (!surface || rect.width < 1) return
      const side = sideOf(rect)
      slidePanel(motion, surface, side, rect.width)
      surfaces.forEach((el, i) => motion.hold(el, wide[i]))
      pushEditor(motion, surfaces, side, rect.width)
      const divider = side === 'left' ? panel.nextElementSibling : panel.previousElementSibling
      if (divider?.matches('[data-separator]')) motion.play(divider, (o) => ({ transform: towards(side, rect.width * (1 - o)) }))
    })
    return
  }

  const surface = surfaceOf(panel)
  const rect = panel.getBoundingClientRect()
  if (!surface || rect.width < 1) return apply()
  const side = sideOf(rect)
  if (withBrowserPage) {
    // The page would cover the panel's place at once, so it gets it last;
    // not at all if the panel is opened again meanwhile.
    const motion = new Motion(id, false, from, (by) => { if (by !== id) apply() })
    motion.run(() => slidePanel(motion, surface, side, rect.width))
    return
  }
  const motion = new Motion(id, false, from)
  apply()
  motion.runNextFrame(() => {
    motion.hold(surface, rect)
    slidePanel(motion, surface, side, rect.width)
    pushEditor(motion, editorSurfaces(), side, rect.width)
  })
}

// Whether the editor area shows one terminal and nothing else.
function terminalFillsEditor(): boolean {
  const { layout, paneTabs } = useEditorStore.getState()
  return layout.type === 'pane' && isTerminalTab(paneTabs[layout.id] ?? '')
}

// What the editor showed just before the bottom terminal was switched on or
// off. Stores tell their listeners before React changes the page.
let beforeSwitch: { filled: boolean; emptyPage: { copy: HTMLElement; rect: DOMRect } | null } | null = null
useBottomTerminalStore.subscribe((s, prev) => {
  if (s.enabled === prev.enabled) return
  beforeSwitch = null
  if (!canAnimate()) return
  const editor = surfaceOf(document.getElementById('editor'))
  beforeSwitch = {
    filled: s.enabled && terminalFillsEditor(),
    emptyPage: !s.enabled && editor?.querySelector('[data-editor-home]')
      ? { copy: editor.cloneNode(true) as HTMLElement, rect: editor.getBoundingClientRect() }
      : null,
  }
})

// Puts a still copy over the app for the length of the motion.
function addCopy(motion: Motion, copy: HTMLElement, rect: DOMRect) {
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  document.querySelector('.isolate')?.append(copy)
  motion.cleanup(() => copy.remove())
  motion.hold(copy, rect)
}

// The agent bar widening to show names, or narrowing to icons. `bar` is at its
// wide size for the whole motion, beside the layout's edge on `side`. With
// `pushes` the layout has made or taken back the room by now, and the panels
// next to the bar move with it; otherwise it only floats over them. `done`
// is told whether the motion ran out, rather than being interrupted.
export function resizeBar(bar: HTMLElement, side: 'left' | 'right', wide: boolean, pushes: boolean, done: (ranOut: boolean) => void): void {
  const from = current?.id === 'bar' ? current.at : wide ? 0 : 1
  current?.end('bar')
  if (!canAnimate()) return done(false)
  const motion = new Motion('bar', wide, from, (by) => done(by === undefined))
  motion.runNextFrame(() => {
    const full = bar.getBoundingClientRect().width
    const icons = 3 * parseFloat(getComputedStyle(document.documentElement).fontSize) // w-12
    const extra = full - icons
    bar.dataset.resizing = ''
    motion.cleanup(() => { delete bar.dataset.resizing })
    motion.play(bar, (o) => ({ width: `${icons + extra * o}px` }))
    if (!pushes || showsBrowserPage()) return

    const chat = document.getElementById('chat')
    if (chat && chat.getBoundingClientRect().width >= 1) {
      // From where the layout has it now, which is its place at the end.
      const along = (o: number) => ({ transform: towards(opposite[side], extra * (wide ? o - 1 : o)) })
      const divider = side === 'left' ? chat.nextElementSibling : chat.previousElementSibling
      const surface = surfaceOf(chat)
      // Same size, but held: its panel would cut off what is moved out of it.
      if (surface) motion.hold(surface, surface.getBoundingClientRect())
      motion.play(surface, along)
      if (divider?.matches('[data-separator]')) motion.play(divider, along)
    }
    const surfaces = editorSurfaces()
    if (wide) {
      const rects = surfaces.map((el) => el.getBoundingClientRect())
      surfaces.forEach((el, i) => {
        const { left, top, width, height } = rects[i]
        motion.hold(el, new DOMRect(side === 'left' ? left - extra : left, top, width + extra, height))
      })
    }
    pushEditor(motion, surfaces, side, extra)
  })
}

// The bottom terminal comes and goes in one of two ways. A terminal that
// filled the editor sinks to the bottom when locked there, and rises to fill
// it again when unlocked. Otherwise the panel slides over the editor and back
// out; its terminals have left for the editor's tabs by then, so what slides
// out is a still copy.
// Returns the cleanup, to run while the panel is still in the page.
export function slideBottomPanel(el: HTMLElement): () => void {
  let motion: Motion | null = null
  // The editor, covered by `size` px. Its empty page is centred: half as far.
  const cover = (m: Motion, size: number) => {
    const editor = surfaceOf(document.getElementById('editor'))
    m.play(editor, (o) => ({ clipPath: inset('bottom', size * o) }))
    m.play(editor?.querySelector('[data-editor-home]'), (o) => ({ transform: towards('bottom', (-size / 2) * o) }))
    return editor
  }

  if (canAnimate()) {
    current?.end('bottom-terminal')
    const m = motion = new Motion('bottom-terminal', true, 0)
    m.runNextFrame(() => {
      // Not read earlier: StrictMode mounts twice, and only this runs once.
      const sinks = beforeSwitch?.filled
      beforeSwitch = null
      const { height } = el.getBoundingClientRect()
      const full = document.getElementById('center')?.getBoundingClientRect()
      if (height < 1 || !full) return
      const above = full.height - height
      const found = el.closest('#bottom-terminal')?.previousElementSibling
      const divider = found?.matches('[data-separator]') ? found : null
      if (sinks) {
        // Only its background fills the editor: the terminal already has its
        // new size, and isn't resized again.
        const content = el.firstElementChild as HTMLElement | null
        if (content) m.holdHeight(content, height)
        m.hold(el, full)
        m.play(el, (o) => ({ transform: towards('bottom', above * o), clipPath: inset('bottom', above * o) }))
        m.play(surfaceOf(document.getElementById('editor')), (o) => ({ clipPath: inset('bottom', above * (1 - o)) }))
        m.play(divider, (o) => ({ transform: towards('bottom', -above * (1 - o)) }))
        return
      }
      slidePanel(m, el, 'bottom', height)
      if (!showsBrowserPage()) {
        const editor = cover(m, height)
        if (editor) m.hold(editor, full)
      }
      m.play(divider, (o) => ({ transform: towards('bottom', height * (1 - o)) }))
    })
  }

  return () => {
    motion?.end()
    if (!canAnimate() || showsBrowserPage()) return
    const rect = el.getBoundingClientRect()
    const copy = el.cloneNode(true) as HTMLElement
    queueMicrotask(() => {
      // Still there: React StrictMode only rehearsing the removal.
      if (el.isConnected || rect.height < 1) return
      const emptyPage = beforeSwitch?.emptyPage
      beforeSwitch = null
      current?.end('bottom-terminal')
      const m = new Motion('bottom-terminal', false, 1)
      if (emptyPage && terminalFillsEditor()) {
        const above = emptyPage.rect.height
        addCopy(m, emptyPage.copy, emptyPage.rect)
        m.run(() => {
          m.play(emptyPage.copy, (o) => ({ clipPath: inset('bottom', above * (1 - o)) }))
          m.play(surfaceOf(document.getElementById('editor')), (o) => ({
            transform: towards('bottom', above * o),
            clipPath: inset('bottom', above * o),
          }))
        })
        return
      }
      addCopy(m, copy, rect)
      m.run(() => {
        slidePanel(m, copy, 'bottom', rect.height)
        cover(m, rect.height)
      })
    })
  }
}
