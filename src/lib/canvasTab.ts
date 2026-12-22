import { CANVAS_SHARE_EVENT } from '@/components/Browser/canvasShareActions'
import { buildBrowserPath } from '@/components/Settings/paths'
import { canvasIdOfUrl, canvasPageUrl } from '@/lib/canvasUrl'
import { useBrowserStore } from '@/stores/browserStore'
import { useEditorStore } from '@/stores/editorStore'

// Opens a canvas in the one browser tab canvases share: a tab already showing
// this canvas, else any open tab showing a canvas (navigated to it), else a new
// browser tab. Returns the browser tab's id.
export function openCanvasInCanvasTab(canvasId: string, version?: number): string {
  // An older version opens at its own address; the latest at the canvas's.
  const url = version ? `${canvasPageUrl(canvasId)}v${version}/` : canvasPageUrl(canvasId)
  const editor = useEditorStore.getState()
  const browser = useBrowserStore.getState()
  const shown = Object.entries(browser.tabs).filter(
    ([id, tab]) => canvasIdOfUrl(tab.url) !== null && editor.tabs.some((t) => t.path === buildBrowserPath(id))
  )
  const found = shown.find(([, tab]) => canvasIdOfUrl(tab.url) === canvasId) ?? shown[0]
  if (!found) {
    const id = Date.now().toString(36)
    browser.ensureTab(id, url)
    editor.openTab({ path: buildBrowserPath(id), content: '', dirty: false })
    return id
  }
  const [id, tab] = found
  editor.openTab({ path: buildBrowserPath(id), content: '', dirty: false })
  if (tab.webContentsId == null) {
    // No live view yet: it loads this URL when it mounts.
    browser.updateTab(id, { url })
  } else if (tab.url === url) {
    void window.api.browserViewReload(id)
  } else {
    void window.api.browserViewNavigate(id, url)
  }
  return id
}

// The canvas the active editor tab is showing, or null.
export function activeCanvasId(): string | null {
  const path = useEditorStore.getState().activeTabPath
  if (!path || !path.startsWith(buildBrowserPath(''))) return null
  const tab = useBrowserStore.getState().tabs[path.slice(buildBrowserPath('').length)]
  return tab ? canvasIdOfUrl(tab.url) : null
}

// A deleted canvas's tabs would only show an error page.
export function closeCanvasTabs(id: string): void {
  const editor = useEditorStore.getState()
  for (const [browserId, tab] of Object.entries(useBrowserStore.getState().tabs)) {
    if (canvasIdOfUrl(tab.url) === id) editor.closeTabEverywhere(buildBrowserPath(browserId))
  }
}

// Opens the canvas, then its toolbar's Share dialog (CanvasShareModal answers
// to the event once its tab shows that canvas).
export function shareCanvasInCanvasTab(canvasId: string): void {
  const browserId = openCanvasInCanvasTab(canvasId)
  let done = false
  let unsubscribe = () => {}
  let timer: ReturnType<typeof setTimeout> | undefined
  const fire = () => {
    if (done) return
    done = true
    unsubscribe()
    if (timer) clearTimeout(timer)
    // Lets the toolbar re-render for the new canvas before it is asked.
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent(CANVAS_SHARE_EVENT, { detail: { browserId, canvasId } }))
    }, 50)
  }
  const shown = () => canvasIdOfUrl(useBrowserStore.getState().tabs[browserId]?.url ?? '') === canvasId
  if (shown()) return fire()
  unsubscribe = useBrowserStore.subscribe(() => { if (shown()) fire() })
  timer = setTimeout(fire, 3000)
}
