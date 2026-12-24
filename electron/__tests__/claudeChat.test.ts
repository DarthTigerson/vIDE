import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import { PassThrough } from 'stream'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const { spawnMock } = vi.hoisted(() => ({ spawnMock: vi.fn() }))
vi.mock('child_process', async (original) => ({ ...(await original<typeof import('child_process')>()), spawn: spawnMock }))
vi.mock('electron', () => ({ nativeImage: {} }))

import { ClaudeChat } from '../claudeChat'
import { ChatItems, mergeItems } from '../claudeChatItems'
import type { ChatEvent } from '../claudeChatTypes'

const assistant = (uuid: string, content: unknown[], extra = {}) => ({ type: 'assistant', uuid, message: { role: 'assistant', model: 'claude-x', content }, ...extra })
const user = (uuid: string, content: unknown, extra = {}) => ({ type: 'user', uuid, message: { role: 'user', content }, ...extra })
const bash = { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }

describe('ChatItems', () => {
  it('joins a tool call with its result', () => {
    const reader = new ChatItems()
    const items = [assistant('a', [{ type: 'text', text: 'Looking' }, bash]), user('u', [{ type: 'tool_result', tool_use_id: 't1', content: 'a.txt' }])]
      .reduce((list, line) => mergeItems(list, reader.read(line)), [] as ReturnType<ChatItems['read']>)
    expect(items).toEqual([
      { kind: 'text', id: 'a:0', text: 'Looking' },
      { kind: 'tool', id: 't1', name: 'Bash', input: { command: 'ls' }, status: 'done', result: 'a.txt' },
    ])
  })

  it('keeps the pictures a tool returned', () => {
    const reader = new ChatItems()
    reader.read(assistant('a', [bash]))
    const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }
    expect(reader.read(user('u', [{ type: 'tool_result', tool_use_id: 't1', content: [image] }]))[0].rawImages).toEqual([{ mediaType: 'image/png', data: 'AAAA' }])
  })

  it('shows commands and their output, and hides what the user never wrote', () => {
    const reader = new ChatItems()
    expect(reader.read(user('1', '<command-name>/model</command-name><command-args>opus</command-args>'))).toEqual([{ kind: 'user', id: '1', text: '/model opus' }])
    expect(reader.read(user('2', '<local-command-stdout>Set model</local-command-stdout>'))).toEqual([{ kind: 'note', id: '2', text: 'Set model' }])
    expect(reader.read(user('3', '<task-notification><status>failed</status><summary>Tests failed</summary></task-notification>'))).toEqual([{ kind: 'note', id: '3', text: 'Tests failed', tone: 'error' }])
    expect(reader.read(user('3', [{ type: 'text', text: '[Request interrupted by user]' }]))).toEqual([{ kind: 'note', id: '3', text: 'Stopped' }])
    expect(reader.read(user('4', 'x', { isMeta: true }))).toEqual([])
    expect(reader.read(user('5', '<system-reminder>x</system-reminder>'))).toEqual([])
    expect(reader.read(assistant('6', [{ type: 'text', text: 'sub' }], { parent_tool_use_id: 'p' }))).toEqual([])
  })

  it('closes calls that never got a result', () => {
    const reader = new ChatItems()
    reader.read(assistant('a', [bash]))
    expect(reader.abandon()).toMatchObject([{ id: 't1', status: 'error' }])
    expect(reader.abandon()).toEqual([])
  })
})

