import { create } from 'zustand'
import { useEditorStore } from './editorStore'
import { useFileStore } from './fileStore'
import { useBrowserStore } from './browserStore'
import { fileBehindTab } from '@/lib/editorSession'
import { getBrowserId, isBrowserTab } from '@/components/Settings/paths'

// What was closed last in each project, newest first, for the empty editor's
// list (EmptyEditorHome). Unlike editorStore's closedTabs (Cmd+Shift+T) it
// survives a restart, so it holds only what can be opened again from scratch:
// files and web pages. Per machine, never synced.

const KEY = 'vide:closedHistory'
const MAX_ITEMS = 300
const MAX_PROJECTS = 30
// The browser tab Claude drives: its pages were never opened by the user.
const CLAUDE_BROWSER_ID = 'claude-controlled'

export type ClosedItem =
  | { kind: 'file'; path: string; closedAt: number }
  | { kind: 'page'; url: string; title: string; closedAt: number }

type History = Record<string, ClosedItem[]>

const idOf = (item: ClosedItem) => (item.kind === 'file' ? item.path : item.url)

function read(): History {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

export const useClosedHistoryStore = create<{
  byProject: History
  record: (root: string, items: ClosedItem[]) => void
}>((set) => ({
  byProject: read(),

  // Read again first: every window shares this one key.
  record: (root, items) => {
    const history = read()
    const ids = new Set(items.map(idOf))
    const list = [...items, ...(history[root] ?? []).filter((item) => !ids.has(idOf(item)))].slice(0, MAX_ITEMS)
    delete history[root]
    const byProject = Object.fromEntries([[root, list], ...Object.entries(history)].slice(0, MAX_PROJECTS))
    try { localStorage.setItem(KEY, JSON.stringify(byProject)) } catch { /* storage full */ }
    set({ byProject })
  },
}))

function closedItem(path: string, closedAt: number): ClosedItem | null {
  const file = fileBehindTab(path)
  if (file) return { kind: 'file', path: file, closedAt }
  if (!isBrowserTab(path) || getBrowserId(path) === CLAUDE_BROWSER_ID || getBrowserId(path).startsWith('agent:')) return null
  // Still there: BrowserTab drops its state when it unmounts, after this.
  const page = useBrowserStore.getState().tabs[getBrowserId(path)]
  return page?.url ? { kind: 'page', url: page.url, title: page.title, closedAt } : null
}

// editorStore's closedTabs only ever grows by tabs the user really closed (not
// ones moved to the bottom terminal or dropped by a project switch).
export function startClosedHistory(): () => void {
  return useEditorStore.subscribe((state, prev) => {
    if (state.closedTabs === prev.closedTabs) return
    const root = useFileStore.getState().projectRoot
    if (!root) return
    const known = new Set(prev.closedTabs)
    const now = Date.now()
    const items = state.closedTabs
      .filter((entry) => !known.has(entry))
      .flatMap((entry) => closedItem(entry.tab.path, now) ?? [])
      .reverse()
    if (items.length > 0) useClosedHistoryStore.getState().record(root, items)
  })
}
