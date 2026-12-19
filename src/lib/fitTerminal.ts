import type { Terminal as XTerm } from '@xterm/xterm'
import type { FitAddon } from '@xterm/addon-fit'

// Fits a terminal to its container, or does nothing and returns false when the
// container has no layout to measure.
//
// FitAddon alone can't tell: inside a display:none subtree getComputedStyle
// returns the authored "100%" rather than pixels, which it parses as 100px
// (about 14 columns), and in a collapsed panel it clamps to 2 columns. Sending
// either size to the PTY makes the CLI hard-wrap its output that narrow, and
// the wrapped lines stay in the scrollback after the panel is wide again.
// Callers must only relay the size to the PTY when this returns true.
export function fitTerminal({ xterm, fit }: { xterm: XTerm; fit: FitAddon }): boolean {
  if (!xterm.element?.clientWidth) return false
  fit.fit()
  return xterm.cols > 0 && xterm.rows > 0
}
