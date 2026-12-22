import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { CanvasListItem } from '@/types/api'

const closeCanvasTabs = vi.hoisted(() => vi.fn())
vi.hoisted(() => {
  const store: Record<string, string> = {}
  ;(global as any).localStorage = {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v },
    removeItem: (k: string) => { delete store[k] },
  }
})
vi.mock('@/lib/canvasTab', () => ({ closeCanvasTabs }))

import { selectCanvasSections, useCanvasStore } from '../canvasStore'

function item(id: string, patch: Partial<CanvasListItem> = {}): CanvasListItem {
  return {
    id, title: id, projectRoot: '/p', updated: 1, versionCount: 1, pinned: false,
    kind: 'page', latest: 1, frameCount: 0, firstFrame: null, ...patch,
  }
}

const items = [
  item('apple', { updated: 10, kind: 'board', frameCount: 2 }),
  item('Banana', { updated: 30, pinned: true }),
  item('cherry', { updated: 20, kind: 'deck', pinned: true }),
  item('other', { updated: 99, projectRoot: '/q' }),
]

describe('selectCanvasSections', () => {
  it('lists only the open project, split into pinned and the rest', () => {
    const s = selectCanvasSections(items, '/p', '', 'all', 'recent')
    expect(s.pinned.map((c) => c.id)).toEqual(['Banana', 'cherry'])
    expect(s.rest.map((c) => c.id)).toEqual(['apple'])
    expect(s.total).toBe(3)
  })

  it('lists nothing without a project', () => {
    expect(selectCanvasSections(items, null, '', 'all', 'recent')).toEqual({ pinned: [], rest: [], total: 0 })
  })

  it('filters by kind and by title, keeping the project total', () => {
    expect(selectCanvasSections(items, '/p', '', 'board', 'recent').rest.map((c) => c.id)).toEqual(['apple'])
    expect(selectCanvasSections(items, '/p', '', 'deck', 'recent').pinned.map((c) => c.id)).toEqual(['cherry'])
    const s = selectCanvasSections(items, '/p', ' BAN ', 'all', 'recent')
    expect(s.pinned.map((c) => c.id)).toEqual(['Banana'])
    expect(s.rest).toEqual([])
    expect(s.total).toBe(3)
  })

  it('sorts by recency or title within each section', () => {
    expect(selectCanvasSections(items, '/p', '', 'all', 'recent').pinned.map((c) => c.id)).toEqual(['Banana', 'cherry'])
    expect(selectCanvasSections(items, '/p', '', 'all', 'title').pinned.map((c) => c.id)).toEqual(['Banana', 'cherry'])
    const swapped = [item('b', { updated: 1 }), item('a', { updated: 2 }), item('c', { updated: 3 })]
    expect(selectCanvasSections(swapped, '/p', '', 'all', 'recent').rest.map((c) => c.id)).toEqual(['c', 'a', 'b'])
    expect(selectCanvasSections(swapped, '/p', '', 'all', 'title').rest.map((c) => c.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('useCanvasStore', () => {
  const api = { canvasList: vi.fn(), canvasPin: vi.fn(), canvasDelete: vi.fn() }
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('window', { api })
    api.canvasList.mockResolvedValue(items)
    api.canvasPin.mockResolvedValue(undefined)
    api.canvasDelete.mockResolvedValue(undefined)
    useCanvasStore.setState({ items: [], loaded: false, query: '', kind: 'all' })
  })

  it('loads the list and keeps the same array when nothing changed', async () => {
    await useCanvasStore.getState().load()
    const first = useCanvasStore.getState().items
    expect(first).toHaveLength(4)
    api.canvasList.mockResolvedValue(items.map((c) => ({ ...c })))
    await useCanvasStore.getState().load()
    expect(useCanvasStore.getState().items).toBe(first)
  })

  it('refreshes after pinning and deleting, closing the deleted canvas tabs', async () => {
    await useCanvasStore.getState().pin('apple', true)
    expect(api.canvasPin).toHaveBeenCalledWith('apple', true)
    expect(api.canvasList).toHaveBeenCalledTimes(1)
    await useCanvasStore.getState().remove('apple')
    expect(api.canvasDelete).toHaveBeenCalledWith('apple')
    expect(closeCanvasTabs).toHaveBeenCalledWith('apple')
    expect(api.canvasList).toHaveBeenCalledTimes(2)
  })

  it('remembers the sort', () => {
    useCanvasStore.getState().setSort('title')
    expect(useCanvasStore.getState().sort).toBe('title')
    expect(localStorage.getItem('vide:canvas:panelSort')).toBe('title')
  })
})
