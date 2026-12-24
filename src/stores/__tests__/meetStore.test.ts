import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { MeetActivity, MeetFrame, MeetTab } from '@/types/api'

vi.hoisted(() => {
  const data = new Map<string, string>()
  ;(globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  }
})

import { useMeetStore, groupOf, tabsOfGroup, resetMeetWatchForTests, viewMode, GRID_FPS, SINGLE_FPS, PIN_FPS } from '../meetStore'
import { useEditorStore } from '../editorStore'
import { startMeetTabSync } from '@/lib/meetTabs'
import { buildMeetPath } from '@/components/Settings/paths'

function tab(tabId: string, mainSessionId = 'main', extra: Partial<MeetTab> = {}): MeetTab {
  return { tabId, mainSessionId, ownerInstanceId: '', label: tabId, url: `https://x/${tabId}`, title: tabId, held: false, ...extra }
}

let pushTabs: (tabs: MeetTab[]) => void
let pushFrame: (f: MeetFrame) => void
let pushActivity: (a: MeetActivity) => void
const meetWatch = vi.fn()
const meetSetHeld = vi.fn()
let revoked: string[]
let created = 0

function frame(tabId: string): MeetFrame {
  return { tabId, jpeg: new Uint8Array([1, 2, 3]), width: 1280, height: 800 }
}

beforeEach(() => {
  revoked = []
  created = 0
  meetWatch.mockClear()
  resetMeetWatchForTests()
  vi.stubGlobal('URL', Object.assign(URL, {
    createObjectURL: () => `blob:${++created}`,
    revokeObjectURL: (u: string) => void revoked.push(u),
  }))
  ;(globalThis as { window?: unknown }).window = {
    api: {
      meetList: vi.fn().mockResolvedValue([]),
      meetWatch,
      meetSetHeld,
      onMeetTabs: (cb: (tabs: MeetTab[]) => void) => { pushTabs = cb; return () => {} },
      onMeetFrame: (cb: (f: MeetFrame) => void) => { pushFrame = cb; return () => {} },
      onMeetActivity: (cb: (a: MeetActivity) => void) => { pushActivity = cb; return () => {} },
    },
  }
  useMeetStore.setState({ tabs: [], frames: {}, activity: {}, lastActive: {}, views: {}, visibleId: null, expandedId: null })
  useEditorStore.setState({
    tabs: [], activeTabPath: null, layout: { type: 'pane', id: 'pane-1' }, activePaneId: 'pane-1',
    paneTabs: { 'pane-1': null }, paneTabLists: { 'pane-1': [] }, closedTabs: [],
  })
})

afterEach(() => vi.unstubAllGlobals())

