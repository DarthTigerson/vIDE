import { readFile, readdir, stat } from 'fs/promises'
import { dirname, join } from 'path'
import type { CodexSessionRecord } from './codexSession'

// What Codex records about a finished turn in its session file. Every turn
// ends in one of these, also one the model refused or the user stopped.
export interface CodexTurn {
  message: string
  error: string
  interrupted: boolean
  files: string[]
  startedAt: number
}

const WANTED = /"type":"(?:task_complete|turn_aborted|patch_apply_end|FileChange)"/

function filesOf(changes: unknown): string[] {
  if (Array.isArray(changes)) return changes.flatMap((c) => (typeof c?.path === 'string' ? [c.path] : []))
  return changes && typeof changes === 'object' ? Object.keys(changes) : []
}

export function parseTurns(transcript: string): CodexTurn[] {
  const turns: CodexTurn[] = []
  let files: string[] = []
  for (const line of transcript.split('\n')) {
    // Cheap check first: some lines hold whole images.
    if (!WANTED.test(line)) continue
    let event
    try { event = JSON.parse(line).payload } catch { continue }
    if (event?.type === 'patch_apply_end') {
      if (event.success !== false) files.push(...filesOf(event.changes))
    } else if (event?.type === 'item_completed') {
      if (event.item?.type === 'FileChange' && !/failed|declined/i.test(String(event.item.status))) files.push(...filesOf(event.item.changes))
    } else if (event?.type === 'task_complete' || event?.type === 'turn_aborted') {
      turns.push({
        message: typeof event.last_agent_message === 'string' ? event.last_agent_message : '',
        error: typeof event.error?.message === 'string' ? event.error.message : '',
        interrupted: event.type === 'turn_aborted',
        files: [...new Set(files)],
        startedAt: typeof event.started_at === 'number' ? event.started_at * 1000 : 0,
      })
      files = []
    }
  }
  return turns
}

export async function readTurns(transcriptPath: string): Promise<CodexTurn[]> {
  return parseTurns(await readFile(transcriptPath, 'utf8'))
}

// Codex keeps the images it makes here, whether or not it also copied them
// into the project.
export async function imagesSince(session: CodexSessionRecord, since: number): Promise<string[]> {
  const home = session.transcript_path.split('/sessions/')[0] || dirname(session.transcript_path)
  const dir = join(home, 'generated_images', session.session_id)
  const names = await readdir(dir).catch(() => [] as string[])
  const images = await Promise.all(names.map(async (name) => {
    const path = join(dir, name)
    const info = await stat(path).catch(() => null)
    return info?.isFile() && info.mtimeMs >= since ? path : null
  }))
  return images.filter((path): path is string => path !== null).sort()
}
