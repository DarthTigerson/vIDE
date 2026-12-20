import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { lastSession, sessionsDir } from '../claudeSessions'

const CWD = '/Users/me/my.app'
const user = JSON.stringify({ type: 'user', message: { content: 'Hi' } })
const answer = JSON.stringify({ type: 'assistant', message: { content: [] } })
let root: string

function save(id: string, lines: string[], age: number) {
  const file = join(sessionsDir(CWD), `${id}.jsonl`)
  writeFileSync(file, lines.join('\n'))
  utimesSync(file, 1000 - age, 1000 - age)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vide-sessions-'))
  vi.stubEnv('CLAUDE_CONFIG_DIR', root)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

describe('lastSession', () => {
  it('finds the newest one with an answer that is not open', async () => {
    expect(sessionsDir(CWD)).toBe(join(root, 'projects', '-Users-me-my-app'))
    mkdirSync(sessionsDir(CWD), { recursive: true })
    save('usage-check', [user], 1)
    save('open', [user, answer], 2)
    save('older', [user, answer], 4)
    // Too long to be read whole.
    save('wanted', [user, answer, JSON.stringify({ type: 'attachment', text: 'x'.repeat(200_000) })], 3)
    expect(await lastSession(CWD, new Set(['open']))).toEqual({ session_id: 'wanted', transcript_path: join(sessionsDir(CWD), 'wanted.jsonl') })
  })

  it('finds none in a project without conversations', async () => {
    expect(await lastSession(CWD, new Set())).toBeNull()
  })
})
