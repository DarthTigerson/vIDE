// Which Claude/Codex sessions may hold text the user typed and hasn't sent.
// The CLIs don't say, so it is worked out from what went into the terminal,
// leaning towards "there is a draft": Explain then only pastes, where a wrong
// "no draft" would send the user's half-written message along with it.
const drafts = new Set<string>()
// Enter was pressed, but it may have picked a menu entry rather than sent the
// message: only the session getting to work proves it went.
const entered = new Set<string>()

// What xterm itself answers or reports (focus, mouse, cursor and colour
// queries), plus Left/Right, which never add text.
const NOT_TYPING = /\x1b\[[IOCD]|\x1bO[CD]|\x1b\[<[\d;]*[Mm]|\x1b\[M[\s\S]{3}|\x1b\[[?>]?[\d;]*(?:[cRn]|\$y)|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\/g

export function noteCliInput(id: string, data: string, { busy, waiting }: { busy: boolean; waiting: boolean }): void {
  const typed = data.replace(NOT_TYPING, '')
  // Keys pressed at an approval menu answer it; they aren't a draft.
  if (!typed || waiting) return
  if (typed === '\x03') return clearCliDraft(id)
  if (typed === '\r') {
    if (busy) clearCliDraft(id)
    else entered.add(id)
    return
  }
  // Escape while working interrupts, and can put the sent message back in the input.
  if (typed === '\x1b' && !busy) return
  markCliDraft(id)
}

export function markCliDraft(id: string): void {
  drafts.add(id)
  entered.delete(id)
}

export function noteCliBusy(id: string): void {
  if (entered.has(id)) clearCliDraft(id)
}

export function clearCliDraft(id: string): void {
  drafts.delete(id)
  entered.delete(id)
}

export function hasCliDraft(id: string): boolean {
  return drafts.has(id)
}
