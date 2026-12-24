import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const { turns, images } = vi.hoisted(() => ({ turns: { list: [] as object[] }, images: { list: [] as string[] } }))
vi.mock('../codexSession', () => ({ codexSessionFor: async () => ({ session_id: 's', transcript_path: '/t' }) }))
vi.mock('../codexTurns', () => ({ readTurns: async () => turns.list, imagesSince: async () => images.list }))

import { guardHookResponse } from '../browserGuard'
import { MAX_CODEX_AGENTS, OPEN_TIMEOUT_MS, VIDE_AGENT_SCRIPT, VideAgents, videAgentPrompt, type OpenAgentRequest } from '../videAgent'

const turn = (over = {}) => ({ message: '', error: '', interrupted: false, files: [], startedAt: 0, ...over })

function setup(over: Partial<{ codex: boolean; rocky: boolean; windowOpen: boolean; busy: boolean }> = {}) {
  const opened: OpenAgentRequest[] = []
  const closed: string[] = []
  const written: string[] = []
  const asked: string[] = []
  const watchers: { onData: (d: string) => void; onExit: () => void }[] = []
  const agents = new VideAgents({
    parent: (_w, id) => (id === 'claude-1' || id === 'claude-2' ? { codex: over.codex ?? true, rocky: over.rocky ?? false } : null),
    open: (_w, request) => { opened.push(request); return over.windowOpen ?? true },
    close: (_w, id) => { closed.push(id) },
    writeCodex: (_w, _id, data) => { written.push(data) },
    isCodexBusy: () => over.busy ?? false,
    writeTerminal: (_w, _id, data) => { written.push(data) },
    watchTerminal: (_w, _id, onData, onExit) => {
      const watcher = { onData, onExit }
      watchers.push(watcher)
      return () => { watchers.splice(watchers.indexOf(watcher), 1) }
    },
    askUser: (_w, id) => { asked.push(id) },
  })
  const call = (args: string[], parent: string | undefined = 'claude-1', signal?: AbortSignal) =>
    agents.handle(1, parent, new URLSearchParams(args.map((arg) => ['arg', arg])).toString(), signal)
  const print = (data: string) => [...watchers].forEach((w) => w.onData(data))
  const exit = () => [...watchers].forEach((w) => w.onExit())
  return { agents, call, opened, closed, written, asked, print, exit }
}

const idOf = (answer: string) => answer.split('\n')[0]

beforeEach(() => { vi.useFakeTimers(); turns.list = []; images.list = [] })
afterEach(() => { vi.useRealTimers() })

