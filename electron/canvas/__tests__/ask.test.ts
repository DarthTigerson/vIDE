import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { buildClaudeArgs, parseClaudeResult, createAskHandler, MAX_ASK_CHARS, MAX_ASKS_PER_MINUTE } from '../ask'
import { readPermissions } from '../permissions'
import { publishCanvas } from '../store'

let dir: string
let id: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-ask-'))
  id = publishCanvas(dir, { title: 'Quiz', html: 'x' }).id
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function make(answer: 'allow' | 'once' | 'deny' = 'allow', runner = vi.fn(async () => 'ok')) {
  const prompter = vi.fn(async (_m: string, _d: string, _o: boolean) => answer)
  let t = 1_000_000
  const handle = createAskHandler(dir, { prompter, runner, now: () => t })
  return { handle, prompter, runner, tick: (ms: number) => { t += ms } }
}

describe('buildClaudeArgs', () => {
  it('has no tools or MCP servers, no prompt on argv', () => {
    const args = buildClaudeArgs()
    expect(args).toEqual(expect.arrayContaining(['-p', '--model', 'haiku', '--output-format', 'json', '--strict-mcp-config']))
    expect(args[args.indexOf('--tools') + 1]).toBe('')
    expect(args[args.indexOf('--mcp-config') + 1]).toBe('{"mcpServers":{}}')
    expect(args[args.indexOf('--system-prompt') + 1]).toMatch(/vIDE Canvas/)
    expect(buildClaudeArgs('Be terse')[buildClaudeArgs('Be terse').indexOf('--system-prompt') + 1]).toBe('Be terse')
  })
  it('parses the JSON result', () => {
    expect(parseClaudeResult('{"result":"hi"}')).toBe('hi')
    expect(() => parseClaudeResult('nope')).toThrow(/unreadable/)
    expect(() => parseClaudeResult('{"result":"bad","is_error":true}')).toThrow(/could not answer/)
  })
})

describe('ask handler', () => {
  it('asks once, remembers Allow, then answers', async () => {
    const { handle, prompter, runner } = make('allow')
    expect(await handle(id, { prompt: 'hi' })).toEqual({ answer: 'ok' })
    await handle(id, { prompt: 'again' })
    expect(prompter).toHaveBeenCalledTimes(1)
    expect(prompter.mock.calls[0][0]).toContain('Quiz')
    expect(readPermissions(dir, id).ask).toBe('allow')
    expect(runner).toHaveBeenCalledWith(expect.objectContaining({ prompt: 'hi', cwd: expect.stringContaining(id) }))
  })
  it('Allow once is not remembered', async () => {
    const { handle, prompter } = make('once')
    await handle(id, { prompt: 'a' })
    await handle(id, { prompt: 'b' })
    expect(prompter).toHaveBeenCalledTimes(2)
    expect(readPermissions(dir, id).ask).toBeUndefined()
  })
  it('remembers a refusal and never runs', async () => {
    const { handle, prompter, runner } = make('deny')
    await expect(handle(id, { prompt: 'a' })).rejects.toThrow(/did not allow/)
    await expect(handle(id, { prompt: 'b' })).rejects.toThrow(/did not allow/)
    expect(prompter).toHaveBeenCalledTimes(1)
    expect(runner).not.toHaveBeenCalled()
  })
  it('enforces the size cap and needs a prompt', async () => {
    const { handle, prompter } = make()
    await expect(handle(id, {})).rejects.toThrow(/prompt is required/)
    await expect(handle(id, { prompt: 'x'.repeat(MAX_ASK_CHARS), system: 'y' })).rejects.toThrow(/too long/)
    expect(prompter).not.toHaveBeenCalled()
  })
  it('rate limits per minute', async () => {
    const { handle, tick } = make()
    for (let i = 0; i < MAX_ASKS_PER_MINUTE; i++) await handle(id, { prompt: 'q' })
    await expect(handle(id, { prompt: 'q' })).rejects.toThrow(/Too many questions/)
    tick(61_000)
    await expect(handle(id, { prompt: 'q' })).resolves.toEqual({ answer: 'ok' })
  })
  it('runs one at a time per canvas', async () => {
    let active = 0
    let peak = 0
    const runner = vi.fn(async () => {
      peak = Math.max(peak, ++active)
      await new Promise((r) => setTimeout(r, 5))
      active--
      return 'ok'
    })
    const { handle } = make('allow', runner)
    await Promise.all([handle(id, { prompt: 'a' }), handle(id, { prompt: 'b' }), handle(id, { prompt: 'c' })])
    expect(peak).toBe(1)
  })
  it('passes runner errors on', async () => {
    const { handle } = make('allow', vi.fn(async () => { throw new Error('The Claude CLI was not found.') }))
    await expect(handle(id, { prompt: 'a' })).rejects.toThrow(/not found/)
  })
})
