import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { request } from 'http'
import { copyFileSync, mkdtempSync, rmSync, statSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { execFile } from 'child_process'
import { join } from 'path'

const { fromIdMock, openExternalMock } = vi.hoisted(() => ({ fromIdMock: vi.fn(), openExternalMock: vi.fn() }))

vi.mock('electron', () => ({
  BrowserWindow: { fromId: (...args: unknown[]) => fromIdMock(...args), fromWebContents: () => null },
  ipcMain: { handle: vi.fn() },
  shell: { openExternal: (...args: unknown[]) => openExternalMock(...args) },
}))

import { BrowserBridge, parseShimRequest, SUBAGENT_TAB_LINGER_MS } from '../browserBridge'
import { CLAUDE_TAB_ID } from '../browserViews'

describe('parseShimRequest', () => {
  it('parses a window-id header and url-encoded body', () => {
    expect(parseShimRequest('7', 'url=https%3A%2F%2Fexample.com%2Flogin')).toEqual({
      windowId: 7,
      url: 'https://example.com/login',
    })
  })

  it('returns null when the window-id header is missing or non-numeric', () => {
    expect(parseShimRequest(undefined, 'url=https://example.com')).toBeNull()
    expect(parseShimRequest('not-a-number', 'url=https://example.com')).toBeNull()
  })

  it('returns null when the body has no url field', () => {
    expect(parseShimRequest('7', '')).toBeNull()
  })
})

interface JsonResponse {
  status: number
  body: string
  headers: Record<string, string | string[] | undefined>
}

function post(socketPath: string, path: string, headers: Record<string, string>, body: string): Promise<JsonResponse> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath,
        path,
        method: 'POST',
        headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8'), headers: res.headers }))
      }
    )
    req.on('error', reject)
    req.end(body)
  })
}

function postOpen(socketPath: string, windowId: string, url: string): Promise<JsonResponse> {
  return post(socketPath, '/open', { 'X-Vide-Window-Id': windowId }, new URLSearchParams({ url }).toString())
}

function fakeBrowserViews() {
  return {
    navigateClaudeTab: vi.fn(async () => {}),
    navigateAgentTab: vi.fn(async () => {}),
    navigateUserTab: vi.fn(async () => {}),
    closeAgentTab: vi.fn(),
    hasTab: vi.fn(() => true),
    setAgentTabListener: vi.fn(),
    agentTabInfo: vi.fn((_w: number, id: string) => ({ url: `https://${id.slice(6)}.test/`, title: `Title ${id.slice(6)}` })),
    watchAgentTabs: vi.fn(),
    openAgentTabCopy: vi.fn(() => true),
    sendUserInput: vi.fn(),
    focusAgentTab: vi.fn(),
    listUserTabs: vi.fn(() => []),
    captureClaudeTab: vi.fn(async () => ({
      png: Buffer.from('fake-png'),
      imageSize: { width: 650, height: 400 },
      viewBounds: { width: 650, height: 400 },
    })),
    clickClaudeTab: vi.fn(async () => 'INPUT#test-input'),
    typeIntoClaudeTab: vi.fn(async () => {}),
    getClaudeTabConsoleLogs: vi.fn(() => ['[info] hello']),
    readClaudeTabText: vi.fn(async () => 'page text'),
  }
}

