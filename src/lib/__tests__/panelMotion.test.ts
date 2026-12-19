// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { moveSidePanel, PANEL_MS, resizeBar, slideBottomPanel } from '../panelMotion'
import { useBottomTerminalStore } from '@/stores/bottomTerminalStore'
import { useEditorStore } from '@/stores/editorStore'
import { buildTerminalPath } from '@/components/Settings/paths'
import { PROJECT_OPENING_ATTR } from '../projectOpenTransition'

// Window 1000 wide: sidebar (300) | editor | chat (200)
let size: { sidebar: number; chat: number }
let reduced: boolean
let progress: number
let animated: { el: Element; frames: Keyframe[]; cancel: ReturnType<typeof vi.fn> }[]
const set = (id: 'sidebar' | 'chat', width: number) => vi.fn(() => { size[id] = width })
const surface = (id: string) => document.querySelector<HTMLElement>(`#${id} .surface`)!
const moves = (id: string) => animated.filter((a) => a.el === surface(id)).at(-1)?.frames

beforeEach(() => {
  vi.useFakeTimers()
  size = { sidebar: 0, chat: 0 }
  reduced = false
  progress = 0
  animated = []
  document.body.innerHTML = `
    <div id="sidebar"><div class="surface bg-sidebar"></div></div>
    <div id="center"><div id="editor"><div class="surface bg-panel"></div></div></div>
    <div id="chat"><div class="surface bg-bg"></div></div>`
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const id = this.closest('[id]')?.id
    const [left, width] = id === 'sidebar' ? [0, size.sidebar]
      : id === 'chat' ? [1000 - size.chat, size.chat]
      : [size.sidebar, 1000 - size.sidebar - size.chat]
    return { left, top: 0, width, height: 500 } as DOMRect
  }
  Element.prototype.animate = function (this: Element, frames: Keyframe[]) {
    const animation = { el: this, frames, cancel: vi.fn(), effect: { getComputedTiming: () => ({ progress }) } }
    animated.push(animation)
    return animation as unknown as Animation
  } as typeof Element.prototype.animate
})

afterEach(() => {
  vi.runAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute(PROJECT_OPENING_ATTR)
  delete (Element.prototype as Partial<Element>).animate
})

describe('moveSidePanel', () => {
  it('opens the layout at once, and holds the editor at its old width while pushing it', () => {
    const open = set('sidebar', 300)
    moveSidePanel('sidebar', true, open)
    expect(open).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(20)
    expect(moves('sidebar')!.map((f) => f.transform)).toEqual(['translateX(-300px)', 'translateX(0px)'])
    expect(moves('editor')!.map((f) => f.transform)).toEqual(['translateX(0px)', 'translateX(300px)'])
    expect(surface('editor').style.width).toBe('1000px')

    vi.advanceTimersByTime(PANEL_MS)
    expect(surface('editor').style.cssText).toBe('')
    expect(animated.every((a) => a.cancel.mock.calls.length > 0)).toBe(true)
  })

  it('closes the layout at once, and holds the panel at its width while it leaves', () => {
    size.sidebar = 300
    moveSidePanel('sidebar', false, set('sidebar', 0))
    expect(size.sidebar).toBe(0)
    vi.advanceTimersByTime(20)
    expect(surface('sidebar').style.width).toBe('300px')
    expect(moves('editor')!.map((f) => f.transform)).toEqual(['translateX(300px)', 'translateX(0px)'])
    vi.advanceTimersByTime(PANEL_MS)
    expect(surface('sidebar').style.cssText).toBe('')
  })

  it('does not move the text for a panel on the right', () => {
    moveSidePanel('chat', true, set('chat', 200))
    vi.advanceTimersByTime(20)
    expect(moves('chat')!.map((f) => f.transform)).toEqual(['translateX(200px)', 'translateX(0px)'])
    expect(moves('editor')).toEqual([{ clipPath: 'inset(0px 0px 0px 0px)' }, { clipPath: 'inset(0px 200px 0px 0px)' }])
  })

  it('does not move the background picture of an empty editor', () => {
    surface('editor').innerHTML = '<div data-editor-home></div>'
    moveSidePanel('sidebar', true, set('sidebar', 300))
    vi.advanceTimersByTime(20)
    expect(moves('editor')!.some((f) => f.transform)).toBe(false)
  })

  it('turns around from where it is', () => {
    size.sidebar = 300
    moveSidePanel('sidebar', false, set('sidebar', 0))
    vi.advanceTimersByTime(50)
    progress = 0.4
    moveSidePanel('sidebar', true, set('sidebar', 300))
    vi.advanceTimersByTime(20)
    expect(moves('sidebar')![0].transform).toBe('translateX(-120px)')
    vi.runAllTimers()
    expect(size.sidebar).toBe(300)
    expect(surface('sidebar').style.cssText).toBe('')
  })

  it('closes after the motion beside a browser page, unless opened again', () => {
    surface('editor').innerHTML = '<div data-browser-page></div>'
    size.sidebar = 300
    const close = set('sidebar', 0)
    moveSidePanel('sidebar', false, close)
    vi.advanceTimersByTime(PANEL_MS / 2)
    moveSidePanel('sidebar', true, set('sidebar', 300))
    vi.runAllTimers()
    expect(close).not.toHaveBeenCalled()

    moveSidePanel('sidebar', false, close)
    expect(close).not.toHaveBeenCalled()
    vi.advanceTimersByTime(PANEL_MS)
    expect(close).toHaveBeenCalledOnce()
    expect(moves('editor')).toBeUndefined()
  })

  it('does not move a panel that only changes what it shows', () => {
    size.sidebar = 300
    const open = set('sidebar', 300)
    moveSidePanel('sidebar', true, open)
    vi.runAllTimers()
    expect(open).toHaveBeenCalledOnce()
    expect(animated).toHaveLength(0)
  })

  it.each([
    ['reduced motion', () => { reduced = true }],
    ['a project opening', () => document.documentElement.setAttribute(PROJECT_OPENING_ATTR, '')],
    ['the splash', () => document.body.insertAdjacentHTML('beforeend', '<div class="boot-splash"></div>')],
  ])('just closes with %s', (_name, setUp) => {
    setUp()
    size.sidebar = 300
    moveSidePanel('sidebar', false, set('sidebar', 0))
    vi.runAllTimers()
    expect(size.sidebar).toBe(0)
    expect(animated).toHaveLength(0)
  })
})

