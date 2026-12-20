import { open, readdir, stat } from 'fs/promises'
import { homedir } from 'os'
import { basename, join } from 'path'

export interface SavedSession {
  id: string
  // Claude's name for it, or the last message while it has none.
  title: string
  // The last message the user sent, if the title isn't already that.
  detail: string
  // When its last message was written.
  at: number
  // The vIDE session that has it open.
  openIn?: string
}

// Claude Code's saved conversations of a project, one .jsonl each.
export const sessionsDir = (cwd: string) =>
  join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'))

// Transcripts can be tens of MB, so only their ends are read. The title and the
// last message are written again as a conversation goes on, so they are there.
const CHUNK = 64 * 1024
const MAX_LISTED = 200
const MAX_TEXT = 200

async function readEnds(file: string, size: number): Promise<string> {
  const handle = await open(file)
  try {
    const buffer = Buffer.alloc(Math.min(size, CHUNK))
    let text = ''
    for (const at of size > CHUNK ? [0, size - CHUNK] : [0]) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, at)
      text += buffer.toString('utf8', 0, bytesRead) + '\n'
    }
    return text
  } finally {
    await handle.close()
  }
}

function lastValue(lines: string[], type: string, key: string): string {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes(`"${type}"`)) continue
    try {
      const line = JSON.parse(lines[i])
      if (line.type === type && typeof line[key] === 'string') return line[key].replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT)
    } catch {
      // cut off where the read began or ended
    }
  }
  return ''
}

// The file itself also changes when a conversation is only opened.
function lastMessageAt(lines: string[]): number {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!/"type":\s*"(user|assistant)"/.test(lines[i])) continue
    const at = Date.parse(/"timestamp":\s*"([^"]+)"/.exec(lines[i])?.[1] ?? '')
    if (at) return at
  }
  return 0
}

// The project's conversations, last changed first.
async function* savedSessions(cwd: string): AsyncGenerator<SavedSession> {
  const dir = sessionsDir(cwd)
  const names = (await readdir(dir).catch(() => [])).filter((name) => name.endsWith('.jsonl'))
  const files = await Promise.all(names.map(async (name) => {
    const info = await stat(join(dir, name)).catch(() => null)
    return { name, at: info?.mtimeMs ?? 0, size: info?.size ?? 0 }
  }))
  for (const { name, at, size } of files.sort((a, b) => b.at - a.at)) {
    const text = await readEnds(join(dir, name), size).catch(() => '')
    // Most of the folder is usage checks (usagePoller.ts), which leave a
    // transcript in which Claude never answers.
    if (!/"type":\s*"assistant"/.test(text)) continue
    const lines = text.split('\n')
    const title = lastValue(lines, 'ai-title', 'aiTitle')
    const prompt = lastValue(lines, 'last-prompt', 'lastPrompt')
    yield { id: basename(name, '.jsonl'), title: title || prompt || 'Untitled session', detail: title ? prompt : '', at: lastMessageAt(lines) || at }
  }
}

export async function listSessions(cwd: string): Promise<SavedSession[]> {
  const found: SavedSession[] = []
  for await (const session of savedSessions(cwd)) {
    if (found.push(session) === MAX_LISTED) break
  }
  return found.sort((a, b) => b.at - a.at)
}

// The newest conversation, leaving out those in `openIds`.
export async function lastSession(cwd: string, openIds: { has: (id: string) => boolean }): Promise<string | null> {
  return (await listSessions(cwd)).find(({ id }) => !openIds.has(id))?.id ?? null
}