describe('meetStore', () => {
  it('groups tabs by main session, six at most, ungrouped under their own key', () => {
    const tabs = [tab('a', 'm1'), tab('b', 'm2'), tab('c', ''), ...'defgh'.split('').map((id) => tab(id, 'm1'))]
    expect(groupOf(tabs[2])).toBe('ungrouped')
    expect(tabsOfGroup(tabs, 'm1')).toHaveLength(6)
    expect(tabsOfGroup(tabs, 'm2').map((t) => t.tabId)).toEqual(['b'])
  })

  it('keeps the latest frame as an object URL and revokes the one it replaces', () => {
    const stop = useMeetStore.getState().init()
    pushTabs([tab('a')])
    pushFrame(frame('a'))
    expect(useMeetStore.getState().frames.a).toBe('blob:1')
    pushFrame(frame('a'))
    expect(useMeetStore.getState().frames.a).toBe('blob:2')
    expect(revoked).toEqual(['blob:1'])
    stop()
  })

  it('revokes a frame when its tab goes and ignores frames of unknown tabs', () => {
    const stop = useMeetStore.getState().init()
    pushTabs([tab('a'), tab('b')])
    pushFrame(frame('a'))
    pushFrame(frame('nope'))
    expect(created).toBe(1)
    pushTabs([tab('b')])
    expect(revoked).toEqual(['blob:1'])
    expect(useMeetStore.getState().frames).toEqual({})
    stop()
  })

  it('records the last action per tab and which tab acted most recently in its Meet', () => {
    const stop = useMeetStore.getState().init()
    pushTabs([tab('a'), tab('b'), tab('c', 'other')])
    pushActivity({ tabId: 'a', action: 'Clicking', detail: '"Go"', point: { x: 1, y: 2 } })
    pushActivity({ tabId: 'c', action: 'Typing', detail: 'x' })
    pushActivity({ tabId: 'b', action: 'Scrolling', detail: 'down' })
    const s = useMeetStore.getState()
    expect(s.activity.a).toMatchObject({ action: 'Clicking', point: { x: 1, y: 2 } })
    expect(s.lastActive).toEqual({ main: 'b', other: 'c' })
    stop()
  })

  it('select turns Grid into One page and keeps Pin; step wraps', () => {
    const stop = useMeetStore.getState().init()
    pushTabs([tab('a'), tab('b'), tab('c')])
    const { select, setMode, step } = useMeetStore.getState()
    select('main', 'b')
    expect(useMeetStore.getState().views.main).toEqual({ mode: 'single', current: 'b', chosen: true })
    setMode('main', 'pin')
    select('main', 'c')
    expect(useMeetStore.getState().views.main).toEqual({ mode: 'pin', current: 'c', chosen: true })
    step('main', 1)
    expect(useMeetStore.getState().views.main.current).toBe('a')
    stop()
  })
})

describe('meetStore view follows the pages until the user picks one', () => {
  const mode = () => viewMode(useMeetStore.getState().views.main ?? { mode: 'grid', current: null }, tabsOfGroup(useMeetStore.getState().tabs, 'main').length)

  it('shows one page as Pin and goes to Grid with the second', () => {
    const stop = useMeetStore.getState().init()
    pushTabs([tab('a')])
    expect(mode()).toBe('pin')
    pushTabs([tab('a'), tab('b')])
    expect(mode()).toBe('grid')
    stop()
  })

  it('keeps a mode the user picked as pages come and go', () => {
    const stop = useMeetStore.getState().init()
    pushTabs([tab('a'), tab('b')])
    useMeetStore.getState().setMode('main', 'pin')
    pushTabs([tab('a'), tab('b'), tab('c')])
    expect(mode()).toBe('pin')
    stop()
  })

  it('forgets the choice once down to one page, so the next batch starts fresh', () => {
    const stop = useMeetStore.getState().init()
    pushTabs([tab('a'), tab('b')])
    useMeetStore.getState().setMode('main', 'single')
    pushTabs([tab('a')])
    pushTabs([tab('a'), tab('c')])
    expect(mode()).toBe('grid')
    stop()
  })
})

describe('meetStore setHeld', () => {
  it('Take control makes the page the big one (Grid becomes Pin) and tells main; Give back only tells main', () => {
    const stop = useMeetStore.getState().init()
    pushTabs([tab('a'), tab('b')])
    useMeetStore.getState().setHeld('main', 'b', true)
    expect(useMeetStore.getState().views.main).toEqual({ mode: 'pin', current: 'b', chosen: true })
    expect(meetSetHeld).toHaveBeenLastCalledWith('b', true)
    useMeetStore.getState().setHeld('main', 'b', false)
    expect(meetSetHeld).toHaveBeenLastCalledWith('b', false)
    expect(useMeetStore.getState().views.main).toEqual({ mode: 'pin', current: 'b', chosen: true })
    stop()
  })

  it('streams every frame while the user is in control', () => {
    const stop = useMeetStore.getState().init()
    useMeetStore.getState().setVisible('main')
    pushTabs([tab('a'), tab('b', 'main', { held: true })])
    expect(meetWatch).toHaveBeenLastCalledWith(['a', 'b'], SINGLE_FPS)
    stop()
  })
})

