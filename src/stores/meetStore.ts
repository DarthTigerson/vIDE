import { create } from 'zustand'
import type { MeetTab } from '@/types/api'
import { MEET_UNGROUPED } from '@/components/Settings/paths'
import { MAX_TILES } from '@/lib/meetLayout'
import type { MeetMode } from '@/lib/meetLayout'

// The Meet (VIDE-180): sub-agents' offscreen browser pages as view-only tiles,
// one Meet per main session. This store owns everything the main process
// pushes (tab list, frames, activity) and the one window-wide `meetWatch`.

// Frame rates asked of main. meetWatch takes a single rate for every watched
// tab, so Pin (a big page next to small ones) settles on 15 rather than
// streaming the small ones at 30.
export const GRID_FPS = 10
export const SINGLE_FPS = 30
export const PIN_FPS = 15

// How long the ring at the click point stays visible.
export const RING_MS = 2000

export interface TileActivity {
  action: string
  detail: string
  point?: { x: number; y: number }
  at: number
}

export interface MeetView {
  mode: MeetMode
  // The big tile in One page / Pin; null means the first tab.
  current: string | null
}

const DEFAULT_VIEW: MeetView = { mode: 'grid', current: null }

export function groupOf(tab: MeetTab): string {
  return tab.mainSessionId || MEET_UNGROUPED
}

// A Meet's tiles in the order the pages opened, at most six.
export function tabsOfGroup(tabs: MeetTab[], id: string): MeetTab[] {
  return tabs.filter((t) => groupOf(t) === id).slice(0, MAX_TILES)
}

export function groupIds(tabs: MeetTab[]): string[] {
  return [...new Set(tabs.map(groupOf))]
}

// The index of the big tile; falls back to the first when it has gone.
export function currentIndex(view: MeetView, tiles: MeetTab[]): number {
  const i = tiles.findIndex((t) => t.tabId === view.current)
  return i === -1 ? 0 : i
}

interface MeetStore {
  tabs: MeetTab[]
  // Latest frame per tab, as an object URL (revoked when replaced or the tab goes).
  frames: Record<string, string>
  activity: Record<string, TileActivity>
  // Which tab acted most recently, per Meet.
  lastActive: Record<string, string>
  views: Record<string, MeetView>
  // The Meet shown in a browser panel tab, and the one filling the window.
  visibleId: string | null
  expandedId: string | null
  init: () => () => void
  setVisible: (id: string | null) => void
  setExpanded: (id: string | null) => void
  setMode: (id: string, mode: MeetMode) => void
  // Shows a tab in One page, or as the pinned one in Pin; Grid becomes One page.
  select: (id: string, tabId: string) => void
  step: (id: string, delta: number) => void
}

let lastWatch: string | null = null

function revoke(url: string | undefined) {
  if (url) URL.revokeObjectURL(url)
}

export const useMeetStore = create<MeetStore>((set, get) => ({
  tabs: [],
  frames: {},
  activity: {},
  lastActive: {},
  views: {},
  visibleId: null,
  expandedId: null,

  init: () => {
    const setTabs = (tabs: MeetTab[]) => {
      const ids = new Set(tabs.map((t) => t.tabId))
      const groups = new Set(groupIds(tabs))
      set((s) => {
        const frames = { ...s.frames }
        const activity = { ...s.activity }
        for (const id of Object.keys(frames)) {
          if (ids.has(id)) continue
          revoke(frames[id])
          delete frames[id]
        }
        for (const id of Object.keys(activity)) if (!ids.has(id)) delete activity[id]
        const keep = <T>(rec: Record<string, T>) => Object.fromEntries(Object.entries(rec).filter(([id]) => groups.has(id)))
        return {
          tabs,
          frames,
          activity,
          lastActive: keep(s.lastActive),
          views: keep(s.views),
          expandedId: s.expandedId && groups.has(s.expandedId) ? s.expandedId : null,
        }
      })
    }
    void window.api.meetList().then((tabs) => {
      // A push that raced the first list is newer.
      if (get().tabs.length === 0) setTabs(tabs)
    }).catch(() => {})
    const offTabs = window.api.onMeetTabs(setTabs)
    const offFrame = window.api.onMeetFrame((frame) => {
      if (!get().tabs.some((t) => t.tabId === frame.tabId)) return
      const url = URL.createObjectURL(new Blob([frame.jpeg as BlobPart], { type: 'image/jpeg' }))
      const previous = get().frames[frame.tabId]
      set((s) => ({ frames: { ...s.frames, [frame.tabId]: url } }))
      revoke(previous)
    })
    const offActivity = window.api.onMeetActivity((a) => {
      const tab = get().tabs.find((t) => t.tabId === a.tabId)
      if (!tab) return
      set((s) => ({
        activity: { ...s.activity, [a.tabId]: { action: a.action, detail: a.detail, point: a.point, at: Date.now() } },
        lastActive: { ...s.lastActive, [groupOf(tab)]: a.tabId },
      }))
    })
    const offWatch = useMeetStore.subscribe((s, prev) => {
      if (s.tabs !== prev.tabs || s.views !== prev.views || s.visibleId !== prev.visibleId || s.expandedId !== prev.expandedId) syncWatch()
    })
    syncWatch()
    return () => {
      offTabs()
      offFrame()
      offActivity()
      offWatch()
    }
  },

  setVisible: (id) => set({ visibleId: id }),
  setExpanded: (id) => set({ expandedId: id }),

  setMode: (id, mode) =>
    set((s) => ({ views: { ...s.views, [id]: { ...(s.views[id] ?? DEFAULT_VIEW), mode } } })),

  select: (id, tabId) =>
    set((s) => {
      const view = s.views[id] ?? DEFAULT_VIEW
      return { views: { ...s.views, [id]: { mode: view.mode === 'grid' ? 'single' : view.mode, current: tabId } } }
    }),

  step: (id, delta) => {
    const tiles = tabsOfGroup(get().tabs, id)
    if (tiles.length < 2) return
    const view = get().views[id] ?? DEFAULT_VIEW
    const next = tiles[(currentIndex(view, tiles) + delta + tiles.length) % tiles.length]
    set((s) => ({ views: { ...s.views, [id]: { ...view, current: next.tabId } } }))
  },
}))

// Tells main which pages are on screen, and how fast to send them. Only the
// Meet being looked at watches; with none visible nothing streams.
function syncWatch() {
  const s = useMeetStore.getState()
  const id = s.expandedId ?? s.visibleId
  const tiles = id ? tabsOfGroup(s.tabs, id) : []
  let ids: string[] = []
  let fps = 1
  if (id && tiles.length > 0) {
    const view = s.views[id] ?? DEFAULT_VIEW
    if (view.mode === 'grid' || tiles.length === 1) {
      ids = tiles.map((t) => t.tabId)
      fps = tiles.length === 1 ? SINGLE_FPS : GRID_FPS
    } else if (view.mode === 'single') {
      ids = [tiles[currentIndex(view, tiles)].tabId]
      fps = SINGLE_FPS
    } else {
      ids = tiles.map((t) => t.tabId)
      fps = PIN_FPS
    }
  }
  const key = `${fps}|${ids.join(',')}`
  if (key === lastWatch) return
  lastWatch = key
  void window.api.meetWatch(ids, fps)
}

// Tests start each case with no memory of the last call.
export function resetMeetWatchForTests() {
  lastWatch = null
}
