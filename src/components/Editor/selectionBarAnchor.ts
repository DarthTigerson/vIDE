import type * as Monaco from 'monaco-editor'

export const BAR_HEIGHT = 36
export const BAR_GAP = 4

export interface SelectionBarPosition { top: number; right: number }

interface Anchor {
  // Edges of the highlighted code, relative to the editor.
  top: number
  bottom: number
  right: number
  view: { left: number; right: number; height: number }
}

// Above the code with its right edge at the end of the longest highlighted
// line; below when there is no room above, and inside the view as a last resort.
export function placeSelectionBar({ top, bottom, right, view }: Anchor, barWidth: number): SelectionBarPosition {
  const above = top - BAR_HEIGHT - BAR_GAP
  const below = bottom + BAR_GAP
  return {
    top: above >= 0 ? above : below + BAR_HEIGHT <= view.height ? Math.max(0, below) : BAR_GAP,
    right: Math.max(Math.min(right, view.right), Math.min(view.left + barWidth, view.right)),
  }
}

function anchorFor(editor: Monaco.editor.IStandaloneCodeEditor): Anchor | null {
  const selection = editor.getSelection()
  const model = editor.getModel()
  if (!selection || !model || !model.getValueInRange(selection).trim()) return null
  const layout = editor.getLayoutInfo()
  const { startLineNumber: start, endColumn } = selection
  // Whole-line selections end at the start of the next line.
  const end = endColumn === 1 && selection.endLineNumber > start ? selection.endLineNumber - 1 : selection.endLineNumber

  const visible = editor.getVisibleRanges()
  const first = Math.max(start, visible[0]?.startLineNumber ?? start)
  const last = Math.min(end, visible[visible.length - 1]?.endLineNumber ?? end)
  let right = 0
  for (let line = first; line <= last; line++) {
    const column = line === selection.endLineNumber ? endColumn : model.getLineMaxColumn(line)
    right = Math.max(right, editor.getScrolledVisiblePosition({ lineNumber: line, column })?.left ?? 0)
  }
  const startAt = editor.getScrolledVisiblePosition(selection.getStartPosition())
  const endAt = editor.getScrolledVisiblePosition({ lineNumber: end, column: model.getLineMaxColumn(end) })
  return {
    top: startAt?.top ?? -1,
    bottom: endAt ? endAt.top + endAt.height : layout.height,
    right,
    view: { left: layout.contentLeft, right: layout.contentLeft + layout.contentWidth, height: layout.height },
  }
}

// Reports where the bar belongs once the mouse has finished a selection, and
// null as soon as anything else happens. Keyboard selections never show it.
export function attachSelectionBar(
  editor: Monaco.editor.IStandaloneCodeEditor,
  onChange: (anchor: Anchor | null) => void,
): void {
  let shown = false
  let release: (() => void) | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const hide = () => {
    if (!shown) return
    shown = false
    onChange(null)
  }
  const stop = () => {
    clearTimeout(timer)
    release?.()
    release = null
  }

  editor.onMouseDown((e) => {
    hide()
    stop()
    if (!e.event.leftButton) return
    // On the window: a drag often ends outside the editor.
    const onUp = () => {
      stop()
      // Clicking inside a selection clears it only after this event.
      timer = setTimeout(() => {
        const anchor = anchorFor(editor)
        if (!anchor) return
        shown = true
        onChange(anchor)
      }, 0)
    }
    window.addEventListener('mouseup', onUp, true)
    release = () => window.removeEventListener('mouseup', onUp, true)
  })
  editor.onDidChangeCursorSelection(hide)
  editor.onDidChangeModelContent(hide)
  editor.onDidScrollChange(hide)
  editor.onDidLayoutChange(hide)
  editor.onDidBlurEditorWidget(hide)
  editor.onKeyDown((e) => { if (e.browserEvent.key === 'Escape') hide() })
  editor.onDidDispose(() => { stop(); hide() })
}

export type SelectionBarAnchor = Anchor
