import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.hoisted(() => {
  const map = new Map<string, string>()
  ;(globalThis as any).localStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v) },
    removeItem: (k: string) => { map.delete(k) },
    clear: () => map.clear(),
  }
  ;(globalThis as any).window = { api: {}, addEventListener() {}, removeEventListener() {}, localStorage: (globalThis as any).localStorage }
})

import { useEditorStore } from '../editorStore'
import { useFileStore } from '../fileStore'
import { useBrowserStore } from '../browserStore'
import { startClosedHistory, useClosedHistoryStore } from '../closedHistoryStore'
import { buildBrowserPath, buildTerminalPath, GIT_LOG_TAB_PATH } from '@/components/Settings/paths'
import { buildMarkdownPreviewPath } from '@/components/Viewer/paths'

const ROOT = '/repo'
const open = (...paths: string[]) => paths.forEach((path) => useEditorStore.getState().openTabInPane({ path, content: '', dirty: false }, useEditorStore.getState().activePaneId))
const history = (root = ROOT) => (useClosedHistoryStore.getState().byProject[root] ?? []).map((i) => (i.kind === 'file' ? i.path : i.url))

let stop: () => void
beforeEach(() => {
  localStorage.clear()
  useClosedHistoryStore.setState({ byProject: {} })
  useEditorStore.getState().resetForNewProject()
  useBrowserStore.setState({ tabs: {} })
  useFileStore.setState({ projectRoot: ROOT })
  stop = startClosedHistory()
})
afterEach(() => stop())

describe('closed history', () => {
  it('lists closed files newest first, each once', () => {
    open('/repo/a.ts', '/repo/b.ts')
    useEditorStore.getState().closeTab('/repo/a.ts')
    useEditorStore.getState().closeTab('/repo/b.ts')
    open('/repo/a.ts')
    useEditorStore.getState().closeTab('/repo/a.ts')
    expect(history()).toEqual(['/repo/a.ts', '/repo/b.ts'])
  })

  it('records every tab of Close All, and a preview as the file behind it', () => {
    open('/repo/a.ts', buildMarkdownPreviewPath('/repo/README.md'))
    useEditorStore.getState().closeAllTabs()
    expect(history()).toEqual(['/repo/README.md', '/repo/a.ts'])
  })

  it('leaves out tabs that cannot be opened again', () => {
    open(GIT_LOG_TAB_PATH, buildTerminalPath('t1'))
    useEditorStore.getState().closeAllTabs()
    expect(history()).toEqual([])
  })

  it('records a web page with its title, but not a blank tab or the one Claude drives', () => {
    useBrowserStore.getState().ensureTab('p1', 'https://electronjs.org/docs')
    useBrowserStore.getState().updateTab('p1', { title: 'Electron docs' })
    useBrowserStore.getState().ensureTab('blank', '')
    useBrowserStore.getState().ensureTab('claude-controlled', 'https://example.com')
    open(...['p1', 'blank', 'claude-controlled'].map(buildBrowserPath))
    useEditorStore.getState().closeAllTabs()
    expect(useClosedHistoryStore.getState().byProject[ROOT]).toEqual([
      { kind: 'page', url: 'https://electronjs.org/docs', title: 'Electron docs', closedAt: expect.any(Number) },
    ])
  })

  it('ignores tabs that only moved to the bottom terminal or went with a project switch', () => {
    open('/repo/a.ts', '/repo/b.ts')
    useEditorStore.getState().detachTabs(['/repo/a.ts'])
    useEditorStore.getState().resetForNewProject()
    expect(history()).toEqual([])
  })

  it('keeps projects apart and survives a restart', () => {
    open('/repo/a.ts')
    useEditorStore.getState().closeAllTabs()
    useFileStore.setState({ projectRoot: '/other' })
    open('/other/z.ts')
    useEditorStore.getState().closeAllTabs()
    expect(history()).toEqual(['/repo/a.ts'])
    expect(history('/other')).toEqual(['/other/z.ts'])
    expect(Object.keys(JSON.parse(localStorage.getItem('vide:closedHistory')!))).toEqual(['/other', '/repo'])
  })

  it('keeps what another window saved meanwhile', () => {
    const theirs = [{ kind: 'file', path: '/repo/theirs.ts', closedAt: 1 }]
    localStorage.setItem('vide:closedHistory', JSON.stringify({ [ROOT]: theirs }))
    open('/repo/a.ts')
    useEditorStore.getState().closeAllTabs()
    expect(history()).toEqual(['/repo/a.ts', '/repo/theirs.ts'])
  })

  it('records nothing without a project', () => {
    useFileStore.setState({ projectRoot: null })
    open('/tmp/a.ts')
    useEditorStore.getState().closeAllTabs()
    expect(useClosedHistoryStore.getState().byProject).toEqual({})
  })
})
