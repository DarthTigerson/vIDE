import { useEditorStore, collectPaneIds } from '@/stores/editorStore'
import { useMeetStore, groupOf } from '@/stores/meetStore'
import { buildMeetPath, getMeetId, isMeetTab } from '@/components/Settings/paths'

// Keeps the editor's Meet tabs in step with the agents' pages (VIDE-180): one
// tab per main session, added when its first page appears, removed when its
// last one goes, and told which Meet is on screen so only that one streams.

// Adds the tab to the active window without selecting it: the user is busy
// with something else, and a page appearing under them would be a surprise.
// An empty window has nothing to interrupt, so the tab is selected there.
function openInBackground(path: string) {
  const state = useEditorStore.getState()
  if (state.tabs.some((t) => t.path === path)) return
  const paneId = collectPaneIds(state.layout).includes(state.activePaneId) ? state.activePaneId : collectPaneIds(state.layout)[0]
  if (!paneId) return
  const list = state.paneTabLists[paneId] ?? []
  const empty = !state.paneTabs[paneId]
  useEditorStore.setState({
    tabs: [...state.tabs, { path, content: '', dirty: false }],
    paneTabLists: { ...state.paneTabLists, [paneId]: [...list, path] },
    ...(empty ? { paneTabs: { ...state.paneTabs, [paneId]: path }, ...(state.activePaneId === paneId ? { activeTabPath: path } : {}) } : {}),
  })
}

// Shows a Meet in the active window (palette command).
export function showMeet(sessionId: string) {
  useEditorStore.getState().openTab({ path: buildMeetPath(sessionId), content: '', dirty: false })
}

// The Meet tabs showing in some window right now.
function visibleMeetId(): string | null {
  const { paneTabs } = useEditorStore.getState()
  const path = Object.values(paneTabs).find((p) => !!p && isMeetTab(p))
  return path ? getMeetId(path) : null
}

export function startMeetTabSync(): () => void {
  // Page ids each Meet had at the last change; a Meet the user closed comes
  // back only for a page that was not in here.
  let known = new Map<string, Set<string>>()

  const syncTabs = () => {
    const { tabs } = useMeetStore.getState()
    const next = new Map<string, Set<string>>()
    for (const tab of tabs) {
      const id = groupOf(tab)
      next.set(id, (next.get(id) ?? new Set()).add(tab.tabId))
    }
    for (const [id, pages] of next) {
      const before = known.get(id)
      if (!before || [...pages].some((p) => !before.has(p))) openInBackground(buildMeetPath(id))
    }
    for (const id of known.keys()) {
      if (!next.has(id)) useEditorStore.getState().closeTabEverywhere(buildMeetPath(id))
    }
    known = next
    // A Meet tab left over (restored session) with no pages behind it.
    for (const t of useEditorStore.getState().tabs) {
      if (isMeetTab(t.path) && !next.has(getMeetId(t.path))) useEditorStore.getState().closeTabEverywhere(t.path)
    }
  }
  const syncVisible = () => useMeetStore.getState().setVisible(visibleMeetId())

  const offMeet = useMeetStore.subscribe((s, prev) => {
    if (s.tabs !== prev.tabs) syncTabs()
  })
  const offEditor = useEditorStore.subscribe((s, prev) => {
    if (s.paneTabs !== prev.paneTabs) syncVisible()
  })
  syncTabs()
  syncVisible()
  return () => {
    offMeet()
    offEditor()
  }
}

