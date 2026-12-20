// The most output a refusal can come with, login shell noise included. A CLI
// that started properly draws more than this, so a conversation that merely
// mentions the message is never mistaken for one.
export const REFUSAL_MAX_OUTPUT = 8192

// `claude --continue` and `claude --resume <id>` quit with a message when the
// conversation is running in the background. Returns the id `claude attach`
// takes (the first 8 characters of the session id), or null for other output.
//
// The CLI places words with cursor codes and wraps at the terminal's width, even
// inside the id, so both are removed before matching.
export function refusedBackgroundSession(output: string): string | null {
  const text = output.replace(/\x1b\[[0-9;?<>=]*[A-Za-z]/g, '').replace(/\s+/g, '')
  return /isrunninginthebackground\((?:session)?([0-9a-f]{8})(?:-[0-9a-f-]{27})?\)/.exec(text)?.[1] ?? null
}
