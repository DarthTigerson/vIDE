// Click-to-select logic shared by the file tree and the Git panel's change
// lists. Pure, so both panels behave the same and it is unit-tested once.

export interface Selection {
  paths: string[]
  anchor: string | null
}

export interface SelectionModifiers {
  // Cmd on macOS, Ctrl on Linux.
  toggle: boolean
  range: boolean
}

export const EMPTY_SELECTION: Selection = { paths: [], anchor: null }

export function selectionModifiers(event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }): SelectionModifiers {
  return { toggle: event.metaKey || event.ctrlKey, range: event.shiftKey }
}

// `ordered` is every selectable path in on-screen order; a range runs between
// the anchor and `clicked` within it. A plain click resets the selection to
// the clicked row.
export function applySelectionClick(
  current: Selection,
  clicked: string,
  ordered: string[],
  modifiers: SelectionModifiers,
): Selection {
  if (modifiers.range && current.anchor) {
    const from = ordered.indexOf(current.anchor)
    const to = ordered.indexOf(clicked)
    if (from !== -1 && to !== -1) {
      const range = ordered.slice(Math.min(from, to), Math.max(from, to) + 1)
      // Shift+Cmd adds the range to what is already selected.
      const paths = modifiers.toggle ? [...new Set([...current.paths, ...range])] : range
      return { paths, anchor: current.anchor }
    }
  }
  if (modifiers.toggle || modifiers.range) {
    const paths = current.paths.includes(clicked)
      ? current.paths.filter((p) => p !== clicked)
      : [...current.paths, clicked]
    return { paths, anchor: clicked }
  }
  return { paths: [clicked], anchor: clicked }
}

// Drops any path inside another selected folder, so trashing or moving a
// folder together with its own child acts on the folder only.
export function pruneNested(paths: string[]): string[] {
  return paths.filter((path) => !paths.some((other) => other !== path && path.startsWith(other + '/')))
}

// Only a real multi-selection is shown and acted on; a single row behaves as
// it always did.
export function isMultiSelected(selection: Selection, path: string): boolean {
  return selection.paths.length > 1 && selection.paths.includes(path)
}
