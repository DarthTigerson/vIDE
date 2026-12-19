// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { playProjectOpen, unfoldFromSplash } from '../projectOpenTransition'
import { useEditorSessionStore } from '../editorSession'
import { useNativeViewCoverStore } from '../nativeViewCover'
import { useFileStore } from '@/stores/fileStore'
import { useEditorStore } from '@/stores/editorStore'

const ROOT = '/repo'
let animated: { el: Element; frames: Keyframe[]; finish: () => void }[]
let paused: number
let widths: Record<string, number>
// jsdom has no DOMRect
class Rect { constructor(public left: number, public top: number, public width: number, public height: number) {} }
vi.stubGlobal('DOMRect', Rect)

beforeEach(() => {
  vi.useFakeTimers()
  animated = []
  paused = 0
  widths = { sidebar: 200, center: 600, chat: 300 }
  document.body.innerHTML = `
    <div id="before"><div data-editor-home>No project open</div></div>
    <div id="main-layout">
      <div id="sidebar"><div class="bg-sidebar"></div></div>
      <div id="center"><div data-editor-home><ul><li></li><li></li></ul></div></div>
      <div id="chat"><div class="bg-bg"></div></div>
    </div>`
  Element.prototype.animate = vi.fn(function (this: Element, frames: Keyframe[]) {
    let finish = () => {}
    const finished = new Promise<void>((resolve) => { finish = resolve })
    animated.push({ el: this, frames, finish })
    return { finished, cancel: vi.fn(), pause: () => { paused++ } }
  }) as never
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const left = this.id === 'center' ? widths.sidebar : this.id === 'chat' ? widths.sidebar + widths.center : 0
    const width = widths[this.id] ?? 100
    return { left, top: 0, width, height: 400, right: left + width, bottom: 400 } as DOMRect
  }
  useEditorStore.getState().resetForNewProject()
  useEditorSessionStore.setState({ restoredRoot: null })
  useFileStore.setState({ projectRoot: ROOT })
})
afterEach(() => { vi.useRealTimers() })

const start = (done = vi.fn()) => {
  playProjectOpen(document.querySelector<HTMLElement>('#before [data-editor-home]')!, ROOT, done)
  return done
}
const loading = () => document.documentElement.hasAttribute('data-project-opening')
const unfolded = () => animated.filter((a) => a.frames.some((f) => 'clipPath' in f)).map((a) => a.el.parentElement!.id)

describe('playProjectOpen', () => {
  it('keeps the old panel up until the project has its tabs back, then unfolds both sides', async () => {
    const done = start()
    vi.advanceTimersByTime(300)
    expect(loading()).toBe(true)
    expect(animated).toHaveLength(0)
    expect(document.body.lastElementChild!.textContent).toContain('No project open')
    expect(document.querySelectorAll('body > .fixed.bg-panel')).toHaveLength(1)

    useEditorSessionStore.setState({ restoredRoot: ROOT })
    vi.advanceTimersByTime(100)
    expect(loading()).toBe(false)
    expect(unfolded()).toEqual(['sidebar', 'chat'])

    animated.forEach((a) => a.finish())
    await vi.waitFor(() => expect(done).toHaveBeenCalledOnce())
    expect(document.querySelectorAll('body > .fixed')).toHaveLength(0)
  })

  it('leaves out a side panel that was closed', () => {
    widths.sidebar = 0
    useEditorSessionStore.setState({ restoredRoot: ROOT })
    start()
    vi.advanceTimersByTime(100)
    expect(unfolded()).toEqual(['chat'])
  })

  it('shows the project anyway when loading never settles, or another project takes over', () => {
    const slow = start()
    vi.advanceTimersByTime(2600)
    expect(slow).toHaveBeenCalledOnce()
    expect(loading()).toBe(false)

    const replaced = start()
    useFileStore.setState({ projectRoot: '/other' })
    expect(replaced).toHaveBeenCalledOnce()
    expect(loading()).toBe(false)
  })
})