describe('BrowserBridge — open-url shim (VIDE-7)', () => {
  let userDataDir: string
  let bridge: BrowserBridge | undefined
  let browserViews: ReturnType<typeof fakeBrowserViews>

  beforeEach(() => {
    userDataDir = mkdtempSync(join(tmpdir(), 'vide-browserbridge-test-'))
    fromIdMock.mockReset()
    openExternalMock.mockReset()
    browserViews = fakeBrowserViews()
  })

  afterEach(() => {
    bridge?.stop()
    bridge = undefined
    rmSync(userDataDir, { recursive: true, force: true })
  })

  it('getSpawnEnv prepends the shim bin dir to PATH and sets the window id + socket path', () => {
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    const env = bridge.getSpawnEnv(3)
    expect(env.PATH.split(':')[0]).toBe(join(userDataDir, 'bin'))
    expect(env.VIDE_WINDOW_ID).toBe('3')
    expect(env.VIDE_BROWSER_SHIM_SOCK).toBe(join(userDataDir, 'browser-shim.sock'))
    expect(env.VIDE_BROWSER_SHIM_BIN).toBe(join(userDataDir, 'bin'))
  })

  it('writes open and xdg-open shim scripts as executable files referencing the socket env var', () => {
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    bridge.start()
    for (const name of ['open', 'xdg-open']) {
      const path = join(userDataDir, 'bin', name)
      const mode = statSync(path).mode
      expect(mode & 0o111).not.toBe(0)
      expect(readFileSync(path, 'utf8')).toContain('VIDE_BROWSER_SHIM_SOCK')
    }
  })

  it('routes an incoming shim request to the right window via IPC', async () => {
    const win = { webContents: { send: vi.fn() }, isDestroyed: () => false }
    fromIdMock.mockReturnValue(win)
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    bridge.start()

    await postOpen(join(userDataDir, 'browser-shim.sock'), '5', 'https://example.com/login')

    expect(fromIdMock).toHaveBeenCalledWith(5)
    expect(win.webContents.send).toHaveBeenCalledWith('browser:open-external-url', 'https://example.com/login')
  })

  // Regression coverage: BrowserWindow.fromId(-1) — the mobile relay's
  // virtual window sentinel, now reachable since claude:spawn wires
  // win=-1 for phone-initiated sessions — returns null just like any
  // other unresolvable window id. There's no Browser panel to route a
  // login URL into for either case, so both must fall back to the OS's
  // default browser instead of silently dropping the URL.
  it('falls back to the OS browser when the window id no longer exists', async () => {
    fromIdMock.mockReturnValue(null)
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    bridge.start()

    await postOpen(join(userDataDir, 'browser-shim.sock'), '99', 'https://example.com')

    expect(fromIdMock).toHaveBeenCalledWith(99)
    expect(openExternalMock).toHaveBeenCalledWith('https://example.com')
  })

  it('falls back to the OS browser for the mobile relay\'s virtual window id (-1)', async () => {
    fromIdMock.mockReturnValue(null)
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    bridge.start()

    await postOpen(join(userDataDir, 'browser-shim.sock'), '-1', 'https://example.com/login')

    expect(fromIdMock).toHaveBeenCalledWith(-1)
    expect(openExternalMock).toHaveBeenCalledWith('https://example.com/login')
  })

  it('falls back to the OS browser when the resolved window has already been destroyed', async () => {
    fromIdMock.mockReturnValue({ webContents: { send: vi.fn() }, isDestroyed: () => true })
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    bridge.start()

    await postOpen(join(userDataDir, 'browser-shim.sock'), '5', 'https://example.com')

    expect(openExternalMock).toHaveBeenCalledWith('https://example.com')
  })

  describe('the open script itself', () => {
    // Run under a name with no /usr/bin counterpart, so anything it hands on
    // to the real command ends in exit 127 instead of opening something.
    async function runOpen(...args: string[]): Promise<{ code: number; url?: string }> {
      const win = { webContents: { send: vi.fn() }, isDestroyed: () => false }
      fromIdMock.mockReturnValue(win)
      bridge = new BrowserBridge(userDataDir, browserViews as any)
      bridge.start()
      const script = join(userDataDir, 'bin', 'vide-test-open')
      copyFileSync(join(userDataDir, 'bin', 'open'), script)
      const env = { ...process.env, ...bridge.getSpawnEnv(5) }
      const code = await new Promise<number>((resolve) =>
        execFile(script, args, { env, cwd: userDataDir }, (err) => resolve(err ? Number(err.code) : 0)))
      return { code, url: win.webContents.send.mock.calls[0]?.[1] }
    }

    it.each([
      [['https://example.com/?a=1&b=2'], 'https://example.com/?a=1&b=2'],
      [['-a', 'Google Chrome', 'https://example.com'], 'https://example.com'],
      [['-na', 'Safari', 'https://example.com'], 'https://example.com'],
      [['localhost:3000'], 'http://localhost:3000'],
    ])('sends %j to vIDE', async (args, url) => {
      expect(await runOpen(...args)).toEqual({ code: 0, url })
    })

    it('opens nothing for a sub-agent, and tells it to pass the address on', async () => {
      vi.stubEnv('VIDE_SUB_AGENT', '1')
      try {
        expect(await runOpen('http://localhost:8765/')).toEqual({ code: 1, url: undefined })
      } finally {
        vi.unstubAllEnvs()
      }
    })

    it('sends a local .html file as a file address', async () => {
      writeFileSync(join(userDataDir, 'my page.html'), '<p>hi</p>')
      const { url } = await runOpen('my page.html')
      expect(url).toMatch(/^file:\/\/\/.*\/my%20page\.html$/)
    })

    it.each([[['.']], [['-a', 'Slack', 'https://example.com']], [['-R', 'a.html']], [['mailto:a@example.com']], [['vscode://file/x']]])(
      'leaves %j to the real command',
      async (args) => {
        expect(await runOpen(...args)).toEqual({ code: 127, url: undefined })
      },
    )
  })

  it('answers the guard hook: deny with a window, no opinion without one', async () => {
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    bridge.start()
    const ask = () =>
      post(join(userDataDir, 'browser-shim.sock'), '/guard-command', { 'X-Vide-Window-Id': '5' },
        JSON.stringify({ cwd: '/p', tool_input: { command: '/usr/bin/open https://example.com' } }))

    fromIdMock.mockReturnValue({ isDestroyed: () => false })
    expect((await ask()).body).toContain('"permissionDecision":"deny"')
    fromIdMock.mockReturnValue(null)
    expect((await ask()).body).toBe('{}')
  })

  it('does not fall back to the OS browser when a live window handled the URL', async () => {
    const win = { webContents: { send: vi.fn() }, isDestroyed: () => false }
    fromIdMock.mockReturnValue(win)
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    bridge.start()

    await postOpen(join(userDataDir, 'browser-shim.sock'), '5', 'https://example.com/login')

    expect(openExternalMock).not.toHaveBeenCalled()
  })
})

