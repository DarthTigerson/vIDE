import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { lastSession, listSessions, sessionsDir } from '../claudeSessions'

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

describe('listSessions', () => {
  const title = (aiTitle: string) => JSON.stringify({ type: 'ai-title', aiTitle })
  const prompt = (lastPrompt: string) => JSON.stringify({ type: 'last-prompt', lastPrompt })

  it('goes by the last message, not by when the file was touched', async () => {
    mkdirSync(sessionsDir(CWD), { recursive: true })
    const said = (timestamp: string) => JSON.stringify({ type: 'assistant', message: { content: [] }, timestamp })
    save('only-opened', [user, said('2026-01-01T10:00:00Z')], 1)
    save('used', [user, said('2026-01-02T10:00:00Z')], 2)
    expect((await listSessions(CWD)).map((s) => [s.id, s.at])).toEqual([
      ['used', Date.parse('2026-01-02T10:00:00Z')],
      ['only-opened', Date.parse('2026-01-01T10:00:00Z')],
    ])
    expect(await lastSession(CWD, new Set())).toBe('used')
  })

  it('names each by its latest title and last message, newest first', async () => {
    mkdirSync(sessionsDir(CWD), { recursive: true })
    const filler = JSON.stringify({ type: 'attachment', text: 'x'.repeat(200_000) })
    save('long', [user, answer, title('First name'), filler, title('Cart total'), prompt('Add a\n  test')], 1)
    save('untitled', [user, answer, prompt('Say apple')], 2)
    save('bare', [user, answer], 3)
    save('usage-check', [user, prompt('/usage')], 4)
    expect(await listSessions(CWD)).toEqual([
      { id: 'long', title: 'Cart total', detail: 'Add a test', at: 999_000 },
      { id: 'untitled', title: 'Say apple', detail: '', at: 998_000 },
      { id: 'bare', title: 'Untitled session', detail: '', at: 997_000 },
    ])
  })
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
    expect(await lastSession(CWD, new Set(['open']))).toBe('wanted')
  })

  it('finds none in a project without conversations', async () => {
    expect(await lastSession(CWD, new Set())).toBeNull()
    expect(await listSessions(CWD)).toEqual([])
  })
})
