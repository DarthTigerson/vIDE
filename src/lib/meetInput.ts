import type { MeetInput } from '@/types/api'

// Take control on a Meet tile: the user's DOM key events turned into the
// Electron input events main sends to the agent's offscreen page. Pure, so the
// mapping is tested without a page.

// DOM key names Electron's sendInputEvent spells differently.
const KEY_NAMES: Record<string, string> = {
  Enter: 'Return',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ' ': 'Space',
}

// The page's own edit commands: an offscreen page never sees the app menu's
// shortcuts, so ⌘C and friends go as commands, and paste uses the clipboard.
const EDIT_KEYS: Record<string, 'copy' | 'cut' | 'paste' | 'selectAll' | 'undo'> = {
  c: 'copy',
  x: 'cut',
  v: 'paste',
  a: 'selectAll',
  z: 'undo',
}

export interface KeyLike {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
}

export function modifiersOf(e: Omit<KeyLike, 'key'>): string[] {
  return [e.shiftKey && 'shift', e.ctrlKey && 'control', e.altKey && 'alt', e.metaKey && 'meta'].filter(Boolean) as string[]
}

// What to send for a key going down or up. Nothing for a lone modifier or a
// dead key (composition is not handled).
export function keyInputs(e: KeyLike, phase: 'down' | 'up', isMac: boolean): MeetInput[] {
  if (['Shift', 'Control', 'Alt', 'Meta', 'Dead', 'Unidentified', 'Process'].includes(e.key)) return []
  const command = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  const lower = e.key.toLowerCase()
  if (command && !e.altKey && lower in EDIT_KEYS) {
    if (phase === 'up') return []
    if (lower === 'z' && e.shiftKey) return [{ type: 'edit', command: 'redo' }]
    return [{ type: 'edit', command: EDIT_KEYS[lower] }]
  }
  const modifiers = modifiersOf(e)
  const keyCode = KEY_NAMES[e.key] ?? e.key
  if (phase === 'up') return [{ type: 'keyUp', keyCode, modifiers }]
  const down: MeetInput = { type: 'keyDown', keyCode, modifiers }
  // Text comes from a char event: a printable key, or Enter's newline. Not
  // with a shortcut modifier held, which would type the letter too.
  if (e.ctrlKey || e.metaKey) return [down]
  if (e.key === 'Enter') return [down, { type: 'char', keyCode: '\r', modifiers }]
  if (e.key.length === 1) return [down, { type: 'char', keyCode: e.key, modifiers }]
  return [down]
}
