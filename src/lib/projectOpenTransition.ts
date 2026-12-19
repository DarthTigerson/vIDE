import { useEditorStore } from '@/stores/editorStore'
import { useFileStore } from '@/stores/fileStore'
import { useEditorSessionStore } from './editorSession'
import { useNativeViewCoverStore } from './nativeViewCover'

// Opening a project: an outline grows to the edges of the editor, and the side
// panels that were open fold out from there. It starts as the "No project open"
// page's panel (playProjectOpen), or around the splash's emblem when vIDE
// starts straight into a project (unfoldFromSplash). The icons of the app bar
// drop onto each other meanwhile (dropIcons). The real layout is already
// in place at its final size underneath, so nothing (a terminal above all) is
// resized on the way and everything takes clicks and typing throughout.
//
// The background must not change while this runs. With a see-through panel
// style each layer counts, so wherever the empty editor's own background is
// hidden or not there yet, a copy of it (`backdrop`) stands in.

export const MAIN_PANEL_GROUP_ID = 'main-layout'
// On <html> while the project loads: hides the layout (index.css) until it unfolds.
export const PROJECT_OPENING_ATTR = 'data-project-opening'
// Past this the project is simply shown, wherever it got to.
const MAX_WAIT_MS = 2500
// How long the splash's outline is there before it grows.
const SPLASH_LEAD_MS = 100

const OUT = 'cubic-bezier(.2,.8,.2,1)'
const IN_OUT = 'cubic-bezier(.65,0,.2,1)'

const box = (r: DOMRect) => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` })
const sameBox = (a: DOMRect | undefined, b: DOMRect) =>
  !!a && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height

// Elements laid over the window for as long as the animation runs.
function createLayers() {
  const all: HTMLElement[] = []
  const add = (className: string, rect: DOMRect, parent: Element) => {
    const el = document.createElement('div')
    el.className = `fixed pointer-events-none ${className}`
    Object.assign(el.style, box(rect))
    parent.append(el)
    all.push(el)
    return el
  }
  // Inside the app root, as the layout is: see-through styles blend with what
  // is behind the element they are in, so outside it they'd come out lighter.
  const appRoot = document.querySelector('.isolate') ?? document.body
  return {
    add: (className: string, rect: DOMRect) => add(className, rect, appRoot),
    // Over the splash, which covers the app root.
    addOnTop: (className: string, rect: DOMRect) => {
      const el = add(className, rect, document.body)
      el.style.zIndex = '2147483647'
      return el
    },
    // Same layers as Editor's empty state. The picture is pinned to the window,
    // so a copy of any size and place lines up with it.
    backdrop: (rect: DOMRect) => {
      const el = add('z-30 bg-panel', rect, appRoot)
      const picture = document.querySelector<HTMLElement>('.app-bg-badge')
      if (picture) {
        const copy = document.createElement('div')
        copy.className = 'absolute inset-0 empty-editor-bg'
        copy.style.cssText = picture.style.cssText
        el.append(copy)
      }
      return el
    },
    remove: () => all.forEach((el) => el.remove()),
  }
}
type Layers = ReturnType<typeof createLayers>

// The editor without the terminal locked under it.
const editorArea = (center: HTMLElement) => document.getElementById('editor') ?? center

// Calls back once the project's tabs are back (or its own empty page is up)
// and the panels have stopped moving to their sizes. Returns a cancel function.
function whenLaidOut(root: string, ready: (center: HTMLElement) => void): () => void {
  let last: DOMRect | undefined
  const timer = setInterval(() => {
    const center = document.getElementById('center')
    if (!center || useEditorSessionStore.getState().restoredRoot !== root) return
    if (useEditorStore.getState().tabs.length === 0 && !center.querySelector('[data-editor-home]')) return
    const rect = editorArea(center).getBoundingClientRect()
    if (sameBox(last, rect)) {
      clearInterval(timer)
      ready(center)
    }
    last = rect
  }, 16)
  return () => clearInterval(timer)
}

type Play = (el: Element, frames: Keyframe[], duration: number, delay?: number, easing?: string) => void

// Everything both openings share, from the outline growing on.
function unfold(center: HTMLElement, outline: HTMLElement, from: DOMRect, layers: Layers, play: Play) {
  const editor = editorArea(center)
  const to = editor.getBoundingClientRect()
  play(outline, [box(from), { ...box(to), borderRadius: '0' }], 360, 40, IN_OUT)
  play(outline, [{ opacity: 1 }, { opacity: 0 }], 200, 430)

  const page = center.querySelector('[data-editor-home]')
  if (page) {
    play(page, [{ opacity: 0 }, { opacity: 1 }], 200, 400)
    page.querySelectorAll('li').forEach((row, i) =>
      play(row, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], 280, 430 + i * 28))
  } else {
    play(editor, [{ opacity: 0 }, { opacity: 1 }], 200, 380)
    play(layers.backdrop(to), [{ opacity: 1 }, { opacity: 0 }], 200, 380)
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
    play(layers.backdrop(stillEmpty), [box(stillEmpty), { ...box(stillEmpty), width: '0px', left: `${onLeft ? rect.left : rect.right}px` }], 300, 390)
    for (const child of surface.children) {
      play(child, [{ opacity: 0, transform: `translateX(${onLeft ? 16 : -16}px)` }, { opacity: 1, transform: 'none' }], 280, 430)
    }
  }
  // The terminal locked to the bottom, downwards in the same way.
  const bottom = document.querySelector('#bottom-terminal .bg-bg')
  if (bottom) {
    const rect = bottom.getBoundingClientRect()
    play(bottom, [{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0)' }], 300, 390)
    const stillEmpty = new DOMRect(rect.left, rect.top - 1, rect.width, rect.height + 1)
    play(layers.backdrop(stillEmpty), [box(stillEmpty), { ...box(stillEmpty), top: `${rect.bottom}px`, height: '0px' }], 300, 390)
    for (const child of bottom.children) {
      play(child, [{ opacity: 0, transform: 'translateY(-16px)' }, { opacity: 1, transform: 'none' }], 280, 430)
    }
  }
  document.querySelectorAll(`#${MAIN_PANEL_GROUP_ID} > [data-separator], #center-column > [data-separator]`)
    .forEach((el) => play(el, [{ opacity: 0 }, { opacity: 1 }], 220, 390))
}