describe('BrowserBridge — Claude tab control routes (VIDE-53)', () => {
  let userDataDir: string
  let bridge: BrowserBridge
  let browserViews: ReturnType<typeof fakeBrowserViews>
  let socketPath: string

  beforeEach(() => {
    userDataDir = mkdtempSync(join(tmpdir(), 'vide-browserbridge-test-'))
    fromIdMock.mockReset()
    browserViews = fakeBrowserViews()
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    bridge.start()
    socketPath = join(userDataDir, 'browser-shim.sock')
  })

  afterEach(() => {
    bridge.stop()
    rmSync(userDataDir, { recursive: true, force: true })
  })

  it('/navigate forwards the url to navigateClaudeTab for the requesting window', async () => {
    const res = await post(socketPath, '/navigate', { 'X-Vide-Window-Id': '7' }, new URLSearchParams({ url: 'https://example.com' }).toString())

    expect(browserViews.navigateClaudeTab).toHaveBeenCalledWith(7, 'https://example.com')
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({ ok: true })
  })

  it('/navigate 400s when the url is missing', async () => {
    const res = await post(socketPath, '/navigate', { 'X-Vide-Window-Id': '7' }, '')
    expect(res.status).toBe(400)
    expect(browserViews.navigateClaudeTab).not.toHaveBeenCalled()
  })

  it('/screenshot returns the captured PNG bytes, with image-size/view-bounds diagnostic headers', async () => {
    const res = await post(socketPath, '/screenshot', { 'X-Vide-Window-Id': '7' }, '')
    expect(browserViews.captureClaudeTab).toHaveBeenCalledWith(7, CLAUDE_TAB_ID)
    expect(res.body).toBe('fake-png')
    expect(res.headers['x-vide-image-size']).toBe('650x400')
    expect(res.headers['x-vide-view-bounds']).toBe('650x400')
  })

  it('/click forwards x and y as numbers and returns the focused element afterward', async () => {
    const res = await post(socketPath, '/click', { 'X-Vide-Window-Id': '7' }, new URLSearchParams({ x: '12', y: '34' }).toString())
    expect(browserViews.clickClaudeTab).toHaveBeenCalledWith(7, 12, 34, CLAUDE_TAB_ID)
    expect(JSON.parse(res.body)).toEqual({ ok: true, activeElement: 'INPUT#test-input' })
  })

  it('/click 400s when x/y are missing or invalid', async () => {
    const res = await post(socketPath, '/click', { 'X-Vide-Window-Id': '7' }, new URLSearchParams({ x: 'nope' }).toString())
    expect(res.status).toBe(400)
    expect(browserViews.clickClaudeTab).not.toHaveBeenCalled()
  })

  it('/type forwards the text', async () => {
    await post(socketPath, '/type', { 'X-Vide-Window-Id': '7' }, new URLSearchParams({ text: 'hello world' }).toString())
    expect(browserViews.typeIntoClaudeTab).toHaveBeenCalledWith(7, 'hello world', CLAUDE_TAB_ID)
  })

  it('/console-logs returns the buffered logs as JSON', async () => {
    const res = await post(socketPath, '/console-logs', { 'X-Vide-Window-Id': '7' }, '')
    expect(browserViews.getClaudeTabConsoleLogs).toHaveBeenCalledWith(7, CLAUDE_TAB_ID)
    expect(JSON.parse(res.body)).toEqual({ logs: ['[info] hello'] })
  })

  it('/read-text returns the page text as JSON', async () => {
    const res = await post(socketPath, '/read-text', { 'X-Vide-Window-Id': '7' }, '')
    expect(browserViews.readClaudeTabText).toHaveBeenCalledWith(7, CLAUDE_TAB_ID)
    expect(JSON.parse(res.body)).toEqual({ text: 'page text' })
  })

  it('400s a control route with a missing or non-numeric window id header', async () => {
    const res = await post(socketPath, '/screenshot', {}, '')
    expect(res.status).toBe(400)
    expect(browserViews.captureClaudeTab).not.toHaveBeenCalled()
  })

  it('404s an unknown route', async () => {
    const res = await post(socketPath, '/not-a-real-route', { 'X-Vide-Window-Id': '7' }, '')
    expect(res.status).toBe(404)
  })

  it('surfaces a rejected browserViews call as a 400 with the error message', async () => {
    browserViews.navigateClaudeTab.mockRejectedValueOnce(new Error('vIDE window 7 not found'))
    const res = await post(socketPath, '/navigate', { 'X-Vide-Window-Id': '7' }, new URLSearchParams({ url: 'https://example.com' }).toString())
    expect(res.status).toBe(400)
    expect(JSON.parse(res.body)).toEqual({ error: 'vIDE window 7 not found' })
  })
})

