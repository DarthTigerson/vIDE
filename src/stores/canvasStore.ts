import { create } from 'zustand'
import { closeCanvasTabs } from '@/lib/canvasTab'
import type { CanvasListItem } from '@/types/api'

export type CanvasKindFilter = 'all' | 'board' | 'page' | 'deck'
export type CanvasSort = 'recent' | 'title'

const SORT_KEY = 'vide:canvas:panelSort'

function loadSort(): CanvasSort {
  try {
    return localStorage.getItem(SORT_KEY) === 'title' ? 'title' : 'recent'
  } catch {
    return 'recent'
  }
}

interface CanvasStore {
  items: CanvasListItem[]
  loaded: boolean
  query: string
  kind: CanvasKindFilter
  sort: CanvasSort
  load: () => Promise<void>
  setQuery: (query: string) => void
  setKind: (kind: CanvasKindFilter) => void
  setSort: (sort: CanvasSort) => void
  pin: (id: string, pinned: boolean) => Promise<void>
  remove: (id: string) => Promise<void>
}

// Agents write canvases from another process and there is no push event, so
// the panel polls; the list is only replaced when something actually changed.
export const useCanvasStore = create<CanvasStore>((set, get) => ({
  items: [],
  loaded: false,
  query: '',
  kind: 'all',
  sort: loadSort(),
  load: async () => {
    try {
      const items = await window.api.canvasList()
      if (get().loaded && JSON.stringify(items) === JSON.stringify(get().items)) return
      set({ items, loaded: true })
    } catch {
      set({ loaded: true })
    }
  },
  setQuery: (query) => set({ query }),
  setKind: (kind) => set({ kind }),
  setSort: (sort) => {
    try { localStorage.setItem(SORT_KEY, sort) } catch {}
    set({ sort })
  },
  pin: async (id, pinned) => {
    await window.api.canvasPin(id, pinned).catch(() => {})
    await get().load()
  },
  remove: async (id) => {
    await window.api.canvasDelete(id).then(() => closeCanvasTabs(id)).catch(() => {})
    await get().load()
  },
}))

export interface CanvasSections {
  pinned: CanvasListItem[]
  rest: CanvasListItem[]
  // Canvases of the project before any search or kind filter.
  total: number
}

// The project's canvases after the search and kind filter, pinned ones split
// off; each part in the chosen order.
export function selectCanvasSections(
  items: CanvasListItem[],
  projectRoot: string | null,
  query: string,
  kind: CanvasKindFilter,
  sort: CanvasSort,
): CanvasSections {
  const project = projectRoot ? items.filter((c) => c.projectRoot === projectRoot) : []
  const q = query.trim().toLowerCase()
  const shown = project.filter((c) => (kind === 'all' || c.kind === kind) && (!q || c.title.toLowerCase().includes(q)))
  const sorted = [...shown].sort((a, b) =>
    sort === 'title' ? a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) : b.updated - a.updated
  )
  return { pinned: sorted.filter((c) => c.pinned), rest: sorted.filter((c) => !c.pinned), total: project.length }
}