describe('the app bar icons', () => {
  const icon = (label: string, top: number) => {
    const el = document.createElement('button')
    el.setAttribute('aria-label', label)
    Object.defineProperties(el, { offsetTop: { value: top, configurable: true }, offsetHeight: { value: 48 } })
    return el
  }
  const bar = () => document.querySelector('[data-app-bar] .bg-sidebar')!
  const drops = () => animated.filter((a) => a.el.matches('button')).map((a) => [a.el.getAttribute('aria-label'), a.frames[0].transform])

  beforeEach(() => {
    document.body.insertAdjacentHTML('beforeend', '<div data-app-bar><div class="bg-sidebar"><div><button aria-label="Settings"></button></div></div></div>')
    bar().prepend(icon('Store', 4))
  })

  it('wait above the bar until the project is laid out, then drop while the others make room', async () => {
    start()
    bar().replaceChildren(icon('Site Tree', 4), icon('Store', 52))
    await vi.advanceTimersByTimeAsync(50)
    const expected = [['Site Tree', 'translateY(-52px)'], ['Store', 'translateY(-48px)']]
    expect(drops()).toEqual(expected)
    expect(paused).toBe(3) // and the bar's clip

    animated = []
    useEditorSessionStore.setState({ restoredRoot: ROOT })
    await vi.advanceTimersByTimeAsync(100)
    expect(drops()).toEqual(expected)
    expect(paused).toBe(3)
  })

  it('all drop when vIDE starts into a project, but not the group at the bottom', async () => {
    useEditorSessionStore.setState({ restoredRoot: ROOT })
    void unfoldFromSplash(new DOMRect(400, 200, 310, 156))
    await vi.advanceTimersByTimeAsync(100)
    expect(drops()).toEqual([['Store', 'translateY(-52px)']])
    animated.forEach((a) => a.finish())
    await vi.advanceTimersByTimeAsync(10)
  })
})

it('unfolds the terminal locked to the bottom with the side panels', async () => {
  document.querySelector('#center')!.insertAdjacentHTML('beforeend', '<div id="bottom-terminal"><div class="bg-bg"></div></div>')
  start()
  useEditorSessionStore.setState({ restoredRoot: ROOT })
  await vi.advanceTimersByTimeAsync(100)
  expect(unfolded()).toEqual(['sidebar', 'chat', 'bottom-terminal'])
})

describe('unfoldFromSplash', () => {
  const from = () => new DOMRect(400, 200, 310, 156)

  it('starts once the project is laid out, from the rectangle it is given', async () => {
    useFileStore.setState({ projectRoot: null, rootResolved: false })
    const started = unfoldFromSplash(from())
    useFileStore.setState({ projectRoot: ROOT })
    await vi.advanceTimersByTimeAsync(200)
    expect(animated).toHaveLength(0)

    useEditorSessionStore.setState({ restoredRoot: ROOT })
    await vi.advanceTimersByTimeAsync(100)
    expect(await started).toBe(true)
    expect(unfolded()).toEqual(['sidebar', 'chat'])
    expect(useNativeViewCoverStore.getState().required).toBe(1)
    expect(animated.some((a) => a.frames[0].left === '400px' && a.frames[1].width === '600px')).toBe(true)

    animated.forEach((a) => a.finish())
    await vi.advanceTimersByTimeAsync(0)
    expect(document.querySelectorAll('body > .fixed')).toHaveLength(0)
    expect(useNativeViewCoverStore.getState().required).toBe(0)
  })

  it('leaves it to the splash when there is no project, or it never settles', async () => {
    useFileStore.setState({ projectRoot: null, rootResolved: true })
    expect(await unfoldFromSplash(from())).toBe(false)

    useFileStore.setState({ projectRoot: ROOT })
    const slow = unfoldFromSplash(from())
    await vi.advanceTimersByTimeAsync(2600)
    expect(await slow).toBe(false)
    expect(animated).toHaveLength(0)
  })
})
