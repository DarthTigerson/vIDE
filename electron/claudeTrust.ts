import { readFile } from 'fs/promises'
import { homedir } from 'os'
import { dirname, join } from 'path'

// Claude Code asks once whether a folder is trusted, but only in its terminal:
// with --print it skips the question. So the chat view, which runs on --print,
// opens only where the user already said yes. Trusting a folder covers the ones in it.
export async function isTrustedFolder(cwd: string): Promise<boolean> {
  try {
    const file = join(process.env.CLAUDE_CONFIG_DIR ?? homedir(), '.claude.json')
    const { projects } = JSON.parse(await readFile(file, 'utf8'))
    for (let dir = cwd; ; dir = dirname(dir)) {
      if (projects?.[dir]?.hasTrustDialogAccepted === true) return true
      if (dir === dirname(dir)) return false
    }
  } catch {
    return false
  }
}