describe('Codex sub-agents', () => {
  it('opens a row, hands over the task once, and reports back to the waiting command', async () => {
    const { agents, call, opened } = setup()
    const id = idOf(await call(['codex', 'Logo', 'Draw a logo']))
    expect(opened).toEqual([{ id, parentId: 'claude-1', kind: 'codex', name: 'Logo' }])
    expect(agents.takeTask(id)).toMatch(/sub-agent[\s\S]*Draw a logo$/)
    expect(agents.takeTask(id)).toBeUndefined()

    const waiting = call(['wait', id])
    await Promise.resolve()
    expect(agents.isAwaited(id)).toBe(true)
    expect(agents.hasAwaited('claude-1')).toBe(true)
    expect(agents.hasAwaited('claude-2')).toBe(false)

    turns.list = [turn({ message: 'Drew it.', files: ['/p/logo.svg'] })]
    images.list = ['/img/1.png']
    await agents.handleQuiet(id, 7, true)
    const report = await waiting
    expect(report).toContain('finished.')
    expect(report).toContain('Drew it.')
    expect(report).toContain('/p/logo.svg')
    expect(report).toContain('/img/1.png')
    expect(report).toContain(`vide-agent close ${id}`)
    expect(agents.isAwaited(id)).toBe(false)
  })

  it('is Rocky Codex when a Rocky session starts it; terminals stay terminals', async () => {
    const { agents, call, opened } = setup({ rocky: true })
    const id = idOf(await call(['codex', 'Logo', 'x']))
    await call(['terminal', 'Tests', 'npm test'])
    expect(opened.map((request) => request.kind)).toEqual(['rocky-codex', 'terminal'])
    expect(agents.takeTask(id)).toContain('x')
  })

  it('keeps a report that is ready before anyone waits', async () => {
    const { agents, call } = setup()
    const id = idOf(await call(['codex', 'Logo', 'x']))
    agents.takeTask(id)
    turns.list = [turn({ message: 'Quick.' })]
    await agents.handleQuiet(id, 7)
    expect(await call(['wait', id])).toContain('Quick.')
  })

  it('reports a refused model and a stopped turn instead of waiting forever', async () => {
    const { agents, call } = setup()
    const id = idOf(await call(['codex', 'Logo', 'x']))
    agents.takeTask(id)
    turns.list = [turn({ error: 'model is not supported' })]
    await agents.handleQuiet(id, 7)
    expect(await call(['wait', id])).toContain('could not finish: model is not supported')
    turns.list = [...turns.list, turn({ interrupted: true })]
    await agents.handleQuiet(id, 7)
    expect(await call(['wait', id])).toContain('stopped by the user')
  })

  it('does not report while the turn is still open', async () => {
    const { agents, call } = setup()
    const id = idOf(await call(['codex', 'Logo', 'x']))
    agents.takeTask(id)
    const waiting = vi.fn()
    void call(['wait', id]).then(waiting)
    await agents.handleQuiet(id, 7)
    expect(waiting).not.toHaveBeenCalled()
  })

  it('sends a follow-up as one paste, then Enter, and reports only the new turn', async () => {
    const { agents, call, written } = setup()
    const id = idOf(await call(['codex', 'Logo', 'x']))
    agents.takeTask(id)
    expect(await call(['send', id, 'more'])).toMatch(/^error: .*still working/)
    turns.list = [turn({ message: 'First.' })]
    await agents.handleQuiet(id, 7)
    await call(['send', id, 'bigger\nplease'])
    expect(written).toEqual(['\x1b[200~bigger\nplease\x1b[201~'])
    vi.advanceTimersByTime(300)
    expect(written[1]).toBe('\r')
    const waiting = call(['wait', id])
    turns.list = [...turns.list, turn({ message: 'Second.' })]
    await agents.handleQuiet(id, 7)
    expect(await waiting).toContain('Second.')
    expect(await waiting).not.toContain('First.')
  })

  it('asks the user about a folder Codex does not trust yet, once', async () => {
    const { agents, call, asked } = setup()
    const id = idOf(await call(['codex', 'Logo', 'x']))
    agents.takeTask(id)
    agents.handleOutput(id, '1. Trust and cont')
    agents.handleOutput(id, 'inue')
    agents.handleOutput(id, ' redraw')
    expect(asked).toEqual([id])
    expect(await call(['send', id, 'x'])).toContain('waiting for the user')
    agents.handleBusy(id)
    expect(await call(['list'])).toContain('working')
  })

  it('tells Claude when the row is closed, and frees its place', async () => {
    const { agents, call } = setup()
    const id = idOf(await call(['codex', 'Logo', 'x']))
    agents.takeTask(id)
    const waiting = call(['wait', id])
    await Promise.resolve()
    agents.handleExit(id)
    expect(await waiting).toContain('closed before it finished')
    expect(await call(['list'])).toContain('No sub-agents')
  })

  it('limits how many are open', async () => {
    const { call } = setup()
    for (let i = 0; i < MAX_CODEX_AGENTS; i++) await call(['codex', `n${i}`, 'x'])
    expect(await call(['codex', 'extra', 'x'])).toMatch(/^error: 3 codex sub-agents/)
  })

  it('gives up when the window never starts it', async () => {
    const { call, closed } = setup()
    const id = idOf(await call(['codex', 'Logo', 'x']))
    const waiting = call(['wait', id])
    await Promise.resolve()
    vi.advanceTimersByTime(OPEN_TIMEOUT_MS)
    expect(await waiting).toContain('could not open')
    expect(closed).toEqual([id])
  })

  it('leaves one that started right away open', async () => {
    const { agents, call, closed, opened } = setup()
    opened.push = (...requests) => { requests.forEach((r) => agents.takeTask(r.id)); return 1 }
    await call(['codex', 'Logo', 'x'])
    vi.advanceTimersByTime(OPEN_TIMEOUT_MS)
    expect(closed).toEqual([])
  })

  it('only serves Claude sessions, their own agents, and only with Codex on', async () => {
    const { call } = setup()
    const id = idOf(await call(['codex', 'Logo', 'x']))
    expect(await call(['codex', 'a', 'b'], id)).toMatch(/^error: only a Claude session/)
    expect(await call(['list'], undefined)).toContain('Logo')
    expect(await call(['read', 'Logo'])).toContain(id)
    expect(await call(['read', id], 'claude-2')).toMatch(/^error: no open sub-agent/)
    expect(await setup({ codex: false }).call(['codex', 'a', 'b'])).toMatch(/^error: Codex is turned off/)
    expect(await setup({ windowOpen: false }).call(['codex', 'a', 'b'])).toMatch(/^error: .*no longer open/)
  })

  it('stops counting a wait whose command was stopped', async () => {
    const { agents, call } = setup()
    const id = idOf(await call(['codex', 'Logo', 'x']))
    agents.takeTask(id)
    const stop = new AbortController()
    void call(['wait', id], 'claude-1', stop.signal)
    await Promise.resolve()
    stop.abort()
    expect(agents.isAwaited(id)).toBe(false)
  })
})