describe('meetWatch', () => {
  it('watches nothing until a Meet is visible, then its tiles at the rate of its view', () => {
    const stop = useMeetStore.getState().init()
    expect(meetWatch).toHaveBeenLastCalledWith([], 1)
    pushTabs([tab('a'), tab('b')])
    expect(meetWatch).toHaveBeenCalledTimes(1)
    useMeetStore.getState().setVisible('main')
    expect(meetWatch).toHaveBeenLastCalledWith(['a', 'b'], GRID_FPS)
    useMeetStore.getState().select('main', 'b')
    expect(meetWatch).toHaveBeenLastCalledWith(['b'], SINGLE_FPS)
    useMeetStore.getState().setMode('main', 'pin')
    expect(meetWatch).toHaveBeenLastCalledWith(['a', 'b'], PIN_FPS)
    useMeetStore.getState().setVisible(null)
    expect(meetWatch).toHaveBeenLastCalledWith([], 1)
    stop()
  })

  it('does not repeat an identical call and prefers the expanded Meet', () => {
    const stop = useMeetStore.getState().init()
    pushTabs([tab('a', 'm1'), tab('b', 'm2')])
    useMeetStore.getState().setVisible('m1')
    const calls = meetWatch.mock.calls.length
    pushTabs([tab('a', 'm1', { title: 'new' }), tab('b', 'm2')])
    expect(meetWatch).toHaveBeenCalledTimes(calls)
    useMeetStore.getState().setExpanded('m2')
    expect(meetWatch).toHaveBeenLastCalledWith(['b'], SINGLE_FPS)
    stop()
  })
})

describe('Meet tabs', () => {
  it('opens and switches to a Meet tab for a group\'s first page, and closes it with the last', () => {
    useEditorStore.getState().openTab({ path: '/a.ts', content: '', dirty: false })
    const stopStore = useMeetStore.getState().init()
    const stop = startMeetTabSync()
    pushTabs([tab('a', 'm1')])
    const e = useEditorStore.getState()
    expect(e.paneTabLists['pane-1']).toEqual(['/a.ts', buildMeetPath('m1')])
    expect(e.activeTabPath).toBe(buildMeetPath('m1'))
    // a second page of the same Meet adds no second tab and takes no focus
    useEditorStore.getState().openTab({ path: '/a.ts', content: '', dirty: false })
    pushTabs([tab('a', 'm1'), tab('b', 'm1')])
    expect(useEditorStore.getState().tabs.filter((t) => t.path === buildMeetPath('m1'))).toHaveLength(1)
    expect(useEditorStore.getState().activeTabPath).toBe('/a.ts')
    pushTabs([])
    expect(useEditorStore.getState().tabs.map((t) => t.path)).toEqual(['/a.ts'])
    stop()
    stopStore()
  })

  it('a Meet the user closed comes back only for a new page', () => {
    const stopStore = useMeetStore.getState().init()
    const stop = startMeetTabSync()
    pushTabs([tab('a', 'm1')])
    useEditorStore.getState().closeTabEverywhere(buildMeetPath('m1'))
    pushTabs([tab('a', 'm1', { url: 'https://moved' })])
    expect(useEditorStore.getState().tabs).toHaveLength(0)
    pushTabs([tab('a', 'm1'), tab('b', 'm1')])
    expect(useEditorStore.getState().tabs.map((t) => t.path)).toEqual([buildMeetPath('m1')])
    stop()
    stopStore()
  })

  it('tells the store which Meet is the active tab of a window', () => {
    useEditorStore.getState().openTab({ path: '/a.ts', content: '', dirty: false })
    const stopStore = useMeetStore.getState().init()
    const stop = startMeetTabSync()
    // Opening switches to the Meet, so it is the visible one.
    pushTabs([tab('a', 'm1')])
    expect(useMeetStore.getState().visibleId).toBe('m1')
    useEditorStore.getState().openTab({ path: '/a.ts', content: '', dirty: false })
    expect(useMeetStore.getState().visibleId).toBeNull()
    useEditorStore.getState().openTab({ path: buildMeetPath('m1'), content: '', dirty: false })
    expect(useMeetStore.getState().visibleId).toBe('m1')
    stop()
    stopStore()
  })
})