const DOWN = 'cubic-bezier(.5,0,.85,.55)'
const UP = 'cubic-bezier(.2,.6,.4,1)'

const appBar = () => document.querySelector<HTMLElement>('[data-app-bar] .bg-sidebar')
// The icons at the top of the app bar, and the line between its groups. Not
// the group at the bottom, which is in an element of its own.
const barItems = (bar: HTMLElement | null) =>
  bar ? [...bar.querySelectorAll<HTMLElement>(':scope > button, :scope > .h-px')] : []
// By label: an icon's element may be a new one once the groups change.
const itemKey = (el: HTMLElement) => el.getAttribute('aria-label') ?? ''
const itemPlaces = () => new Map(barItems(appBar()).map((el) => [itemKey(el), el.offsetTop]))

// The icons fall into place, the lowest first and each next one on top of it.
// Those that were on the bar already (`before`) only go down to make room.
function dropIcons(before: Map<string, number>, play: Play, delay: number) {
  const bar = appBar()
  const items = barItems(bar)
  if (!bar || items.length === 0) return
  const icons: HTMLElement[] = items.filter((el) => el.matches('button'))
  const step = Math.min(50, 300 / icons.length)
  let end = 0
  for (const el of items) {
    const was = before.get(itemKey(el))
    if (was === el.offsetTop) continue
    if (was === undefined && !icons.includes(el)) {
      play(el, [{ opacity: 0 }, { opacity: 1 }], 200, delay + 350)
      continue
    }
    const from = was === undefined ? -(el.offsetTop + el.offsetHeight) : was - el.offsetTop
    const at = (y: number, easing = 'linear') => ({ transform: `translateY(${y}px)`, easing })
    const above = items.slice(items.indexOf(el) + 1).filter((other) => icons.includes(other)).length
    const duration = was === undefined ? 380 : 300
    const start = delay + above * step
    play(el, [at(from, DOWN), { ...at(0, UP), offset: 0.62 }, { ...at(-5, DOWN), offset: 0.8 }, at(0)], duration, start, 'linear')
    end = Math.max(end, start + duration)
  }
  // They come from behind the title bar. Cut off at the top only, for tooltips.
  const clip = { clipPath: 'inset(0 -100vw -100vh -100vw)' }
  if (end) play(bar, [clip, clip], end)
}

function createPlayer(lead = 0) {
  const animations: Animation[] = []
  const play: Play = (el, frames, duration, delay = 0, easing = OUT) => {
    animations.push(el.animate(frames, { duration, delay: lead + delay, easing, fill: 'both' }))
  }
  return {
    play,
    finished: () => Promise.allSettled(animations.map((animation) => animation.finished)),
    pause: () => animations.forEach((animation) => animation.pause()),
    cancel: () => animations.forEach((animation) => animation.cancel()),
  }
}