describe('BrowserBridge — one tab per agent', () => {
  let userDataDir: string
  let bridge: BrowserBridge
  let browserViews: ReturnType<typeof fakeBrowserViews>
  let socketPath: string
  let subAgents: Set<string>
  // sub-agent id -> its main session
  let mains: Map<string, string>

  const call = (path: string, params: Record<string, string> = {}, instance?: string, windowId = '7') =>
    post(socketPath, path, { 'X-Vide-Window-Id': windowId, ...(instance ? { 'X-Vide-Instance-Id': instance } : {}) }, new URLSearchParams(params).toString())

  beforeEach(() => {
    userDataDir = mkdtempSync(join(tmpdir(), 'vide-browserbridge-test-'))
    fromIdMock.mockReset()
    browserViews = fakeBrowserViews()
    subAgents = new Set()
    mains = new Map()
    bridge = new BrowserBridge(userDataDir, browserViews as any, (_w, id) => ({ isSubAgent: subAgents.has(id), mainSessionId: mains.get(id) ?? id }))
    bridge.start()
    socketPath = join(userDataDir, 'browser-shim.sock')
  })

  afterEach(() => {
    bridge.stop()
    rmSync(userDataDir, { recursive: true, force: true })
  })

  it('gives a top-level session its own unlabelled agent tab, and keeps a request with no instance id on the claude-controlled tab', async () => {
    await call('/navigate', { url: 'https://a.test' }, 'main-1')
    expect(browserViews.navigateAgentTab).toHaveBeenCalledWith(7, 'agent:main-1', 'https://a.test', { isolated: false })
    expect(bridge.agentTabs.get(7, 'agent:main-1')).toMatchObject({ label: '', mainSessionId: 'main-1', opened: false })
    await call('/navigate', { url: 'https://b.test' })
    expect(browserViews.navigateClaudeTab).toHaveBeenCalledTimes(1)
  })

  it('gives a vide-agent sub-agent its own tab, created by its first navigate', async () => {
    subAgents.add('codex-1')
    const res = await call('/navigate', { url: 'https://a.test' }, 'codex-1')
    expect(res.status).toBe(200)
    expect(browserViews.navigateAgentTab).toHaveBeenCalledWith(7, 'agent:codex-1', 'https://a.test', { isolated: false })
    expect(browserViews.navigateClaudeTab).not.toHaveBeenCalled()
    await call('/screenshot', {}, 'codex-1')
    expect(browserViews.captureClaudeTab).toHaveBeenCalledWith(7, 'agent:codex-1')
  })

  it('/open-tab opens a labelled tab owned by the caller and returns its id; tabId then routes to it', async () => {
    const res = await call('/open-tab', { label: 'Checkout', isolated: '1' }, 'main-1')
    const { tabId } = JSON.parse(res.body)
    expect(tabId).toMatch(/^agent:/)
    expect(browserViews.navigateAgentTab).toHaveBeenCalledWith(7, tabId, 'about:blank', { isolated: true })

    await call('/navigate', { url: 'https://shop.test', tabId }, 'main-1')
    expect(browserViews.navigateAgentTab).toHaveBeenLastCalledWith(7, tabId, 'https://shop.test', { isolated: true })
    await call('/click', { x: '1', y: '2', tabId })
    expect(browserViews.clickClaudeTab).toHaveBeenCalledWith(7, 1, 2, tabId)
  })

  it('/open-tab 400s without a label and at the 6-tab limit', async () => {
    expect((await call('/open-tab')).status).toBe(400)
    for (let i = 0; i < 6; i++) expect((await call('/open-tab', { label: `t${i}` })).status).toBe(200)
    const res = await call('/open-tab', { label: 'seventh' })
    expect(res.status).toBe(400)
    expect(JSON.parse(res.body).error).toMatch(/6 agent browser tabs/)
  })

  it('400s on an unknown agent tabId', async () => {
    const res = await call('/screenshot', { tabId: 'agent:nope' })
    expect(res.status).toBe(400)
    expect(JSON.parse(res.body).error).toMatch(/not found/)
  })

  it('/close-tab closes the view and frees the tab; only open_tab tabs can be closed', async () => {
    const { tabId } = JSON.parse((await call('/open-tab', { label: 'x' })).body)
    expect((await call('/close-tab', { tabId: CLAUDE_TAB_ID })).status).toBe(400)
    expect((await call('/close-tab', { tabId })).status).toBe(200)
    expect(browserViews.closeAgentTab).toHaveBeenCalledWith(7, tabId)
    expect((await call('/screenshot', { tabId })).status).toBe(400)
  })

  it('keeps use_tab per session', async () => {
    await call('/use-tab', { id: 'user-tab' }, 'a')
    await call('/navigate', { url: 'https://a.test' }, 'a')
    await call('/navigate', { url: 'https://b.test' }, 'b')
    expect(browserViews.navigateUserTab).toHaveBeenCalledTimes(1)
    expect(browserViews.navigateUserTab).toHaveBeenCalledWith(7, 'user-tab', 'https://a.test')
    expect(browserViews.navigateAgentTab).toHaveBeenCalledWith(7, 'agent:b', 'https://b.test', { isolated: false })
  })

  it('rejects calls to a held tab', async () => {
    const { tabId } = JSON.parse((await call('/open-tab', { label: 'x' })).body)
    bridge.agentTabs.setHeld(7, tabId, true)
    const res = await call('/screenshot', { tabId })
    expect(res.status).toBe(400)
    expect(JSON.parse(res.body).error).toBe('The user has taken over this tab. Wait, or ask the user to give it back.')
    bridge.agentTabs.setHeld(7, tabId, false)
    expect((await call('/screenshot', { tabId })).status).toBe(200)
  })

  it('closeSessionTabs closes the tabs a session owns, and forgets tabs whose view is gone', async () => {
    const mine = JSON.parse((await call('/open-tab', { label: 'a' }, 'a')).body).tabId
    const theirs = JSON.parse((await call('/open-tab', { label: 'b' }, 'b')).body).tabId
    bridge.closeSessionTabs(7, 'a')
    expect(browserViews.closeAgentTab).toHaveBeenCalledWith(7, mine)
    expect(browserViews.closeAgentTab).not.toHaveBeenCalledWith(7, theirs)

    browserViews.hasTab.mockImplementation(((_w: number, id: string) => id !== theirs) as any)
    await call('/screenshot')
    expect(bridge.agentTabs.list(7)).toEqual([])
  })

  it('sweepIdleTabs closes tabs that open_tab made and nobody used', async () => {
    const { tabId } = JSON.parse((await call('/open-tab', { label: 'x' })).body)
    vi.useFakeTimers()
    try {
      vi.setSystemTime(Date.now() + 11 * 60 * 1000)
      bridge.sweepIdleTabs()
    } finally {
      vi.useRealTimers()
    }
    expect(browserViews.closeAgentTab).toHaveBeenCalledWith(7, tabId)
  })

  describe('built-in subagents (the PreToolUse hook)', () => {
    const hookBody = (extra: Record<string, unknown>) => JSON.stringify({
      hook_event_name: 'PreToolUse', tool_name: 'mcp__vide-browser__browser_navigate', tool_input: { url: 'https://w.test' }, ...extra,
    })
    const hook = async (body: string, instance = 'main-1') =>
      JSON.parse((await post(socketPath, '/browser-tool-hook', { 'X-Vide-Window-Id': '7', 'X-Vide-Instance-Id': instance }, body)).body)

    it('points a subagent\'s call at a tab of its own, labelled from the session, and leaves the main session\'s calls alone', async () => {
      bridge.setSubagentLabeler((_w, instance, agent) => `${instance}/${agent}`)
      const answer = await hook(hookBody({ agent_id: 'a1', agent_type: 'general-purpose' }))
      expect(answer).toEqual({
        hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { url: 'https://w.test', tabId: 'agent:main-1.a1' } },
      })
      expect(bridge.agentTabs.get(7, 'agent:main-1.a1')).toMatchObject({ ownerId: 'main-1', mainSessionId: 'main-1', label: 'main-1/a1', subagentId: 'a1' })
      expect(await hook(hookBody({}))).toEqual({})
    })

    it('makes the subagent\'s page at once, so another call landing first does not prune it', async () => {
      const pages = new Set<string>()
      browserViews.hasTab.mockImplementation(((_w: number, id: string) => pages.has(id)) as any)
      browserViews.navigateAgentTab.mockImplementation((async (_w: number, id: string) => { pages.add(id) }) as any)
      await hook(hookBody({ agent_id: 'a1' }))
      await hook(hookBody({ agent_id: 'a2' }))
      expect(browserViews.navigateAgentTab).toHaveBeenCalledWith(7, 'agent:main-1.a1', 'about:blank', { isolated: false })
      // a1's navigate reaches the bridge after a2's hook: both tabs still stand
      expect((await call('/navigate', { url: 'https://w.test', tabId: 'agent:main-1.a1' }, 'main-1')).status).toBe(200)
      expect((await call('/navigate', { url: 'https://w.test', tabId: 'agent:main-1.a2' }, 'main-1')).status).toBe(200)
      expect(bridge.meetList(7).map((t) => t.tabId).sort()).toEqual(['agent:main-1.a1', 'agent:main-1.a2'])
    })

    it('leaves a call alone that already names a tab, or uses a tool without one', async () => {
      expect(await hook(hookBody({ agent_id: 'a1', tool_input: { url: 'x', tabId: 'agent:mine' } }))).toEqual({})
      expect(await hook(hookBody({ agent_id: 'a1', tool_name: 'mcp__vide-browser__browser_list_tabs', tool_input: {} }))).toEqual({})
      expect(await hook('not json')).toEqual({})
      expect(bridge.agentTabs.list(7)).toEqual([])
    })

    it('groups a vide-agent sub-agent\'s own subagents under its main session', async () => {
      mains.set('codex-1', 'main-1')
      await hook(hookBody({ agent_id: 'a1' }), 'codex-1')
      expect(bridge.agentTabs.get(7, 'agent:codex-1.a1')?.mainSessionId).toBe('main-1')
    })

    it('lets the call through untouched at the tab limit', async () => {
      for (let i = 0; i < 6; i++) await call('/open-tab', { label: `t${i}` }, 'main-1')
      expect(await hook(hookBody({ agent_id: 'a7' }))).toEqual({})
    })

    it('closes a finished subagent\'s tab after a minute, unless it is resumed or held', async () => {
      await hook(hookBody({ agent_id: 'a1' }))
      await hook(hookBody({ agent_id: 'a2' }))
      await hook(hookBody({ agent_id: 'a3' }))
      vi.useFakeTimers()
      try {
        bridge.subagentStopped(7, 'main-1', 'a1')
        bridge.subagentStopped(7, 'main-1', 'a2')
        bridge.subagentStopped(7, 'main-1', 'a3')
        bridge.agentTabs.setHeld(7, 'agent:main-1.a3', true)
        vi.advanceTimersByTime(SUBAGENT_TAB_LINGER_MS - 1)
        expect(browserViews.closeAgentTab).not.toHaveBeenCalled()
        // a2 is resumed: its next call cancels the close
        void bridge.browserToolHook(7, 'main-1', hookBody({ agent_id: 'a2' }))
        vi.advanceTimersByTime(1)
      } finally {
        vi.useRealTimers()
      }
      expect(browserViews.closeAgentTab).toHaveBeenCalledTimes(1)
      expect(browserViews.closeAgentTab).toHaveBeenCalledWith(7, 'agent:main-1.a1')
      expect(bridge.agentTabs.get(7, 'agent:main-1.a2')).toBeDefined()
      expect(bridge.agentTabs.get(7, 'agent:main-1.a3')).toBeDefined()
    })
  })

  it('Take control holds an agent tab and focuses it; Give back frees it; other tabs are refused', async () => {
    const { tabId } = JSON.parse((await call('/open-tab', { label: 'x' }, 'main-1')).body)
    expect(bridge.setHeld(7, tabId, true)).toBe(true)
    expect(browserViews.focusAgentTab).toHaveBeenCalledWith(7, tabId)
    expect((await call('/screenshot', { tabId }, 'main-1')).status).toBe(400)
    expect(bridge.meetList(7)[0]).toMatchObject({ tabId, held: true })
    expect(bridge.setHeld(7, tabId, false)).toBe(true)
    expect((await call('/screenshot', { tabId }, 'main-1')).status).toBe(200)
    expect(bridge.setHeld(7, CLAUDE_TAB_ID, true)).toBe(false)
    expect(bridge.setHeld(7, 'agent:gone', true)).toBe(false)
  })
})

