import { useEffect, type RefObject } from 'react'
import { useNativeViewCoverStore } from '@/lib/nativeViewCover'

// Typing with no text field focused goes to the search field of the area in
// use: the one last clicked or tabbed into, or opened since the last click.
// Clicking anywhere else (a terminal, the editor, an image) ends that, so the
// keys never land in a panel the user has moved on from.

interface Area {
  area: RefObject<HTMLElement | null>
  input: RefObject<HTMLInputElement | null>
  reveal?: () => void
}

const areas = new Set<Area>()
let current: Area | null = null

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], .monaco-editor, .xterm'

const areaAt = (target: EventTarget | null) =>
  [...areas].find(({ area }) => target instanceof Node && area.current?.contains(target)) ?? null

function onPointerDown(e: PointerEvent) {
  current = areaAt(e.target)
}

function onFocusIn(e: FocusEvent) {
  current = areaAt(e.target) ?? current
}

function onKeyDown(e: KeyboardEvent) {
  // Space is left alone: it presses the focused button or scrolls.
  if (!current || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1 || e.key === ' ') return
  const target = e.composedPath()[0]
  if (target instanceof Element && target.closest(EDITABLE)) return
  // A dialog, palette or menu is open over it.
  if (useNativeViewCoverStore.getState().required > 0) return
  if (!current.input.current) current.reveal?.()
  const input = current.input.current
  if (!input) return
  // The browser then types this key into the field that now has focus.
  input.focus()
  input.setSelectionRange(input.value.length, input.value.length)
}

function add(entry: Area): () => void {
  if (areas.size === 0) {
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('focusin', onFocusIn)
    window.addEventListener('keydown', onKeyDown)
  }
  areas.add(entry)
  current = entry
  return () => {
    areas.delete(entry)
    if (current === entry) current = null
    if (areas.size > 0) return
    window.removeEventListener('pointerdown', onPointerDown, true)
    window.removeEventListener('focusin', onFocusIn)
    window.removeEventListener('keydown', onKeyDown)
  }
}

// `reveal` is for a field that isn't always there; it must render it before
// returning (flushSync) and not change between renders.
export function useTypeToSearch(area: RefObject<HTMLElement | null>, input: RefObject<HTMLInputElement | null>, reveal?: () => void): void {
  useEffect(() => add({ area, input, reveal }), [area, input, reveal])
}
