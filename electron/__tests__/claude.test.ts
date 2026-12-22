import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const { handlers, spawnMock, broadcastEmitMock } = vi.hoisted(() => ({
  handlers: {} as Record<string, (...args: any[]) => void>,
  spawnMock: vi.fn(),
  broadcastEmitMock: vi.fn(),
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: any[]) => unknown) => {
      handlers[channel] = fn
    },
    on: (channel: string, fn: (...args: any[]) => unknown) => {
      handlers[channel] = fn
    },
  },
  BrowserWindow: {
    fromWebContents: (sender: any) => sender,
  },
}))

vi.mock('node-pty', () => ({
  spawn: (...args: unknown[]) => spawnMock(...args),
}))

vi.mock('../mobile', () => ({
  getMobileBroadcaster: () => ({ emit: broadcastEmitMock }),
}))

const { isMultiRepoMock } = vi.hoisted(() => ({ isMultiRepoMock: vi.fn(async () => false) }))
vi.mock('../multiRepoPaths', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../multiRepoPaths')>()),
  isMultiRepoProject: isMultiRepoMock,
}))

const { chatMock, trustedMock, lastSessionMock, listSessionsMock } = vi.hoisted(() => ({ lastSessionMock: vi.fn(), listSessionsMock: vi.fn(), chatMock: vi.fn(), trustedMock: vi.fn(async () => true) }))
vi.mock('../claudeSessions', () => ({ lastSession: lastSessionMock, listSessions: listSessionsMock, sessionsDir: (cwd: string) => cwd }))
vi.mock('../claudeChat', () => ({ CHAT_FLAGS: '--chat-flags', ClaudeChat: function (options: unknown) { return chatMock(options) } }))
vi.mock('../claudeTrust', () => ({ isTrustedFolder: trustedMock }))

import { ClaudeManager, ECHO_WINDOW_MS, IDLE_TIMEOUT_MS } from '../claude'
import { configureCanvasLaunch, setCanvasEnabled } from '../canvas/agents'

beforeEach(() => {
  broadcastEmitMock.mockReset()
})

function fakeWin(id: number) {
  return { id, webContents: { send: vi.fn() }, isDestroyed: () => false }
}

function fakePty() {
  const dataCbs: Array<(d: string) => void> = []
  const exitCbs: Array<(e: { exitCode: number }) => void> = []
  return {
    onData: (cb: (d: string) => void) => { dataCbs.push(cb) },
    onExit: (cb: (e: { exitCode: number }) => void) => { exitCbs.push(cb) },
    kill: vi.fn(),
    write: vi.fn(),
    resize: vi.fn(),
    emitData(d: string) { dataCbs.forEach((cb) => cb(d)) },
    emitExit(exitCode = 0) { exitCbs.forEach((cb) => cb({ exitCode })) },
  }
}

function busyCalls(win: ReturnType<typeof fakeWin>): unknown[][] {
  return (win.webContents.send as ReturnType<typeof vi.fn>).mock.calls.filter(
    (call: unknown[]) => call[0] === 'claude:busy'
  )
}

describe('ClaudeManager claude:spawn (attach mode)', () => {
  beforeEach(() => {
    spawnMock.mockReset()
  })

  function setup() {
    const manager = new ClaudeManager()
    manager.registerHandlers()
    return { manager, spawnHandler: handlers['claude:spawn'] }
  }

  it('reuses the existing process when re-attaching with the same cwd', async () => {
    const { spawnHandler } = setup()
    const win = fakeWin(1)
    const proc = fakePty()
    spawnMock.mockReturnValueOnce(proc)

    await spawnHandler({ sender: win }, '/project/a', 'claude', undefined)
    await spawnHandler({ sender: win }, '/project/a', 'claude', undefined)

    expect(spawnMock).toHaveBeenCalledTimes(1)
    expect(proc.kill).not.toHaveBeenCalled()
  })

  it('spawns a fresh process rooted in the new cwd when the project folder changes', async () => {
    const { spawnHandler } = setup()
    const win = fakeWin(1)
    const procA = fakePty()
    const procB = fakePty()
    spawnMock.mockReturnValueOnce(procA).mockReturnValueOnce(procB)

    await spawnHandler({ sender: win }, '/project/a', 'claude', undefined)
    await spawnHandler({ sender: win }, '/project/b', 'claude', undefined)

    expect(spawnMock).toHaveBeenCalledTimes(2)
    expect(spawnMock.mock.calls[1][2]).toMatchObject({ cwd: '/project/b' })
    expect(procA.kill).toHaveBeenCalled()
  })

  it('spawns claude --resume for resume mode', async () => {
    const { spawnHandler } = setup()
    const win = fakeWin(1)
    const proc = fakePty()
    spawnMock.mockReturnValueOnce(proc)

    await spawnHandler({ sender: win }, '/project/a', 'claude', 'resume')

    expect(spawnMock.mock.calls[0][1][1]).toBe('claude --resume')
  })

  it('keeps window A\'s instance running independent of window B', async () => {
    const { spawnHandler } = setup()
    const winA = fakeWin(1)
    const winB = fakeWin(2)
    const procA = fakePty()
    const procB = fakePty()
    spawnMock.mockReturnValueOnce(procA).mockReturnValueOnce(procB)

    await spawnHandler({ sender: winA }, '/project/a', 'claude', undefined)
    await spawnHandler({ sender: winB }, '/project/b', 'claude', undefined)

    expect(procA.kill).not.toHaveBeenCalled()
    expect(procB.kill).not.toHaveBeenCalled()
    expect(spawnMock).toHaveBeenCalledTimes(2)
  })

  it('keeps two instances in the same window independent of each other', async () => {
    const { spawnHandler } = setup()
    const win = fakeWin(1)
    const procA = fakePty()
    const procB = fakePty()
    spawnMock.mockReturnValueOnce(procA).mockReturnValueOnce(procB)

    await spawnHandler({ sender: win }, '/project/a', 'instance-a', undefined)
    await spawnHandler({ sender: win }, '/project/a', 'instance-b', undefined)

    expect(procA.kill).not.toHaveBeenCalled()
    expect(procB.kill).not.toHaveBeenCalled()
    expect(spawnMock).toHaveBeenCalledTimes(2)
  })

  it('spawns at the size the renderer sent before the process existed (VIDE-26)', async () => {
    const { spawnHandler } = setup()
    const win = fakeWin(1)
    const proc = fakePty()
    spawnMock.mockReturnValueOnce(proc)

    // The renderer's first fit arrives while claude:spawn is still awaiting
    // the multi-repo check, so there is no process to resize yet.
    handlers['claude:resize']({ sender: win }, 'claude', 62.4, 30)
    await spawnHandler({ sender: win }, '/project/a', 'claude', undefined)

    expect(spawnMock.mock.calls[0][2]).toMatchObject({ cols: 62, rows: 30 })
  })

  it('still resizes a running process and defaults to 80x24 with no size sent', async () => {
    const { spawnHandler } = setup()
    const win = fakeWin(1)
    const proc = fakePty()
    spawnMock.mockReturnValueOnce(proc)

    await spawnHandler({ sender: win }, '/project/a', 'claude', undefined)
    expect(spawnMock.mock.calls[0][2]).toMatchObject({ cols: 80, rows: 24 })
    handlers['claude:resize']({ sender: win }, 'claude', 100, 40)
    expect(proc.resize).toHaveBeenCalledWith(100, 40)
  })
})