describe('BrowserBridge — main-session groups and the Meet (VIDE-200, VIDE-179)', () => {
  let userDataDir: string
  let bridge: BrowserBridge
  let browserViews: ReturnType<typeof fakeBrowserViews>
  let socketPath: string
  let win: { webContents: { send: ReturnType<typeof vi.fn> }; isDestroyed: () => boolean }
  const mains = new Map([['codex-1', 'main-1'], ['codex-2', 'main-2']])

  const call = (path: string, params: Record<string, string> = {}, instance?: string) =>
    post(socketPath, path, { 'X-Vide-Window-Id': '7', ...(instance ? { 'X-Vide-Instance-Id': instance } : {}) }, new URLSearchParams(params).toString())
  const sent = (channel: string) => win.webContents.send.mock.calls.filter((c) => c[0] === channel).map((c) => c[1])

  beforeEach(() => {
    userDataDir = mkdtempSync(join(tmpdir(), 'vide-browserbridge-test-'))
    win = { webContents: { send: vi.fn() }, isDestroyed: () => false }
    fromIdMock.mockReset()
    fromIdMock.mockReturnValue(win)
    browserViews = fakeBrowserViews()
    bridge = new BrowserBridge(userDataDir, browserViews as any, (_w, id) =>
      mains.has(id) ? { isSubAgent: true, mainSessionId: mains.get(id)! } : null)
    bridge.start()
    socketPath = join(userDataDir, 'browser-shim.sock')
  })

  afterEach(() => {
    bridge.stop()
    rmSync(userDataDir, { recursive: true, force: true })
  })

  it('groups open_tab tabs and a sub-agent\'s tab under their main session, each with its own limit', async () => {
    await call('/navigate', { url: 'https://s.test' }, 'codex-1')
    const own = await call('/open-tab', { label: 'mine' }, 'main-1')
    expect(own.status).toBe(200)
    expect(bridge.agentTabs.listByMainSession(7, 'main-1').map((t) => t.id)).toContain('agent:codex-1')
    expect(bridge.agentTabs.listByMainSession(7, 'main-1')).toHaveLength(2)
    for (let i = 0; i < 4; i++) expect((await call('/open-tab', { label: `t${i}` }, 'main-1')).status).toBe(200)
    expect((await call('/open-tab', { label: 'seventh' }, 'main-1')).status).toBe(400)
    expect((await call('/open-tab', { label: 'other session' }, 'main-2')).status).toBe(200)
  })

  it('closing the main session closes its sub-agents\' tabs too', async () => {
    await call('/navigate', { url: 'https://s.test' }, 'codex-1')
    await call('/navigate', { url: 'https://s.test' }, 'codex-2')
    bridge.closeSessionTabs(7, 'main-1')
    expect(browserViews.closeAgentTab).toHaveBeenCalledWith(7, 'agent:codex-1')
    expect(browserViews.closeAgentTab).not.toHaveBeenCalledWith(7, 'agent:codex-2')
  })

  it('lists agent tabs per main session, and pushes the list when tabs open and close', async () => {
    const { tabId } = JSON.parse((await call('/open-tab', { label: 'Checkout' }, 'main-1')).body)
    await call('/navigate', { url: 'https://s.test' }, 'codex-2')
    expect(bridge.meetList(7, 'main-1')).toEqual([
      { tabId, mainSessionId: 'main-1', ownerInstanceId: 'main-1', label: 'Checkout', url: `https://${tabId.slice(6)}.test/`, title: `Title ${tabId.slice(6)}`, held: false },
    ])
    expect(bridge.meetList(7).map((t) => t.mainSessionId).sort()).toEqual(['main-1', 'main-2'])
    expect(sent('meet:tabs').length).toBeGreaterThanOrEqual(2)

    win.webContents.send.mockClear()
    await call('/close-tab', { tabId }, 'main-1')
    expect(sent('meet:tabs').at(-1).map((t: any) => t.tabId)).toEqual(['agent:codex-2'])
  })

  it('emits activity for agent tabs only, with a click point and truncated text', async () => {
    const { tabId } = JSON.parse((await call('/open-tab', { label: 'x' }, 'main-1')).body)
    win.webContents.send.mockClear()
    await call('/navigate', { url: 'https://a.test/', tabId }, 'main-1')
    await call('/click', { x: '12', y: '34', tabId }, 'main-1')
    await call('/type', { text: 'y'.repeat(200), tabId }, 'main-1')
    await call('/scroll', { x: '0', y: '300', tabId }, 'main-1')
    await call('/key-press', { key: 'Enter', tabId }, 'main-1')
    await call('/screenshot', { tabId }, 'main-1')
    await call('/wait-for-load', { tabId }, 'main-1')
    await call('/wait-for-selector', { selector: '#go', tabId }, 'main-1')
    const activity = sent('meet:activity')
    expect(activity.map((a) => a.action)).toEqual(['Navigating to', 'Clicking', 'Typing', 'Scrolling', 'Pressing', 'Taking a screenshot', 'Waiting for the page to load', 'Waiting for'])
    expect(activity[0]).toEqual({ tabId, action: 'Navigating to', detail: 'https://a.test/' })
    expect(activity[1].point).toEqual({ x: 12, y: 34 })
    expect(activity[2].detail.length).toBeLessThan(100)

    // the shared Claude tab of a request with no session is not in the Meet
    win.webContents.send.mockClear()
    await call('/navigate', { url: 'https://c.test/' })
    expect(sent('meet:activity')).toEqual([])
  })
})

