import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const { execFileMock } = vi.hoisted(() => ({ execFileMock: vi.fn() }))
vi.mock('child_process', () => ({
  execFile: (_cmd: string, _args: string[], cb: (err: unknown, out: { stdout: string }) => void) => cb(null, { stdout: execFileMock() }),
}))
vi.mock('../processMemory', () => ({ listProcessTree: async () => new Set([10, 11]) }))

import { codexSessionFor, createNotificationScanner, findTranscript } from '../codexSession'

// UUIDv7 whose first 48 bits are this moment.
const STARTED = new Date(2026, 11, 19, 14, 10)
const idFor = (tail: string) => {
  const hex = STARTED.getTime().toString(16).padStart(12, '0')
  return `${hex.slice(0, 8)}-${hex.slice(8)}-7262-8816-${tail.padStart(12, '0')}`
}

describe('codexSession', () => {
  let home: string
  const platform = process.platform
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'codex-'))
    mkdirSync(join(home, 'sessions/2026/12/19'), { recursive: true })
    Object.defineProperty(process, 'platform', { value: 'darwin' })
  })
  afterEach(() => {
    rmSync(home, { recursive: true, force: true })
    Object.defineProperty(process, 'platform', { value: platform })
  })

  const transcript = (id: string, source: unknown) => {
    const path = join(home, 'sessions/2026/12/19', `rollout-2026-12-19T14-10-00-${id}.jsonl`)
    writeFileSync(path, JSON.stringify({ type: 'session_meta', payload: { id, source, base_instructions: 'x'.repeat(9000) } }))
    return path
  }
  const locks = (...ids: string[]) =>
    execFileMock.mockReturnValue(['p11', ...ids.map((id) => `n${home}/thread-writer-locks/${id}.lock`), 'n/dev/null'].join('\n'))

  it('finds a transcript by the date inside its id', async () => {
    const path = transcript(idFor('1'), 'cli')
    expect(await findTranscript(home, idFor('1'))).toBe(path)
    expect(await findTranscript(home, idFor('2'))).toBeNull()
  })

  it('picks the conversation, not an empty thread or a subagent', async () => {
    transcript(idFor('2'), { subagent: { parent: idFor('3') } })
    const path = transcript(idFor('3'), 'cli')
    locks(idFor('1'), idFor('2'), idFor('3'))
    expect(await codexSessionFor(10)).toEqual({ session_id: idFor('3'), transcript_path: path })
  })

  it('is null before the first message', async () => {
    locks(idFor('1'))
    expect(await codexSessionFor(10)).toBeNull()
  })
})

describe('createNotificationScanner', () => {
  const NOTE = '\x1b]9;Approval requested: ls\x07'

  it('finds a notification once, wherever the output is cut', () => {
    for (let cut = 0; cut <= NOTE.length; cut++) {
      const scan = createNotificationScanner()
      const hits = [`text${NOTE.slice(0, cut)}`, `${NOTE.slice(cut)}more`, 'after'].map(scan).filter(Boolean)
      expect(hits, `cut at ${cut}`).toEqual(['approval'])
    }
    expect(createNotificationScanner()('\x1b]9;done\x1b\\')).toBe('done')
  })

  it.each([
    ['Approval requested: touch a', 'approval'],
    ['Codex wants to edit 2 files', 'approval'],
    ['Approval requested by github', 'approval'],
    ['Fixed the approval requested dialog', 'done'],
  ])('reads "%s" as %s', (message, expected) => {
    expect(createNotificationScanner()(`\x1b]9;${message}\x07`)).toBe(expected)
  })

  it('ignores titles, colours and bells', () => {
    const scan = createNotificationScanner()
    expect(['\x1b]0;vIDE\x07', '\x1b[32mok\x1b[0m', '\x07', '\x1b]99;x\x07', '\x1b]', '0;t\x07'].map(scan).filter(Boolean)).toEqual([])
  })
})
