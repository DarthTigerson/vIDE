// Not under vide:inlineEdit:, which vIDE Sync copies to the config repo: each
// request typed would become a commit there.
const KEY = 'vide:recentInlineEdits'
const MAX_RECENTS = 20

export function getRecentInlineEdits(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

export function recordInlineEdit(instruction: string): void {
  try {
    const next = [instruction, ...getRecentInlineEdits().filter((r) => r !== instruction)].slice(0, MAX_RECENTS)
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // A convenience only; storage may be unavailable.
  }
}
