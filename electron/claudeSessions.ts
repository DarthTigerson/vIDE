import { open, readdir, stat } from 'fs/promises'
import { homedir } from 'os'
import { basename, join } from 'path'

// Claude Code's saved conversations of a project, one .jsonl each.
export const sessionsDir = (cwd: string) =>
  join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'))

// Transcripts can be tens of MB, so only their ends are read.
const CHUNK = 64 * 1024

// Whether Claude ever said something in it. Most of the folder is usage checks
// (usagePoller.ts), which leave a transcript with no answer behind.
async function hasAnswer(file: string, size: number): Promise<boolean> {
  const handle = await open(file)
  try {
    const buffer = Buffer.alloc(CHUNK)
    for (const at of size > CHUNK ? [size - CHUNK, 0] : [0]) {
      const { bytesRead } = await handle.read(buffer, 0, CHUNK, at)
      if (/"type":\s*"assistant"/.test(buffer.toString('utf8', 0, bytesRead))) return true
    }
    return false
  } finally {
    await handle.close()
  }
}

// The newest conversation of the project, leaving out those in `open`.
export async function lastSession(cwd: string, openIds: Set<string>): Promise<{ session_id: string; transcript_path: string } | null> {
  const dir = sessionsDir(cwd)
  try {
    const names = (await readdir(dir)).filter((n) => n.endsWith('.jsonl') && !openIds.has(basename(n, '.jsonl')))
    const files = await Promise.all(names.map(async (name) => {
      const { mtimeMs, size } = await stat(join(dir, name))
      return { name, mtimeMs, size }
    }))
    for (const { name, size } of files.sort((a, b) => b.mtimeMs - a.mtimeMs)) {
      const transcript_path = join(dir, name)
      if (await hasAnswer(transcript_path, size)) return { session_id: basename(name, '.jsonl'), transcript_path }
    }
  } catch {
    // no conversations here yet
  }
  return null
}
