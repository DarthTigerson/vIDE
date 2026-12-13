import { useEditorStore } from '@/stores/editorStore'
import { buildBrowserPath } from '@/components/Settings/paths'

// Shared by App's "new browser" button and the action palette. Deliberately
// does not touch the left panel: App layers its own closeSidePanelOnOpen
// handling on top because that state lives in App. paneId is for a tab bar's
// "+", which names its own window; without it the tab follows Settings >
// General > "Open new tabs in".
export function openNewBrowserTab(paneId?: string): void {
  const id = Date.now().toString(36)
  const tab = { path: buildBrowserPath(id), content: '', dirty: false }
  const editor = useEditorStore.getState()
  if (paneId) editor.openTabInPane(tab, paneId)
  else editor.openTab(tab)
}
