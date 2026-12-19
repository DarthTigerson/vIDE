// Claude Code sets the terminal title (OSC 0/2) to a short task summary,
// prefixed with a status glyph — "✳" when idle, a braille spinner frame
// while busy. The glyph flickers every frame, so strip anything before the
// first letter/digit to get a stable label.
export function cleanSessionTitle(raw: string): string {
  return raw.replace(/^[^\p{L}\p{N}]+/u, '').trim()
}

// Custom name (right-click → Rename…) wins, then the live terminal title,
// then a positional fallback for a session that hasn't set a title yet.
export function sessionDisplayName(inst: { name?: string }, title: string | undefined, index: number): string {
  return inst.name || title || `Session ${index + 1}`
}

// Codex titles its terminal with the project folder's name, which says nothing
// in a list of that project's sessions; number them like terminals instead.
export function codexSessionTitle(title: string | undefined, projectRoot: string | null, ordinal: number): string {
  const folder = projectRoot?.split('/').filter(Boolean).pop()
  if (title && title !== folder) return title
  return ordinal === 0 ? 'Codex' : `Codex ${ordinal + 1}`
}

// Terminal sessions have no live title; they're numbered among themselves
// ("Terminal", "Terminal 2", …) and that stands in as their auto title.
export function terminalSessionTitle(ordinal: number): string {
  return ordinal === 0 ? 'Terminal' : `Terminal ${ordinal + 1}`
}