describe('BrowserBridge.registerRoute', () => {
  let userDataDir: string
  let bridge: BrowserBridge | undefined

  beforeEach(() => { userDataDir = mkdtempSync(join(tmpdir(), 'vide-browserbridge-route-')) })
  afterEach(() => {
    bridge?.stop()
    bridge = undefined
    rmSync(userDataDir, { recursive: true, force: true })
  })

  it('dispatches a registered route with the window id and body, and reports its errors as 400 JSON', async () => {
    bridge = new BrowserBridge(userDataDir, fakeBrowserViews() as any)
    const handler = vi.fn(async (windowId: number, body: string) => {
      if (body === 'id=bad') throw new Error('Script "bad" not found')
      return { text: `ran in ${windowId}` }
    })
    bridge.registerRoute('/run-script', handler)
    bridge.start()
    await new Promise((r) => setTimeout(r, 20))

    const ok = await post(bridge.socketPath, '/run-script', { 'X-Vide-Window-Id': '4' }, 'id=abc')
    expect(ok.status).toBe(200)
    expect(JSON.parse(ok.body)).toEqual({ text: 'ran in 4' })
    expect(handler).toHaveBeenCalledWith(4, 'id=abc', undefined, expect.any(AbortSignal))
    await post(bridge.socketPath, '/run-script', { 'X-Vide-Window-Id': '4', 'X-Vide-Instance-Id': 'inst-1' }, 'id=abc')
    expect(handler).toHaveBeenLastCalledWith(4, 'id=abc', 'inst-1', expect.any(AbortSignal))

    const bad = await post(bridge.socketPath, '/run-script', { 'X-Vide-Window-Id': '4' }, 'id=bad')
    expect(bad.status).toBe(400)
    expect(JSON.parse(bad.body).error).toBe('Script "bad" not found')
  })

  it('sends a string answer as plain text', async () => {
    bridge = new BrowserBridge(userDataDir, fakeBrowserViews() as any)
    bridge.registerRoute('/vide-agent', async () => '-\nhi')
    bridge.start()
    await new Promise((r) => setTimeout(r, 20))
    expect((await post(bridge.socketPath, '/vide-agent', { 'X-Vide-Window-Id': '4' }, '')).body).toBe('-\nhi')
  })
})