describe('terminal sub-agents', () => {
  const token = (command: string) => /6973;([0-9a-f]+);/.exec(command)![1]

  it('runs the command and reports its output and exit code, then takes another', async () => {
    const { call, opened, print, written } = setup()
    const id = idOf(await call(['terminal', 'Tests', 'npm test']))
    expect(opened[0]).toMatchObject({ id, kind: 'terminal', name: 'Tests' })
    expect(opened[0].command).toMatch(/^{\nnpm test\n}; printf/)
    const waiting = call(['wait', id])
    print(`2 passed\r\n\x1b]6973;${token(opened[0].command!)};1\x07`)
    expect(await waiting).toMatch(/exit code 1[\s\S]*2 passed/)
    expect(await waiting).toContain(`vide-agent close ${id}`)

    await call(['send', id, 'ls'])
    const again = call(['wait', id])
    print(`a.txt\r\n\x1b]6973;${token(written[0])};0\x07`)
    expect(await again).toMatch(/exit code 0[\s\S]*a\.txt/)
    expect(await again).not.toContain('2 passed')
  })

  it('returns at once for --keep, and can be read later', async () => {
    const { agents, call, print } = setup()
    const started = call(['terminal', '--keep', 'Dev', 'npm run dev'])
    print('ready on 3000\r\n')
    await vi.advanceTimersByTimeAsync(3000)
    const answer = await started
    expect(idOf(answer)).toBe('-')
    expect(answer).toContain('ready on 3000')
    // Claude's done sound is held back while this is true.
    expect(agents.hasAwaited('claude-1')).toBe(false)
    print('GET /\r\n')
    const id = /terminal-[0-9a-f]+/.exec(answer)![0]
    expect(await call(['read', id])).toContain('GET /')
  })

  it('reports a terminal closed early with its last output', async () => {
    const { call, print, exit } = setup()
    const id = idOf(await call(['terminal', 'Tests', 'npm test']))
    const waiting = call(['wait', id])
    print('half way\r\n')
    exit()
    expect(await waiting).toMatch(/closed before it finished[\s\S]*half way/)
  })
})

describe('the vide-agent script', () => {
  it('passes every argument through, reads "-" from stdin, and then waits', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vide-agent-'))
    try {
      writeFileSync(join(dir, 'vide-agent'), VIDE_AGENT_SCRIPT)
      // Stands in for curl: logs its arguments, answers with an id.
      writeFileSync(join(dir, 'curl'), `#!/bin/sh\nprintf '%s\\0' "$@" >> "${dir}/log"\necho codex-1\necho said\n`)
      chmodSync(join(dir, 'vide-agent'), 0o755)
      chmodSync(join(dir, 'curl'), 0o755)
      const out = execFileSync(join(dir, 'vide-agent'), ['codex', 'My "logo"', '-'], {
        input: "line 1\nit's $HOME `x`\n",
        env: { PATH: `${dir}:/usr/bin:/bin`, VIDE_INSTANCE_ID: 'i', VIDE_WINDOW_ID: '1', VIDE_BROWSER_SHIM_SOCK: '/s' },
      }).toString()
      const args = readFileSync(join(dir, 'log'), 'utf8').split('\0').filter((arg) => arg.startsWith('arg='))
      expect(args).toEqual(['arg=codex', 'arg=My "logo"', "arg=line 1\nit's $HOME `x`", 'arg=wait', 'arg=codex-1'])
      expect(out).toBe('said\nsaid\n')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('is not mistaken for opening a web page when the task mentions one', () => {
    const command = "vide-agent codex \"Logo\" - <<'EOF'\nopen https://example.com and copy its logo\nEOF"
    expect(guardHookResponse(JSON.stringify({ tool_input: { command } }))).toEqual({})
  })

  it('only mentions Codex when it is on', () => {
    expect(videAgentPrompt(true)).toContain('OpenAI Codex')
    expect(videAgentPrompt(false)).not.toContain('Codex')
  })

  it('points browser work at Claude\'s own subagents, with or without Codex', () => {
    for (const codex of [true, false]) {
      expect(videAgentPrompt(codex)).toContain('the Agent tool')
      expect(videAgentPrompt(codex)).toContain('Agent Meet')
    }
  })
})
