// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { openUrlInBrowserTab } from '../terminalLinks'
import { useBrowserStore } from '@/stores/browserStore'
import { useEditorStore } from '@/stores/editorStore'
import { canvasIdOfUrl } from '@/lib/canvasUrl'
import { buildBrowserPath } from '@/components/Settings/paths'

const ID = 'abcdefghij12'
const URL_ = `vide-canvas://${ID}/`

function browserTabCount() {
  return useEditorStore.getState().tabs.filter((t) => t.path.startsWith('browser://')).length
}

describe('canvasIdOfUrl', () => {
  it('reads the id of canvas URLs only', () => {
    expect(canvasIdOfUrl(URL_)).toBe(ID)
    expect(canvasIdOfUrl(`vide-canvas://${ID}/v3/`)).toBe(ID)
    expect(canvasIdOfUrl(`vide-canvas://${ID}`)).toBe(ID)
    expect(canvasIdOfUrl(`https://${ID}/`)).toBeNull()
    expect(canvasIdOfUrl('vide-canvas://short/')).toBeNull()
  })
})

describe('opening a canvas URL', () => {
  beforeEach(() => {
    useBrowserStore.setState({ tabs: {}, fullscreenId: null })
    useEditorStore.setState({ tabs: [], activeTabPath: null })
    ;(global as any).window.api = {
      ...(global as any).window.api,
      browserViewReload: vi.fn().mockResolvedValue(undefined),
      browserViewNavigate: vi.fn().mockResolvedValue(undefined),
    }
  })

  it('opens a tab the first time', () => {
    openUrlInBrowserTab(URL_)
    expect(browserTabCount()).toBe(1)
  })

  it('reloads and focuses the tab already showing that canvas instead of opening another', () => {
    openUrlInBrowserTab(URL_)
    const [id] = Object.keys(useBrowserStore.getState().tabs)
    useBrowserStore.getState().updateTab(id, { webContentsId: 7 })
    useEditorStore.setState({ activeTabPath: 'other' })

    openUrlInBrowserTab(URL_)

    expect(browserTabCount()).toBe(1)
    expect(window.api.browserViewReload).toHaveBeenCalledWith(id)
    expect(useEditorStore.getState().activeTabPath).toBe(buildBrowserPath(id))
  })

  it('points the tab at another version of the same canvas', () => {
    openUrlInBrowserTab(URL_)
    const [id] = Object.keys(useBrowserStore.getState().tabs)
    useBrowserStore.getState().updateTab(id, { webContentsId: 7 })

    openUrlInBrowserTab(`vide-canvas://${ID}/v2/`)

    expect(browserTabCount()).toBe(1)
    expect(window.api.browserViewNavigate).toHaveBeenCalledWith(id, `vide-canvas://${ID}/v2/`)
  })

  it('opens a separate tab for a different canvas', () => {
    // Tab ids are Date.now() based.
    const now = vi.spyOn(Date, 'now').mockReturnValueOnce(1000).mockReturnValueOnce(2000)
    openUrlInBrowserTab(URL_)
    openUrlInBrowserTab('vide-canvas://zzzzzzzzzz99/')
    now.mockRestore()
    expect(browserTabCount()).toBe(2)
  })
})
