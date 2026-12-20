import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import { createServer, type Server } from 'http'
import type { AddressInfo } from 'net'
import { PassThrough } from 'stream'

const { spawnMock } = vi.hoisted(() => ({ spawnMock: vi.fn() }))
vi.mock('child_process', async (original) => ({ ...(await original<typeof import('child_process')>()), spawn: spawnMock }))
vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() }, BrowserWindow: {} }))

import { askTextModel } from '../textModels'
import { CommitMessageManager } from '../commitMessage'
import { InlineEditManager } from '../inlineEdit'

describe('Codex', () => {
  let proc: EventEmitter & { pid: undefined; stdin: PassThrough; stdout: PassThrough; stderr: PassThrough }
  beforeEach(() => {
    proc = Object.assign(new EventEmitter(), { pid: undefined, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() })
    spawnMock.mockReset().mockReturnValue(proc)
  })
  const say = async (...events: unknown[]) => {
    events.forEach((e) => proc.stdout.write(`${typeof e === 'string' ? e : JSON.stringify(e)}\n`))
    await new Promise((r) => setTimeout(r, 5))
  }

  it('writes a commit message without tools, the diff going in on stdin', async () => {
    const result = new CommitMessageManager().generate(1, 'THE DIFF', { codex: 'gpt-x' }, '', true)
    const [, [, command], options] = spawnMock.mock.calls[0]
    expect(command).toMatch(/codex exec .*--sandbox read-only --disable shell_tool .* -m "\$VIDE_CODEX_MODEL" -$/)
    expect(command).not.toContain('THE DIFF')
    expect(options.env.VIDE_CODEX_MODEL).toBe('gpt-x')
    const prompt = String(proc.stdin.read())
    expect(prompt).toContain('THE DIFF')
    expect(prompt).toContain('Rocky')
    await say('banner from .zshrc', { type: 'item.completed', item: { type: 'agent_message', text: '"Fixed it"' } })
    proc.emit('close', 0)
    expect(await result).toEqual({ message: 'Fixed it' })
  })

  it.each([
    [127, '', 'Codex CLI not found'],
    [1, 'Not logged in', 'Codex is not logged in'],
    [1, 'boom', 'Codex could not answer'],
  ])('explains exit code %i (%s)', async (code, stderr, reason) => {
    const result = new CommitMessageManager().generate(1, 'd', { codex: '' }, '')
    expect(spawnMock.mock.calls[0][1][1]).not.toContain(' -m ')
    proc.stderr.write(stderr || ' ')
    await say()
    proc.emit('close', code)
    expect(await result).toEqual({ error: 'failed', reason })
  })

  it('reports nothing for a cancelled inline edit', async () => {
    const win = { id: 1, isDestroyed: () => false, webContents: { send: vi.fn() } } as any
    const manager = new InlineEditManager()
    const edit = manager.start(win, { requestId: 'r', prefix: '', suffix: '', selection: '', instruction: 'x', language: 'ts', model: { codex: '' } })
    manager.cancel(win)
    proc.emit('close', null)
    await edit
    expect(win.webContents.send).not.toHaveBeenCalled()
  })
})

describe('a chat server', () => {
  let server: Server
  let body: any
  let reply: { status: number; text: string }
  let model: { endpoint: string; apiKey: string; modelId: string; name: string; reasoningEffort: string }
  beforeEach(async () => {
    server = createServer((req, res) => {
      let raw = ''
      req.on('data', (c) => { raw += c }).on('end', () => {
        body = JSON.parse(raw)
        res.writeHead(reply.status)
        res.end(reply.text)
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    model = { endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, apiKey: 'k', modelId: 'm', name: 'Qwen', reasoningEffort: 'none' }
  })
  afterEach(() => { server.close() })
  const ask = async () => {
    let text = ''
    await askTextModel(model, { system: 'S', prompt: 'P', signal: new AbortController().signal, onText: (t) => { text += t } })
    return text
  }

  it('streams the answer, leaving its thinking out', async () => {
    const line = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`
    reply = { status: 200, text: `${line('<think>hm</think>')}${line('Fixed ')}${line('it')}data: [DONE]\n\n` }
    expect(await ask()).toBe('Fixed it')
    expect(body).toMatchObject({ model: 'm', stream: true, reasoning_effort: 'none', messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'P' }] })
  })

  it('names the model in errors', async () => {
    reply = { status: 503, text: '' }
    await expect(ask()).rejects.toThrow('Qwen answered with error 503')
    server.close()
    server.closeAllConnections()
    await expect(ask()).rejects.toThrow('Could not reach Qwen')
  })
})