describe('resizeBar', () => {
  const bar = () => {
    const el = document.createElement('div')
    el.getBoundingClientRect = () => ({ left: 840, top: 0, width: 160, height: 500 }) as DOMRect
    document.documentElement.style.fontSize = '16px'
    return el
  }

  it('moves the agent panel along without resizing it, and the editor makes room', () => {
    size.chat = 200
    const el = bar()
    const done = vi.fn()
    resizeBar(el, 'right', true, true, done)
    vi.advanceTimersByTime(20)
    expect(animated.find((a) => a.el === el)!.frames.map((f) => f.width)).toEqual(['48px', '160px'])
    expect(moves('chat')!.map((f) => f.transform)).toEqual(['translateX(112px)', 'translateX(0px)'])
    expect(surface('chat').style.width).toBe('200px')
    expect(surface('editor').style.width).toBe('912px')
    vi.advanceTimersByTime(PANEL_MS)
    expect(done).toHaveBeenCalledExactlyOnceWith(true)
    expect(surface('chat').style.cssText + surface('editor').style.cssText).toBe('')
  })

  it('only moves the bar when it floats over the panels', () => {
    size.chat = 200
    const el = bar()
    resizeBar(el, 'right', false, false, vi.fn())
    vi.advanceTimersByTime(20)
    expect(animated.map((a) => a.el)).toEqual([el])
  })

  it('is done at once without motion', () => {
    reduced = true
    const done = vi.fn()
    resizeBar(bar(), 'right', false, true, done)
    expect(done).toHaveBeenCalledExactlyOnceWith(false)
  })
})

describe('slideBottomPanel', () => {
  it('slides a copy out once removed, but not when StrictMode only rehearses it', async () => {
    document.body.insertAdjacentHTML('beforeend', '<div class="isolate"></div>')
    const el = document.createElement('div')
    document.querySelector('#center')!.append(el)
    const cleanup = slideBottomPanel(el)
    vi.advanceTimersByTime(20)
    expect(animated.find((a) => a.el === el)!.frames[0].transform).toBe('translateY(500px)')

    cleanup()
    await Promise.resolve()
    expect(document.querySelector('.isolate')!.children).toHaveLength(0)

    cleanup()
    el.remove()
    await Promise.resolve()
    expect(document.querySelector('.isolate')!.children).toHaveLength(1)
    vi.advanceTimersByTime(PANEL_MS)
    expect(document.querySelector('.isolate')!.children).toHaveLength(0)
  })

  it('sinks from the editor when the terminal filled it, and rises back', async () => {
    useBottomTerminalStore.getState().reset()
    useEditorStore.getState().openTab({ path: buildTerminalPath('t1'), content: '', dirty: false })
    document.body.insertAdjacentHTML('beforeend', '<div class="isolate"></div>')
    const el = document.createElement('div')
    document.querySelector('#center')!.append(el)
    const rect = Element.prototype.getBoundingClientRect
    el.getBoundingClientRect = () => ({ ...rect.call(el), height: 200 }) as DOMRect

    useBottomTerminalStore.getState().setEnabled(true)
    slideBottomPanel(el)() // StrictMode's rehearsal
    await Promise.resolve()
    const cleanup = slideBottomPanel(el)
    vi.advanceTimersByTime(20)
    expect(animated.find((a) => a.el === el)!.frames.map((f) => f.transform)).toEqual(['translateY(0px)', 'translateY(300px)'])
    vi.advanceTimersByTime(PANEL_MS)
    expect(el.style.cssText).toBe('')

    surface('editor').innerHTML = '<div data-editor-home></div>'
    useBottomTerminalStore.getState().setEnabled(false)
    cleanup()
    el.remove()
    await Promise.resolve()
    expect(moves('editor')!.map((f) => f.transform)).toEqual(['translateY(500px)', 'translateY(0px)'])
    expect(document.querySelector('.isolate [data-editor-home]')).not.toBeNull()
    vi.advanceTimersByTime(PANEL_MS)
    expect(document.querySelector('.isolate')!.children).toHaveLength(0)
  })
})