// `home` is the panel as it is on screen now. Returns a function that ends it early.
export function playProjectOpen(home: HTMLElement, root: string, onDone: () => void): () => void {
  const from = home.getBoundingClientRect()
  const page = home.parentElement!
  const html = document.documentElement
  const layers = createLayers()
  const player = createPlayer()

  const cover = layers.backdrop(page.getBoundingClientRect())
  const outline = layers.add('z-40 rounded-md border border-border', from)
  outline.style.opacity = '0'
  const fill = getComputedStyle(home).backgroundColor
  // Copied with the page around it, whose size its own sizes depend on.
  const copy = layers.add('z-40', page.getBoundingClientRect())
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  copy.append(page.cloneNode(true))
  copy.querySelector('[data-editor-home]')?.removeAttribute('data-editor-home')
  html.setAttribute(PROJECT_OPENING_ATTR, '')

  // The new icons are on the bar long before the project is laid out: until
  // then they wait where they drop from.
  const before = itemPlaces()
  let waitingIcons = createPlayer()
  const barWatcher = new MutationObserver(() => {
    waitingIcons.cancel()
    waitingIcons = createPlayer()
    dropIcons(before, waitingIcons.play, 0)
    waitingIcons.pause()
  })
  const bar = appBar()
  if (bar) barWatcher.observe(bar, { childList: true })
  const releaseIcons = () => {
    barWatcher.disconnect()
    waitingIcons.cancel()
  }

  let ended = false
  const end = () => {
    if (ended) return
    ended = true
    stopWaiting()
    clearTimeout(timeout)
    stopWatching()
    releaseIcons()
    html.removeAttribute(PROJECT_OPENING_ATTR)
    player.cancel()
    layers.remove()
    onDone()
  }
  const timeout = setTimeout(end, MAX_WAIT_MS)
  const stopWatching = useFileStore.subscribe((s) => { if (s.projectRoot !== root) end() })
  const stopWaiting = whenLaidOut(root, (center) => {
    clearTimeout(timeout)
    html.removeAttribute(PROJECT_OPENING_ATTR)
    player.play(copy, [{ opacity: 1 }, { opacity: 0 }], 130)
    player.play(outline, [{ opacity: 0 }, { opacity: 1 }], 80)
    player.play(outline, [{ backgroundColor: fill }, { backgroundColor: 'transparent' }], 300, 60)
    unfold(center, outline, from, layers, player.play)
    releaseIcons()
    dropIcons(before, player.play, 30)
    cover.remove()
    void player.finished().then(end)
  })
  return end
}

// vIDE started straight into a project: waits, behind the splash, for it to be
// laid out, then starts unfolding from `from`. The splash fades itself out over
// it. False, with nothing started, if there is no project to unfold (or it
// takes too long).
export async function unfoldFromSplash(from: DOMRect): Promise<boolean> {
  const center = await new Promise<HTMLElement | null>((resolve) => {
    let stopWaiting = () => {}
    let waitingFor: string | null = null
    const finish = (result: HTMLElement | null) => {
      clearTimeout(timeout)
      stopWatching()
      stopWaiting()
      resolve(result)
    }
    const check = () => {
      const { projectRoot, rootResolved } = useFileStore.getState()
      if (!projectRoot && rootResolved) return finish(null)
      if (!projectRoot || projectRoot === waitingFor) return
      stopWaiting()
      waitingFor = projectRoot
      stopWaiting = whenLaidOut(projectRoot, finish)
    }
    const timeout = setTimeout(() => finish(null), MAX_WAIT_MS)
    const stopWatching = useFileStore.subscribe(check)
    check()
  })
  if (!center) return false

  const layers = createLayers()
  const player = createPlayer(SPLASH_LEAD_MS)
  // Runs on after the splash, and its own cover, are gone.
  const uncover = useNativeViewCoverStore.getState().cover()
  const outline = layers.addOnTop('rounded-md border border-border', from)
  player.play(outline, [{ opacity: 0 }, { opacity: 1 }], 140, -SPLASH_LEAD_MS)
  unfold(center, outline, from, layers, player.play)
  // A little later, or the splash would still hide the first ones.
  dropIcons(new Map(), player.play, 100)
  void player.finished().then(() => {
    player.cancel()
    layers.remove()
    uncover()
  })
  return true
}
