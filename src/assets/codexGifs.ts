import codexDance from './codex-dance.gif'
import codexThink from './codex-think.gif'
import codexType from './codex-type.gif'

// Codex's "working" animations for its activity bar icon — the Codex
// counterpart of CLAUDE_WORKING_GIFS (claudeGifs.ts), in the same base hue.
export const CODEX_WORKING_GIFS = [codexDance, codexThink, codexType]

export function pickCodexGif(): string {
  return CODEX_WORKING_GIFS[Math.floor(Math.random() * CODEX_WORKING_GIFS.length)]
}
