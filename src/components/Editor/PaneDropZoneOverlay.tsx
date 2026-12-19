import { useEffect, useRef, useState } from 'react'
import { collectPaneIds, useEditorStore, type EditorSplitDirection, type SplitPlacement } from '@/stores/editorStore'
import { useTabDragStore } from '@/stores/tabDragStore'
import { computeDropZone, type DropZone } from './dropZone'
import { useCoverNativeViews } from '@/lib/nativeViewCover'
import { routeFile, resolveFileTab } from '@/lib/openFile'
import { useEditorSettingsStore } from '@/stores/editorSettingsStore'

const SPLIT_FOR_ZONE: Record<Exclude<DropZone, 'center'>, { direction: EditorSplitDirection; placement: SplitPlacement }> = {
  left: { direction: 'horizontal', placement: 'before' },
  right: { direction: 'horizontal', placement: 'after' },
  up: { direction: 'vertical', placement: 'before' },
  down: { direction: 'vertical', placement: 'after' },
}

const HIGHLIGHT_CLASS_FOR_ZONE: Record<DropZone, string> = {
  center: 'inset-0',
  left: 'inset-y-0 left-0 w-1/2',
  right: 'inset-y-0 right-0 w-1/2',
  up: 'inset-x-0 top-0 h-1/2',
  down: 'inset-x-0 bottom-0 h-1/2',
}

// Browser pages are native views drawn above every overlay, so a drag over
// one would go to the page instead of the drop zones. While a tab or file is
// being dragged, cover them (they show a snapshot) like any open popup.
// Called once, by Editor, rather than per pane.
export function useCoverNativeViewsWhileDragging(): void {
  const active = useTabDragStore((s) => s.dragging !== null || s.draggingFile !== null)
  useCoverNativeViews(active)
  // dragend never fires if the dragged row or tab was unmounted mid-drag, which
  // would leave every browser page covered for good. The browser sends no
  // pointer moves during a drag, so one with no button held means it's over.
  useEffect(() => {
    if (!active) return
    const onMove = (e: PointerEvent) => {
      if (e.buttons === 0) useTabDragStore.getState().endDrag()
    }
    window.addEventListener('pointermove', onMove)
    return () => window.removeEventListener('pointermove', onMove)
  }, [active])
}

// Drops a file dragged from the file tree. A file already open in some pane
// moves like a dragged tab from that pane; otherwise it opens fresh.
async function dropFile(path: string, paneId: string, zone: DropZone) {
  const { markdownOpenMode, svgOpenMode } = useEditorSettingsStore.getState()
  const modes = { markdownMode: markdownOpenMode, svgMode: svgOpenMode }
  const tabPath = routeFile(path, modes).tabPath
  const before = useEditorStore.getState()
  const sourcePaneId = collectPaneIds(before.layout).find((pid) => (before.paneTabLists[pid] ?? []).includes(tabPath))
  const split = zone === 'center' ? null : SPLIT_FOR_ZONE[zone]
  if (sourcePaneId) {
    if (split) before.splitPaneWithIncomingTab(paneId, sourcePaneId, tabPath, split.direction, split.placement)
    else if (sourcePaneId !== paneId) before.moveTabBetweenPanes(sourcePaneId, paneId, tabPath)
    else before.setPaneActive(paneId, tabPath)
    return
  }
  const tab = await resolveFileTab(path, modes)
  const store = useEditorStore.getState()
  if (split) store.openTabInNewSplitPane(tab, paneId, split.direction, split.placement)
  else store.openTabInPane(tab, paneId)
}

// Sits over a pane's content area (below its tab strip) so a tab drag that
// misses the tab strip lands here instead of falling through to whatever's
// underneath (Monaco pastes the dragged path as text otherwise). Always
// mounted, toggling pointer-events so it's inert - and invisible to native
// drag targeting - except during an actual tab drag; that sidesteps any
// mount-timing race with the drag already being mid-flight by the time a
// drag-in-progress condition would first render it.
// centerOnly: every drop lands in the pane (the empty editor, where a split
// would only add a blank pane).
export function PaneDropZoneOverlay({ paneId, centerOnly = false }: { paneId: string; centerOnly?: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [zone, setZone] = useState<DropZone | null>(null)
  const dragging = useTabDragStore((s) => s.dragging)
  const draggingFile = useTabDragStore((s) => s.draggingFile)
  const moveTabBetweenPanes = useEditorStore((s) => s.moveTabBetweenPanes)
  const splitPaneWithIncomingTab = useEditorStore((s) => s.splitPaneWithIncomingTab)

  const endDrag = useTabDragStore((s) => s.endDrag)

  const isDragActive = dragging !== null || draggingFile !== null

  function handleDragOver(e: React.DragEvent<HTMLDivElement>) {
    const isTabDrag = dragging && e.dataTransfer.types.includes('application/x-vide-pane')
    const isFileDrag = draggingFile && e.dataTransfer.types.includes('application/x-vide-file')
    if (!isTabDrag && !isFileDrag) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const rect = containerRef.current!.getBoundingClientRect()
    setZone(centerOnly ? 'center' : computeDropZone(rect, e.clientX, e.clientY))
  }

  function handleDragLeave(e: React.DragEvent<HTMLDivElement>) {
    if (!containerRef.current?.contains(e.relatedTarget as Node | null)) setZone(null)
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault()
    const current = dragging
    setZone(null)
    // Cleared here rather than left to the dragged tab's own onDragEnd: moving/
    // splitting below can remove that tab's DOM node from its source pane in
    // this same tick, and a source node removed before the browser dispatches
    // dragend on it means dragend may never fire - which would leave `dragging`
    // stuck non-null and every pane's overlay permanently pointer-events-auto.
    endDrag()
    if (draggingFile && zone) {
      void dropFile(draggingFile, paneId, zone)
      return
    }
    if (!current || !zone) return

    if (zone === 'center') {
      if (current.sourcePaneId !== paneId) moveTabBetweenPanes(current.sourcePaneId, paneId, current.path)
      return
    }
    const { direction, placement } = SPLIT_FOR_ZONE[zone]
    splitPaneWithIncomingTab(paneId, current.sourcePaneId, current.path, direction, placement)
  }

  return (
    <div
      ref={containerRef}
      className={`absolute inset-0 z-20 ${isDragActive ? 'pointer-events-auto' : 'pointer-events-none'}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {zone && (
        <div className={`absolute rounded-sm border-2 border-accent bg-accent/20 transition-all ${HIGHLIGHT_CLASS_FOR_ZONE[zone]}`} />
      )}
    </div>
  )
}