describe('ClaudeChat', () => {
  let dir: string
  let proc: EventEmitter & { pid: number; stdin: PassThrough; stdout: PassThrough; stderr: PassThrough }
  let events: ChatEvent[]
  const onBusy = vi.fn()
  const onAsk = vi.fn()
  const onExit = vi.fn()

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'claude-chat-'))
    proc = Object.assign(new EventEmitter(), { pid: 4242, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() })
    spawnMock.mockReset().mockReturnValue(proc)
    events = []
    onBusy.mockReset(); onAsk.mockReset(); onExit.mockReset()
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const sent = () => {
    let text = ''
    for (let chunk = proc.stdin.read(); chunk !== null; chunk = proc.stdin.read()) text += String(chunk)
    return text.split('\n').filter(Boolean).map((l) => JSON.parse(l))
  }
  const say = (...lines: unknown[]) => lines.forEach((l) => proc.stdout.write(`${typeof l === 'string' ? l : JSON.stringify(l)}\n`))
  const until = (type: ChatEvent['type']) => vi.waitFor(() => {
    const found = events.find((e) => e.type === type)
    if (!found) throw new Error(`no ${type} event`)
    return found
  })
  async function start(transcript: unknown[] = []) {
    const transcriptPath = join(dir, 't.jsonl')
    writeFileSync(transcriptPath, transcript.map((l) => JSON.stringify(l)).join('\n'))
    const sessionFile = join(dir, 's.json')
    writeFileSync(sessionFile, JSON.stringify({ transcript_path: transcriptPath }))
    const chat = new ClaudeChat({
      shell: '/bin/zsh', command: 'claude', cwd: dir, env: {}, sessionFile, images: { save: vi.fn(() => null) } as never,
      emit: (e) => events.push(e), onBusy, onAsk, onExit,
    })
    await until('reset')
    return chat
  }

  it('starts with the conversation so far, its title and its mode', async () => {
    await start([user('u', 'Hello'), assistant('a', [bash]), { type: 'ai-title', aiTitle: 'Greeting' }, { type: 'permission-mode', permissionMode: 'plan' }])
    expect(events[0]).toMatchObject({ type: 'reset', info: { title: 'Greeting' }, items: [{ kind: 'user', text: 'Hello' }, { id: 't1', status: 'error' }] })
    expect(sent().map((m) => [m.request.subtype, m.request.mode])).toEqual([['initialize', undefined], ['set_permission_mode', 'plan']])
  })

  it('keeps the panel\'s mode across restarts, even in a conversation with no mode in its transcript', async () => {
    await start()
    say({ type: 'system', subtype: 'status', permissionMode: 'auto' })
    await vi.waitFor(() => expect(readFileSync(join(dir, 's.mode'), 'utf8')).toBe('auto'))
    sent()
    events.length = 0
    await start()
    expect(sent().map((m) => [m.request.subtype, m.request.mode])).toEqual([['initialize', undefined], ['set_permission_mode', 'auto']])
  })

  it('never carries over skipping all permissions', async () => {
    await start([{ type: 'permission-mode', permissionMode: 'bypassPermissions' }])
    expect(sent().map((m) => m.request.subtype)).toEqual(['initialize'])
  })

  it('sends a message and is busy until the turn ends', async () => {
    const chat = await start()
    sent()
    chat.send('Hi')
    expect(sent()).toMatchObject([{ type: 'user', message: { role: 'user', content: 'Hi' } }])
    expect(onBusy).toHaveBeenLastCalledWith(true)
    say('noise from .zshrc', { type: 'result', subtype: 'success', duration_ms: 1200, modelUsage: {} })
    await vi.waitFor(() => expect(onBusy).toHaveBeenLastCalledWith(false))
    expect(events).toContainEqual({ type: 'items', items: [expect.objectContaining({ kind: 'end', ms: 1200 })] })
  })

  it('asks the user, and answers with what they chose', async () => {
    const chat = await start()
    sent()
    const suggestions = [{ type: 'setMode', mode: 'acceptEdits' }]
    say({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: 'a' }, permission_suggestions: suggestions } })
    await until('ask')
    expect(onAsk).toHaveBeenCalledOnce()
    chat.answer('r1', { allow: true, always: true })
    chat.answer('r1', { allow: false })
    expect(sent()).toEqual([{ type: 'control_response', response: { subtype: 'success', request_id: 'r1', response: { behavior: 'allow', updatedInput: { file_path: 'a' }, updatedPermissions: suggestions } } }])
    expect(events.at(-1)).toEqual({ type: 'ask-done', id: 'r1' })
  })

  it('keeps an ask open past the end of the turn (a background subagent\'s), until the CLI cancels it', async () => {
    await start()
    say({ type: 'control_request', request_id: 'bg', request: { subtype: 'can_use_tool', tool_name: 'mcp__vide-browser__browser_navigate', input: { url: 'x' } } })
    await until('ask')
    say({ type: 'result', subtype: 'success', duration_ms: 10, modelUsage: {} })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(events).not.toContainEqual({ type: 'ask-done', id: 'bg' })
    say({ type: 'control_cancel_request', request_id: 'bg' })
    await until('ask-done')
  })

  it('answers a question with the picked labels', async () => {
    const chat = await start()
    sent()
    const questions = [{ question: 'Tea?', options: [{ label: 'Yes' }] }]
    say({ type: 'control_request', request_id: 'q', request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input: { questions } } })
    expect(await until('ask')).toMatchObject({ ask: { questions, canAlways: false } })
    chat.answer('q', { allow: true, answers: { 'Tea?': 'Yes' } })
    expect(sent()[0].response.response).toEqual({ behavior: 'allow', updatedInput: { questions, answers: { 'Tea?': 'Yes' } } })
  })

  it('empties on /clear', async () => {
    await start([user('u', 'Hello')])
    events = []
    say({ type: 'conversation_reset' })
    expect(await until('reset')).toMatchObject({ items: [], asks: [] })
  })

  it('says why Claude stopped', async () => {
    await start()
    proc.stderr.write('Not logged in')
    await new Promise((r) => setTimeout(r, 5))
    proc.emit('close', 1)
    expect(events.at(-1)).toEqual({ type: 'exit', message: 'Not logged in' })
    expect(onExit).toHaveBeenCalledOnce()
  })
})