describe('ClaudeManager claude:spawn failure', () => {
  beforeEach(() => {
    spawnMock.mockReset()
  })

  // Regression coverage for a mobile-relay gap: the win=-1 virtual window
  // has no real BrowserWindow behind it, so a phone-initiated spawn
  // failure (e.g. `claude` not on PATH) needs to reach the phone via the
  // mobile broadcaster, not just `win.webContents.send` — otherwise the
  // phone's terminal just looks permanently blank with no explanation.
  it('broadcasts the "claude not found" error to mobile clients, not just the real window', async () => {
    const manager = new ClaudeManager()
    manager.registerHandlers()
    const win = fakeWin(1)
    spawnMock.mockImplementationOnce(() => {
      throw new Error('ENOENT')
    })

    await handlers['claude:spawn']({ sender: win }, '/project/a', 'claude', undefined)

    const expectedMessage = expect.stringContaining("'claude' not found in PATH")
    expect(win.webContents.send).toHaveBeenCalledWith('claude:data', 'claude', expectedMessage)
    expect(broadcastEmitMock).toHaveBeenCalledWith('claude:data', 'claude', expectedMessage)
  })
})

describe('ClaudeManager busy detection', () => {
  beforeEach(() => {
    spawnMock.mockReset()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function setup() {
    const manager = new ClaudeManager()
    manager.registerHandlers()
    return { spawnHandler: handlers['claude:spawn'], writeHandler: handlers['claude:write'] }
  }

  async function spawnClaude(instanceId = 'claude') {
    const { spawnHandler, writeHandler } = setup()
    const win = fakeWin(1)
    const proc = fakePty()
    spawnMock.mockReturnValueOnce(proc)
    await spawnHandler({ sender: win }, '/project/a', instanceId, undefined)
    return { win, proc, writeHandler }
  }

  it('output with no recent input write marks busy immediately', async () => {
    const { win, proc } = await spawnClaude()
    proc.emitData('generating a response...')
    expect(busyCalls(win)).toEqual([['claude:busy', 'claude', true]])
  })

  it('output arriving within ECHO_WINDOW_MS of our own write is treated as an echo, not busy', async () => {
    const { win, proc, writeHandler } = await spawnClaude()
    writeHandler({ sender: win }, 'claude', 'h')
    vi.advanceTimersByTime(ECHO_WINDOW_MS - 50)
    proc.emitData('h') // the CLI echoing the keystroke back to redraw its input box

    expect(busyCalls(win)).toEqual([])
  })

  it('output arriving after ECHO_WINDOW_MS of our own write still counts as real activity', async () => {
    const { win, proc, writeHandler } = await spawnClaude()
    writeHandler({ sender: win }, 'claude', 'h')
    vi.advanceTimersByTime(ECHO_WINDOW_MS + 50)
    proc.emitData('some real output')

    expect(busyCalls(win)).toEqual([['claude:busy', 'claude', true]])
  })

  it('busy clears itself IDLE_TIMEOUT_MS after the last non-echo output', async () => {
    const { win, proc } = await spawnClaude()
    proc.emitData('chunk 1')
    vi.advanceTimersByTime(IDLE_TIMEOUT_MS)

    expect(busyCalls(win)).toEqual([
      ['claude:busy', 'claude', true],
      ['claude:busy', 'claude', false],
    ])
  })

  it('further output resets the idle timer instead of stacking a stale one', async () => {
    const { win, proc } = await spawnClaude()
    proc.emitData('chunk 1')
    vi.advanceTimersByTime(IDLE_TIMEOUT_MS - 200)
    proc.emitData('chunk 2') // resets the countdown
    vi.advanceTimersByTime(300) // past chunk 1's original deadline, not chunk 2's

    expect(busyCalls(win)).toEqual([['claude:busy', 'claude', true]])

    vi.advanceTimersByTime(IDLE_TIMEOUT_MS)
    expect(busyCalls(win)).toEqual([
      ['claude:busy', 'claude', true],
      ['claude:busy', 'claude', false],
    ])
  })

  it('does not send duplicate busy:true events while continuously active', async () => {
    const { win, proc } = await spawnClaude()
    proc.emitData('chunk 1')
    vi.advanceTimersByTime(100)
    proc.emitData('chunk 2')

    expect(busyCalls(win)).toEqual([['claude:busy', 'claude', true]])
  })

  it('process exit clears busy', async () => {
    const { win, proc } = await spawnClaude()
    proc.emitData('chunk 1')
    proc.emitExit()

    expect(busyCalls(win)).toEqual([
      ['claude:busy', 'claude', true],
      ['claude:busy', 'claude', false],
    ])
  })

  it('stays busy while the user types during a run, though their echoes hide the output', async () => {
    const { win, proc, writeHandler } = await spawnClaude()
    proc.emitData('working')
    for (let t = 0; t < IDLE_TIMEOUT_MS * 2; t += 150) {
      writeHandler({ sender: win }, 'claude', 'a')
      vi.advanceTimersByTime(150)
      proc.emitData('a + spinner')
    }
    expect(busyCalls(win)).toEqual([['claude:busy', 'claude', true]])
  })

  it('tracks busy independently for two concurrent instances in the same window', async () => {
    const { spawnHandler } = setup()
    const win = fakeWin(1)
    const procA = fakePty()
    const procB = fakePty()
    spawnMock.mockReturnValueOnce(procA).mockReturnValueOnce(procB)
    await spawnHandler({ sender: win }, '/project/a', 'instance-a', undefined)
    await spawnHandler({ sender: win }, '/project/a', 'instance-b', undefined)

    procA.emitData('a is generating')
    expect(busyCalls(win)).toEqual([['claude:busy', 'instance-a', true]])

    procB.emitData('b is generating')
    expect(busyCalls(win)).toEqual([
      ['claude:busy', 'instance-a', true],
      ['claude:busy', 'instance-b', true],
    ])

    vi.advanceTimersByTime(IDLE_TIMEOUT_MS)
    expect(busyCalls(win)).toEqual([
      ['claude:busy', 'instance-a', true],
      ['claude:busy', 'instance-b', true],
      ['claude:busy', 'instance-a', false],
      ['claude:busy', 'instance-b', false],
    ])
  })
})

describe('ClaudeManager claude:kill', () => {
  beforeEach(() => {
    spawnMock.mockReset()
  })

  it('kills only the targeted instance, leaving a sibling instance running', async () => {
    const manager = new ClaudeManager()
    manager.registerHandlers()
    const win = fakeWin(1)
    const procA = fakePty()
    const procB = fakePty()
    spawnMock.mockReturnValueOnce(procA).mockReturnValueOnce(procB)

    await handlers['claude:spawn']({ sender: win }, '/project/a', 'instance-a', undefined)
    await handlers['claude:spawn']({ sender: win }, '/project/a', 'instance-b', undefined)
    handlers['claude:kill']({ sender: win }, 'instance-a')

    expect(procA.kill).toHaveBeenCalled()
    expect(procB.kill).not.toHaveBeenCalled()
  })

  it('is a no-op for an unknown instance id', async () => {
    const manager = new ClaudeManager()
    manager.registerHandlers()
    const win = fakeWin(1)

    expect(() => handlers['claude:kill']({ sender: win }, 'nonexistent')).not.toThrow()
  })
})

describe('ClaudeManager browser-open shim env', () => {
  beforeEach(() => {
    spawnMock.mockReset()
  })

  function fakeShim() {
    return {
      getSpawnEnv: vi.fn((windowId: number) => ({
        VIDE_WINDOW_ID: String(windowId),
        VIDE_BROWSER_SHIM_SOCK: '/tmp/sock',
        VIDE_BROWSER_SHIM_BIN: '/shim/bin',
        PATH: '/shim/bin:/usr/bin',
      })),
    }
  }

  it('merges the browser-open shim env vars into a claude spawn, keyed by that spawn\'s window', async () => {
    const shim = fakeShim()
    const manager = new ClaudeManager(shim)
    manager.registerHandlers()
    const win = fakeWin(9)
    const proc = fakePty()
    spawnMock.mockReturnValueOnce(proc)

    await handlers['claude:spawn']({ sender: win }, '/project/a', 'claude', undefined)

    expect(shim.getSpawnEnv).toHaveBeenCalledWith(9)
    expect(spawnMock.mock.calls[0][2].env).toMatchObject({
      VIDE_WINDOW_ID: '9',
      VIDE_BROWSER_SHIM_SOCK: '/tmp/sock',
      PATH: '/shim/bin:/usr/bin',
    })
  })

  // The spawned shell is a login shell (`-lic`), which re-derives PATH from
  // scratch via macOS's path_helper — clobbering whatever we set in `env`
  // before the shell body even runs, so /usr/bin/open always wins over our
  // shim dir if we rely on the env var alone. Re-exporting PATH inside the
  // command string itself runs after that clobbering, so our shim dir wins.
  it('re-prepends the shim bin dir to PATH inside the command string, after the login shell would otherwise clobber it', async () => {
    const shim = fakeShim()
    const manager = new ClaudeManager(shim)
    manager.registerHandlers()
    const win = fakeWin(9)
    const proc = fakePty()
    spawnMock.mockReturnValueOnce(proc)

    await handlers['claude:spawn']({ sender: win }, '/project/a', 'claude', undefined)

    const command = spawnMock.mock.calls[0][1][1]
    expect(command).toMatch(/^export PATH="\/shim\/bin:\$PATH"; claude( |$)/)
  })

  it('checks shell commands with the browser guard, next to the session hook', async () => {
    const manager = new ClaudeManager(fakeShim())
    manager.registerHandlers()
    spawnMock.mockReturnValueOnce(fakePty())

    await handlers['claude:spawn']({ sender: fakeWin(9) }, '/project/a', 'claude', undefined)

    const settings = JSON.parse(spawnMock.mock.calls[0][1][1].match(/--settings '([^']*)'/)[1])
    expect(settings.hooks.PreToolUse[0].matcher).toBe('Bash')
    expect(settings.hooks.PreToolUse[0].hooks[0].command).toContain('/guard-command || true')
  })
})

describe('ClaudeManager session restore', () => {
  const fs = require('fs') as typeof import('fs')
  const os = require('os') as typeof import('os')
  const path = require('path') as typeof import('path')
  let dir: string

  beforeEach(() => {
    spawnMock.mockReset()
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vide-claude-sessions-'))
    // spawn() forwards process.env, so a run from inside a vIDE Claude panel
    // would otherwise see that panel's own session file here.
    vi.stubEnv('VIDE_CLAUDE_SESSION_FILE', '')
    delete process.env.VIDE_CLAUDE_SESSION_FILE
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  function setup() {
    const manager = new ClaudeManager(undefined, path.join(dir, 'sessions'))
    manager.registerHandlers()
    return { spawnHandler: handlers['claude:spawn'] }
  }
  function record(instanceId: string, payload: Record<string, unknown>) {
    fs.writeFileSync(path.join(dir, 'sessions', `${instanceId}.json`), JSON.stringify(payload))
  }
  function spawnedCommand(call = 0): string {
    return spawnMock.mock.calls[call][1][1]
  }
  function spawnedEnv(call = 0): Record<string, string> {
    return spawnMock.mock.calls[call][2].env
  }

  it('creates the session directory', async () => {
    setup()
    expect(fs.existsSync(path.join(dir, 'sessions'))).toBe(true)
  })

  it('passes a SessionStart hook and the per-instance session file to every spawn', async () => {
    const { spawnHandler } = setup()
    spawnMock.mockReturnValue(fakePty())

    await spawnHandler({ sender: fakeWin(1) }, '/p', 'inst-1', undefined)

    const cmd = spawnedCommand()
    expect(cmd).toContain(`--settings '`)
    expect(cmd).toContain('SessionStart')
    expect(cmd).toContain('cat > \\"$VIDE_CLAUDE_SESSION_FILE\\"')
    expect(spawnedEnv().VIDE_CLAUDE_SESSION_FILE).toBe(path.join(dir, 'sessions', 'inst-1.json'))
  })

  it('resumes the recorded conversation when restoring an instance whose transcript exists', async () => {
    const { spawnHandler } = setup()
    spawnMock.mockReturnValue(fakePty())
    const transcript = path.join(dir, 'abc-123.jsonl')
    fs.writeFileSync(transcript, '{}\n')
    record('inst-1', { session_id: 'abc-123', transcript_path: transcript })

    await spawnHandler({ sender: fakeWin(1) }, '/p', 'inst-1', undefined)

    expect(spawnedCommand()).toMatch(/^claude --resume abc-123 --settings /)
  })

  it('starts fresh when the recorded transcript no longer exists (e.g. /clear with no new message)', async () => {
    const { spawnHandler } = setup()
    spawnMock.mockReturnValue(fakePty())
    record('inst-1', { session_id: 'abc-123', transcript_path: path.join(dir, 'missing.jsonl') })

    await spawnHandler({ sender: fakeWin(1) }, '/p', 'inst-1', undefined)

    expect(spawnedCommand()).toMatch(/^claude --settings /)
  })

  it('starts fresh when nothing was recorded or the record is corrupt', async () => {
    const { spawnHandler } = setup()
    spawnMock.mockReturnValue(fakePty())
    record('inst-2', { nope: true })
    fs.writeFileSync(path.join(dir, 'sessions', 'inst-3.json'), '{not json')

    await spawnHandler({ sender: fakeWin(1) }, '/p', 'inst-1', undefined)
    await spawnHandler({ sender: fakeWin(1) }, '/p', 'inst-2', undefined)
    await spawnHandler({ sender: fakeWin(1) }, '/p', 'inst-3', undefined)

    for (const call of [0, 1, 2]) expect(spawnedCommand(call)).toMatch(/^claude --settings /)
  })

  it('never puts an unsafe recorded session id into the shell command', async () => {
    const { spawnHandler } = setup()
    spawnMock.mockReturnValue(fakePty())
    const transcript = path.join(dir, 't.jsonl')
    fs.writeFileSync(transcript, '{}\n')
    record('inst-1', { session_id: 'x; rm -rf ~', transcript_path: transcript })

    await spawnHandler({ sender: fakeWin(1) }, '/p', 'inst-1', undefined)

    expect(spawnedCommand()).not.toContain('rm -rf')
    expect(spawnedCommand()).toMatch(/^claude --settings /)
  })

  it('does not record sessions for an instance id that is not a safe filename', async () => {
    const { spawnHandler } = setup()
    spawnMock.mockReturnValue(fakePty())

    await spawnHandler({ sender: fakeWin(1) }, '/p', '../escape', undefined)

    expect(spawnedCommand()).toBe('claude')
    expect(spawnedEnv().VIDE_CLAUDE_SESSION_FILE).toBeUndefined()
  })

  it('keeps explicit continue/resume modes but still records the session they land on', async () => {
    const { spawnHandler } = setup()
    spawnMock.mockReturnValue(fakePty())
    const transcript = path.join(dir, 't.jsonl')
    fs.writeFileSync(transcript, '{}\n')
    record('inst-1', { session_id: 'abc-123', transcript_path: transcript })

    await spawnHandler({ sender: fakeWin(1) }, '/p', 'inst-1', 'resume')

    expect(spawnedCommand()).toMatch(/^claude --resume --settings /)
  })
})

describe('ClaudeManager Rocky Code launch', () => {
  const fs = require('fs') as typeof import('fs')
  const os = require('os') as typeof import('os')
  const path = require('path') as typeof import('path')
  let dir: string

  beforeEach(() => {
    spawnMock.mockReset()
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vide-rocky-sessions-'))
  })
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  function setup() {
    const manager = new ClaudeManager(undefined, path.join(dir, 'sessions'))
    manager.registerHandlers()
    return { spawnHandler: handlers['claude:spawn'] }
  }
  function spawnedCommand(call = 0): string {
    return spawnMock.mock.calls[call][1][1]
  }
  function spawnedEnv(call = 0): Record<string, string> {
    return spawnMock.mock.calls[call][2].env
  }

  it.each([undefined, 'new', 'continue', 'resume'])('adds the Rocky flags and env for a rocky spawn in %s mode', async (mode) => {
    const { spawnHandler } = setup()
    spawnMock.mockReturnValue(fakePty())

    await spawnHandler({ sender: fakeWin(1) }, '/p', 'inst-1', mode, 'rocky')

    expect(spawnedCommand()).toContain(' --model opus --append-system-prompt "$VIDE_ROCKY_PROMPT" --agents "$VIDE_ROCKY_AGENTS"')
    expect(spawnedEnv().VIDE_ROCKY_PROMPT).toContain('Rocky')
    // Rocky spinner settings ride in the same --settings as the session hook.
    expect(spawnedCommand()).toMatch(/--settings '\{"hooks":.*"spinnerVerbs":/)
    expect(Object.keys(JSON.parse(spawnedEnv().VIDE_ROCKY_AGENTS))).toEqual(['scout', 'worker'])
  })

  it('keeps the Rocky flags when restoring a recorded rocky conversation', async () => {
    const { spawnHandler } = setup()
    spawnMock.mockReturnValue(fakePty())
    const transcript = path.join(dir, 'abc-123.jsonl')
    fs.writeFileSync(transcript, '{}\n')
    fs.writeFileSync(path.join(dir, 'sessions', 'inst-1.json'), JSON.stringify({ session_id: 'abc-123', transcript_path: transcript }))

    await spawnHandler({ sender: fakeWin(1) }, '/p', 'inst-1', undefined, 'rocky')

    expect(spawnedCommand()).toMatch(/^claude --resume abc-123 --settings .* --model opus --append-system-prompt /)
  })

  it('leaves plain Claude spawns without Rocky flags or env', async () => {
    const { spawnHandler } = setup()
    spawnMock.mockReturnValue(fakePty())

    await spawnHandler({ sender: fakeWin(1) }, '/p', 'inst-1', undefined, 'claude')

    expect(spawnedCommand()).not.toContain('--model opus')
    expect(spawnedCommand()).not.toContain('spinnerVerbs')
    // Compared to the inherited env so this holds when run from a Rocky session.
    expect(spawnedEnv().VIDE_ROCKY_PROMPT).toBe(process.env.VIDE_ROCKY_PROMPT)
    expect(spawnedEnv().VIDE_ROCKY_AGENTS).toBe(process.env.VIDE_ROCKY_AGENTS)
  })

  describe('multi-repo paths instruction', () => {
    afterEach(() => isMultiRepoMock.mockResolvedValue(false))

    it('asks plain Claude for absolute paths when the project holds several repos', async () => {
      isMultiRepoMock.mockResolvedValue(true)
      const { spawnHandler } = setup()
      spawnMock.mockReturnValue(fakePty())
      await spawnHandler({ sender: fakeWin(1) }, '/p', 'inst-1', undefined, 'claude')
      expect(isMultiRepoMock).toHaveBeenCalledWith('/p')
      expect(spawnedCommand()).toContain(' --append-system-prompt "$VIDE_SYSTEM_PROMPT"')
      expect(spawnedEnv().VIDE_SYSTEM_PROMPT).toContain('full absolute path')
    })

    it('adds nothing for a single-repo project', async () => {
      const { spawnHandler } = setup()
      spawnMock.mockReturnValue(fakePty())
      await spawnHandler({ sender: fakeWin(1) }, '/p', 'inst-1', undefined, 'claude')
      expect(spawnedCommand()).not.toContain('--append-system-prompt')
      expect(spawnedEnv().VIDE_SYSTEM_PROMPT).toBe(process.env.VIDE_SYSTEM_PROMPT)
    })

    it("joins it to Rocky's prompt instead of passing a second flag", async () => {
      isMultiRepoMock.mockResolvedValue(true)
      const { spawnHandler } = setup()
      spawnMock.mockReturnValue(fakePty())
      await spawnHandler({ sender: fakeWin(1) }, '/p', 'inst-1', undefined, 'rocky')
      expect(spawnedCommand().match(/--append-system-prompt/g)).toHaveLength(1)
      expect(spawnedEnv().VIDE_ROCKY_PROMPT).toContain('Rocky')
      expect(spawnedEnv().VIDE_ROCKY_PROMPT).toContain('full absolute path')
    })
  })
})

describe('ClaudeManager subagents', () => {
  it('reports a hook event to the window for the instance it came from, and clears on exit', () => {
    spawnMock.mockReset()
    const proc = fakePty()
    spawnMock.mockReturnValue(proc)
    const routes: Record<string, (windowId: number, body: string, instanceId?: string) => Promise<unknown>> = {}
    const manager = new ClaudeManager({
      getSpawnEnv: () => ({ VIDE_BROWSER_SHIM_BIN: '/bin-dir' }),
      registerRoute: (url, handler) => { routes[url] = handler },
    })
    manager.registerHandlers()
    const win = fakeWin(1)
    manager.spawn(win as any, '/proj', 'inst-1')

    const settings = JSON.parse(spawnMock.mock.calls[0][1][1].match(/--settings '([^']*)'/)[1])
    expect(Object.keys(settings.hooks)).toEqual(expect.arrayContaining(['PreToolUse', 'SubagentStart', 'SubagentStop', 'Stop']))
    expect(spawnMock.mock.calls[0][2].env.VIDE_INSTANCE_ID).toBe('inst-1')

    const body = JSON.stringify({ hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'Explore' })
    void routes['/claude-event'](1, body, 'other')
    expect(win.webContents.send).not.toHaveBeenCalled()
    void routes['/claude-event'](1, body, 'inst-1')
    expect(win.webContents.send).toHaveBeenLastCalledWith('claude:subagents', 'inst-1', [
      { id: 'a1', type: 'Explore', description: '', status: 'running' },
    ])
    proc.emitExit()
    expect(win.webContents.send).toHaveBeenCalledWith('claude:subagents', 'inst-1', [])
  })
})

describe('ClaudeManager done signal', () => {
  beforeEach(() => { vi.useFakeTimers(); spawnMock.mockReset() })
  afterEach(() => vi.useRealTimers())

  function session() {
    const proc = fakePty()
    spawnMock.mockReturnValue(proc)
    let route: (windowId: number, body: string, instanceId?: string) => Promise<unknown>
    const manager = new ClaudeManager({ getSpawnEnv: () => ({}), registerRoute: (_url, handler) => { route = handler } })
    manager.registerHandlers()
    const win = fakeWin(1)
    manager.spawn(win as any, '/proj', 'i1')
    const hook = (hook_event_name: string, extra = {}) => void route(1, JSON.stringify({ hook_event_name, ...extra }), 'i1')
    const dones = () => win.webContents.send.mock.calls.filter((c: unknown[]) => c[0] === 'claude:done').length
    const output = () => { proc.emitData('x'); proc.emitData('y') }
    const settle = () => vi.advanceTimersByTime(IDLE_TIMEOUT_MS)
    const approvals = () => win.webContents.send.mock.calls.filter((c: unknown[]) => c[0] === 'claude:approval').length
    return { proc, hook, dones, approvals, output, settle }
  }

  it('stays silent for output that is not a turn: launch banner, resize repaint', () => {
    const { output, settle, dones } = session()
    output(); settle(); output(); settle()
    expect(dones()).toBe(0)
  })

  it('fires once per turn, after the output settles', () => {
    const { hook, output, settle, dones } = session()
    output(); hook('Stop', { background_tasks: [] })
    expect(dones()).toBe(0)
    settle()
    expect(dones()).toBe(1)
    output(); settle()
    expect(dones()).toBe(1)
  })

  it('fires right away when the output had already settled', () => {
    const { hook, dones } = session()
    hook('Stop')
    expect(dones()).toBe(1)
  })

  it('fires once when a Stop hook sends Claude back to work', () => {
    const { hook, output, settle, dones } = session()
    output(); hook('Stop'); vi.advanceTimersByTime(500)
    output(); vi.advanceTimersByTime(1000); output(); hook('Stop')
    settle()
    expect(dones()).toBe(1)
  })

  it('waits for subagents, but not for a background shell', () => {
    const { hook, dones } = session()
    hook('Stop', { background_tasks: [{ id: 'a', type: 'subagent', status: 'running' }] })
    expect(dones()).toBe(0)
    hook('Stop', { background_tasks: [{ id: 'b', type: 'shell', status: 'running' }] })
    expect(dones()).toBe(1)
  })

  it('tells a permission prompt apart from a finished turn, and is silent for quitting', () => {
    const { proc, hook, output, dones, approvals } = session()
    hook('Notification')
    expect([approvals(), dones()]).toEqual([1, 0])
    output(); hook('Stop'); proc.emitExit()
    expect([approvals(), dones()]).toEqual([1, 0])
  })
})

describe('ClaudeManager codex sessions', () => {
  it('runs the Codex CLI without any of Claude\'s flags, on every mode', () => {
    const manager = new ClaudeManager({ getSpawnEnv: () => ({ VIDE_BROWSER_SHIM_BIN: '/bin-dir' }) })
    const win = fakeWin(1)
    const commandFor = (mode: 'new' | 'continue' | 'resume') => {
      spawnMock.mockReset()
      spawnMock.mockReturnValue(fakePty())
      manager.spawn(win as any, '/proj', 'c1', mode, 'codex', true)
      return spawnMock.mock.calls[0][1][1] as string
    }
    expect(commandFor('new')).toMatch(/^export PATH="\/bin-dir:\$PATH"; codex \$\(/)
    expect(commandFor('continue')).toContain('codex resume --last ')
    expect(commandFor('resume')).toContain('codex resume $(')
    for (const mode of ['new', 'continue', 'resume'] as const) {
      expect(commandFor(mode)).not.toMatch(/claude|--settings|--append-system-prompt/)
      expect(commandFor(mode)).toContain('--no-daemon')
    }
  })

  it("gives Rocky Codex Rocky's voice on every mode, and nothing of Claude's", () => {
    const manager = new ClaudeManager()
    for (const mode of ['new', 'continue', 'resume', 'attach'] as const) {
      spawnMock.mockReset()
      spawnMock.mockReturnValue(fakePty())
      manager.spawn(fakeWin(1) as any, '/proj', `rc-${mode}`, mode, 'rocky-codex', true)
      const [, args, options] = spawnMock.mock.calls[0]
      expect(args[1]).toMatch(/^codex .*-c "\$VIDE_ROCKY_CODEX_CONFIG"$/)
      expect(args[1]).not.toMatch(/claude|--settings|--model/)
      const config = options.env.VIDE_ROCKY_CODEX_CONFIG as string
      expect(config).toMatch(/^developer_instructions="/)
      const prompt = JSON.parse(config.slice(config.indexOf('=') + 1))
      expect(prompt).toContain('You are Rocky Codex')
      expect(prompt).toContain('full absolute path')
      expect(prompt).not.toContain('DELEGATION')
    }
  })

  it('gives Codex the vide-canvas MCP server while Canvas is on, and not when it is off', () => {
    configureCanvasLaunch({ dataDir: '/data', scriptPath: '/out/canvasMcpServer.js', execPath: '/vide' })
    const spawnCodex = (kind: string) => {
      spawnMock.mockReset()
      spawnMock.mockReturnValue(fakePty())
      new ClaudeManager().spawn(fakeWin(1) as any, '/proj', kind, 'new', kind)
      const [, args, options] = spawnMock.mock.calls[0]
      return { command: args[1] as string, env: options.env as Record<string, string> }
    }
    try {
      setCanvasEnabled(true)
      for (const kind of ['codex', 'rocky-codex']) {
        const { command, env } = spawnCodex(kind)
        expect(command).toContain('-c "$VIDE_CODEX_CANVAS_COMMAND" -c "$VIDE_CODEX_CANVAS_ARGS" -c "$VIDE_CODEX_CANVAS_ENV"')
        expect(env.VIDE_CODEX_CANVAS_COMMAND).toBe('mcp_servers.vide-canvas.command="/vide"')
        expect(env.VIDE_CODEX_CANVAS_ARGS).toBe('mcp_servers.vide-canvas.args=["/out/canvasMcpServer.js"]')
        expect(env.VIDE_CODEX_CANVAS_ENV).toContain('VIDE_CANVAS_DATA_DIR="/data"')
      }
      const claude = spawnCodex('claude')
      expect(claude.command).not.toContain('VIDE_CODEX_CANVAS')
      // Per launch for Claude too; it takes several values, so a flag must follow, never a positional.
      expect(claude.command).toMatch(/^claude --mcp-config "\$VIDE_CANVAS_MCP_CONFIG"( --|$)/)
      const server = JSON.parse(claude.env.VIDE_CANVAS_MCP_CONFIG).mcpServers['vide-canvas']
      expect(server).toMatchObject({ type: 'stdio', command: '/vide', args: ['/out/canvasMcpServer.js'] })
      expect(server.env.VIDE_CANVAS_DATA_DIR).toBe('/data')
      setCanvasEnabled(false)
      expect(spawnCodex('codex').command).not.toContain('VIDE_CODEX_CANVAS')
      expect(spawnCodex('claude').command).not.toContain('--mcp-config')
    } finally {
      setCanvasEnabled(false)
    }
  })

  it('sends done and approval on Codex notifications, not on other output or from a Claude session', () => {
    const manager = new ClaudeManager()
    const win = fakeWin(1)
    const events = () => win.webContents.send.mock.calls.filter((c: unknown[]) => c[0] === 'claude:done' || c[0] === 'claude:approval')
    for (const kind of ['codex', 'rocky-codex', 'claude']) {
      let onData: (data: string) => void = () => {}
      spawnMock.mockReset()
      spawnMock.mockReturnValue({ ...fakePty(), onData: (cb: typeof onData) => { onData = cb } })
      manager.spawn(win as any, '/proj', kind, 'new', kind)
      onData('working\x07')
      onData('\x1b]9;Approval requested: ls\x07')
      onData('\x1b]9;all done\x07')
    }
    expect(events()).toEqual([
      ['claude:approval', 'codex'], ['claude:done', 'codex'],
      ['claude:approval', 'rocky-codex'], ['claude:done', 'rocky-codex'],
    ])
  })
})

describe('ClaudeManager agentParent', () => {
  it('lets Claude and Rocky start sub-agents, and tells them apart', () => {
    const manager = new ClaudeManager()
    for (const kind of ['claude', 'rocky', 'rocky-codex']) {
      spawnMock.mockReturnValueOnce(fakePty())
      manager.spawn(fakeWin(1) as any, '/p', kind, 'attach', kind, false, true)
    }
    expect(manager.agentParent(1, 'claude')).toEqual({ codex: true, rocky: false })
    expect(manager.agentParent(1, 'rocky')).toEqual({ codex: true, rocky: true })
    expect(manager.agentParent(1, 'rocky-codex')).toBeNull()
  })

  it('starts Rocky Codex with both its voice and its task', () => {
    const manager = new ClaudeManager()
    manager.setAgents({ takeTask: () => 'Draw it', handleBusy: () => {} } as any)
    spawnMock.mockReset()
    spawnMock.mockReturnValueOnce(fakePty())
    manager.spawn(fakeWin(1) as any, '/p', 'rc', 'attach', 'rocky-codex')
    const [, args, options] = spawnMock.mock.calls[0] as any
    expect(args[1]).toMatch(/-c "\$VIDE_ROCKY_CODEX_CONFIG" -- "\$VIDE_CODEX_TASK"$/)
    expect(options.env.VIDE_CODEX_TASK).toBe('Draw it')
    expect(options.env.VIDE_SUB_AGENT).toBe('1')
  })
})

describe('ClaudeManager opening a conversation that runs in the background', () => {
  const REFUSAL = 'Your most recent conversation is running in the background (session fa82a462-e83b-4903-af64-fddc41ec42d9). Use `claude agents` to find and attach to it.\r\n'

  beforeEach(() => {
    spawnMock.mockReset()
  })

  async function launch(kind = 'claude') {
    new ClaudeManager().registerHandlers()
    const win = fakeWin(1)
    const first = fakePty()
    const second = fakePty()
    spawnMock.mockReturnValueOnce(first).mockReturnValueOnce(second)
    await handlers['claude:spawn']({ sender: win }, '/p', 'inst-1', 'continue', kind)
    return { win, first, second }
  }

  it.each(['claude', 'rocky'])('attaches to it when %s refuses to continue', async (kind) => {
    const { first } = await launch(kind)
    first.emitData(REFUSAL)
    first.emitExit(1)

    expect(spawnMock).toHaveBeenCalledTimes(2)
    expect(spawnMock.mock.calls[1][1][1]).toBe('claude attach fa82a462')
    expect(spawnMock.mock.calls[1][2]).toMatchObject({ cwd: '/p' })
  })

  it('does not try again when attaching fails', async () => {
    const { first, second } = await launch()
    first.emitData(REFUSAL)
    first.emitExit(1)
    second.emitData(REFUSAL)
    second.emitExit(1)

    expect(spawnMock).toHaveBeenCalledTimes(2)
  })

  it('ignores the message in a conversation, a normal quit and other errors', async () => {
    const conversation = await launch()
    conversation.first.emitData('x'.repeat(9000))
    conversation.first.emitData(REFUSAL)
    conversation.first.emitExit(1)
    const quit = await launch()
    quit.first.emitData(REFUSAL)
    quit.first.emitExit(0)
    const other = await launch()
    other.first.emitData('No conversation found to continue')
    other.first.emitExit(1)

    expect(spawnMock).toHaveBeenCalledTimes(3)
  })

  it('does not reopen a session that was closed', async () => {
    const { win, first } = await launch()
    first.emitData(REFUSAL)
    handlers['claude:kill']({ sender: win }, 'inst-1')
    first.emitExit(1)

    expect(spawnMock).toHaveBeenCalledTimes(1)
  })
})

describe('ClaudeManager chat view', async () => {
  const fs = await import('fs')
  const os = await import('os')
  const path = await import('path')
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vide-chat-'))
    spawnMock.mockReset().mockImplementation(() => fakePty())
    chatMock.mockReset().mockImplementation(() => ({ pid: 1, kill: vi.fn(), write: vi.fn(), resize: vi.fn(), replay: vi.fn(), modeFlag: ' --permission-mode manual' }))
    trustedMock.mockReset().mockResolvedValue(true)
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  function session() {
    new ClaudeManager(undefined, dir).registerHandlers()
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify({ session_id: 'abc-123', transcript_path: path.join(dir, 'a.json') }))
    const win = fakeWin(90)
    return {
      win,
      chat: () => handlers['claude:chat-spawn']({ sender: win }, '/project', 'a', 'claude'),
      terminal: () => handlers['claude:spawn']({ sender: win }, '/project', 'a', 'attach', 'claude'),
    }
  }

  it('hands the conversation over in both directions, stopping the other view', async () => {
    const { chat, terminal } = session()
    await terminal()
    const pty = spawnMock.mock.results[0].value
    await chat()
    expect(pty.kill).toHaveBeenCalled()
    expect(chatMock.mock.calls[0][0].command).toMatch(/claude --resume abc-123 .*--chat-flags$/)
    await terminal()
    expect(chatMock.mock.results[0].value.kill).toHaveBeenCalled()
    // In the mode picked in the chat, not the user's default one.
    expect(spawnMock.mock.calls[1][1][1]).toMatch(/claude --resume abc-123 .*--permission-mode manual$/)
  })

  it('only sends the conversation again when the window reloads', async () => {
    const { chat } = session()
    await chat()
    await chat()
    expect(chatMock).toHaveBeenCalledOnce()
    expect(chatMock.mock.results[0].value.replay).toHaveBeenCalled()
  })

  it('ignores what a replaced chat still reports', async () => {
    const { win, chat, terminal } = session()
    await chat()
    const { emit, onExit } = chatMock.mock.calls[0][0]
    await terminal()
    win.webContents.send.mockClear()
    emit({ type: 'exit', message: 'x' })
    onExit()
    expect(win.webContents.send).not.toHaveBeenCalled()
  })

  it('moves a chat to the last conversation that is not open', async () => {
    const { win, chat } = session()
    await chat()
    fs.writeFileSync(path.join(dir, 'old-1.jsonl'), '')
    const next = (sessionId?: string) => handlers['claude:chat-continue']({ sender: win }, dir, 'a', 'claude', false, sessionId)
    lastSessionMock.mockResolvedValue(null)
    expect(await next()).toBe(false)
    expect(chatMock.mock.results[0].value.kill).not.toHaveBeenCalled()

    lastSessionMock.mockResolvedValue('old-1')
    expect(await next()).toBe(true)
    expect(lastSessionMock).toHaveBeenLastCalledWith(dir, new Map([['abc-123', 'a']]))
    expect(chatMock.mock.results[0].value.kill).toHaveBeenCalled()
    expect(chatMock.mock.calls[1][0].command).toMatch(/claude --resume old-1 .*--chat-flags$/)
  })

  it('moves a chat to a picked conversation, unless it is open or gone', async () => {
    const { win, chat } = session()
    await chat()
    fs.writeFileSync(path.join(dir, 'old-1.jsonl'), '')
    fs.writeFileSync(path.join(dir, 'abc-123.jsonl'), '')
    const pick = (sessionId: string) => handlers['claude:chat-continue']({ sender: win }, dir, 'a', 'claude', false, sessionId)
    expect(await pick('abc-123')).toBe(false)
    expect(await pick('gone')).toBe(false)
    expect(await pick('../old-1')).toBe(false)
    expect(chatMock).toHaveBeenCalledTimes(1)

    listSessionsMock.mockResolvedValue([{ id: 'abc-123' }, { id: 'old-1' }])
    expect(await handlers['claude:chat-sessions']({ sender: win }, dir)).toEqual([{ id: 'abc-123', openIn: 'a' }, { id: 'old-1' }])
    expect(await pick('old-1')).toBe(true)
    expect(chatMock.mock.calls[1][0].command).toMatch(/claude --resume old-1 /)
  })

  it('starts nothing in a folder the user has not trusted', async () => {
    trustedMock.mockResolvedValue(false)
    const { win, chat } = session()
    await chat()
    expect(chatMock).not.toHaveBeenCalled()
    expect(win.webContents.send).toHaveBeenCalledWith('claude:chat', 'a', expect.objectContaining({ type: 'exit' }))
  })
})
