import { execFile } from 'child_process'
import { open, readdir, readlink } from 'fs/promises'
import { join } from 'path'
import { promisify } from 'util'
import { listProcessTree } from './processMemory'

const run = promisify(execFile)

// Codex holds a lock file named after each conversation it has open, which is
// the one exact link from a running `codex` to its session id: hooks would
// need the user to trust them first, and "the newest session in this folder"
// mixes up two Codex sessions side by side.
const LOCK = /^(.*)\/thread-writer-locks\/([0-9a-f-]{36})\.lock$/

export interface CodexSessionRecord {
  session_id: string
  transcript_path: string
}

async function openFiles(pids: number[]): Promise<string[]> {
  if (process.platform === 'linux') {
    const perPid = await Promise.all(pids.map(async (pid) => {
      const dir = `/proc/${pid}/fd`
      const fds = await readdir(dir).catch(() => [] as string[])
      return Promise.all(fds.map((fd) => readlink(join(dir, fd)).catch(() => '')))
    }))
    return perPid.flat()
  }
  // lsof exits 1 when any pid is already gone, with the rest still printed.
  const stdout = await run('/usr/sbin/lsof', ['-a', '-p', pids.join(','), '-Fn']).then(
    (r) => r.stdout,
    (err: { stdout?: string }) => err.stdout ?? ''
  )
  return stdout.split('\n').filter((line) => line.startsWith('n')).map((line) => line.slice(1))
}

// Session files sit in sessions/YYYY/MM/DD by local start date, which the id
// (a UUIDv7) carries in its first 48 bits.
export async function findTranscript(codexHome: string, id: string): Promise<string | null> {
  const started = new Date(parseInt(id.replace(/-/g, '').slice(0, 12), 16))
  if (Number.isNaN(started.getTime())) return null
  const dir = join(
    codexHome, 'sessions', String(started.getFullYear()),
    String(started.getMonth() + 1).padStart(2, '0'), String(started.getDate()).padStart(2, '0')
  )
  const name = (await readdir(dir).catch(() => [] as string[])).find((f) => f.endsWith(`-${id}.jsonl`))
  return name ? join(dir, name) : null
}

// Codex's own subagents are threads with locks and session files too; their
// `source` is an object naming the parent, the user's is a plain string. The
// field comes before the (long) instructions in the file's first line.
async function isSideThread(transcript: string): Promise<boolean> {
  const file = await open(transcript)
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(4096), 0, 4096, 0)
    return /"source":\s*\{/.test(buffer.toString('utf8', 0, bytesRead))
  } finally {
    await file.close()
  }
}

// The conversation a running Codex session is in, or null before its first
// message (Codex writes no session file until then).
export async function codexSessionFor(pid: number): Promise<CodexSessionRecord | null> {
  const pids = [...(await listProcessTree(pid))]
  for (const file of await openFiles(pids)) {
    const match = LOCK.exec(file)
    if (!match) continue
    const transcript = await findTranscript(match[1], match[2])
    if (transcript && !(await isSideThread(transcript))) return { session_id: match[2], transcript_path: transcript }
  }
  return null
}
