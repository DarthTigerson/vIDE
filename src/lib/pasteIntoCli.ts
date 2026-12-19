import type { Terminal } from '@xterm/xterm'
import { wrapBracketedPaste } from './sendSelectionToAssistant'
import { hasCliDraft, markCliDraft } from './cliDrafts'

// What to do once an injected text has been pasted into the model's input.
export interface InjectionFollowUp {
  // A second paste. Codex only attaches an image whose path is pasted alone,
  // so a screenshot's details have to come after it.
  paste?: string
  submit?: boolean
}

const SECOND_PASTE_DELAY_MS = 600
// Codex takes an Enter that arrives with the text for part of the paste.
const ENTER_DELAY_MS = 300
const PASTE_SHOWN_TIMEOUT_MS = 3000
const POLL_MS = 100

type Screen = Pick<Terminal, 'buffer' | 'rows'>

// Claude folds a paste into "[Pasted text #1 +8 lines]", Codex a long one into
// "[Pasted Content …]"; otherwise the start of the text itself is on screen.
function pasteMarks(xterm: Screen, text: string): number {
  const buffer = xterm.buffer.active
  let screen = ''
  for (let y = 0; y < xterm.rows; y++) screen += buffer.getLine(buffer.baseY + y)?.translateToString(true) ?? ''
  const compact = (s: string) => s.replace(/\s+/g, '')
  const start = compact(text.slice(0, 18))
  return compact(screen).split(/\[Pasted/i).length + compact(screen).split(start).length
}

export function pasteIntoCli(id: string, xterm: Screen, text: string, followUp: InjectionFollowUp | null): void {
  const write = (data: string) => window.api.claudeWrite(id, data)
  // Enter would send the user's own unsent text too.
  const submit = !!followUp?.submit && !hasCliDraft(id)
  if (!submit) markCliDraft(id)

  const marksBefore = submit ? pasteMarks(xterm, text) : 0
  write(wrapBracketedPaste(text))

  const second = followUp?.paste
  if (second) setTimeout(() => write(wrapBracketedPaste(second)), SECOND_PASTE_DELAY_MS)
  if (!submit) return

  // Enter only once the paste shows up in the input. A permission or trust
  // question doesn't show pasted text, and Enter would answer it with yes.
  const startedAt = Date.now()
  const check = () => {
    if (hasCliDraft(id)) return // the user started typing meanwhile
    if (pasteMarks(xterm, text) > marksBefore) return write('\r')
    if (Date.now() - startedAt < PASTE_SHOWN_TIMEOUT_MS) setTimeout(check, POLL_MS)
    else markCliDraft(id)
  }
  setTimeout(check, ENTER_DELAY_MS)
}
