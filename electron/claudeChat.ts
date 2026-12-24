import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { randomUUID } from 'crypto'
import { createReadStream, readFileSync, writeFileSync } from 'fs'
import { createInterface } from 'readline'
import type { ChatImageStore } from './chatImages'
import { ChatItems, withImages, type RawItem } from './claudeChatItems'
import type { ChatAnswer, ChatAsk, ChatAttachment, ChatControl, ChatEvent, ChatInfo, ChatItem, ChatQuestion } from './claudeChatTypes'

// The chat view of a Claude session: the same `claude` the terminal view runs,
// but printing its messages as JSON lines for vIDE to draw. The messages it
// takes on stdin besides the user's (control_request and control_response) are
// the ones Anthropic's Agent SDK sends; they aren't documented for the CLI.
export const CHAT_FLAGS =
  '-p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --permission-prompt-tool stdio'

const MAX_HISTORY = 300
const DELTA_MS = 60
const STDERR_TAIL = 1500
// Modes to carry over from the terminal view. Not bypassPermissions: that has to be chosen again.
const CARRIED_MODES = new Set(['default', 'acceptEdits', 'plan', 'auto'])

// The mode this chat panel was last in, kept next to its session file. The
// transcript only has it when the CLI wrote a permission-mode line, and a new
// conversation (or /clear) has none, so the panel would fall back to the
// user's default mode on every start.
const modeFileOf = (sessionFile?: string) => (sessionFile ? sessionFile.replace(/\.json$/, '') + '.mode' : undefined)
function savedMode(sessionFile?: string): string | undefined {
  const file = modeFileOf(sessionFile)
  if (!file) return undefined
  try {
    const mode = readFileSync(file, 'utf8').trim()
    return CARRIED_MODES.has(mode) ? mode : undefined
  } catch {
    return undefined
  }
}

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})

interface Ask {
  ask: ChatAsk
  input: Json
  suggestions: unknown[]
}

interface Options {
  shell: string
  command: string
  cwd: string
  env: Record<string, string>
  // Written by the SessionStart hook (claude.ts): names the transcript.
  sessionFile?: string
  images: ChatImageStore
  emit: (event: ChatEvent) => void
  onBusy: (busy: boolean) => void
  onAsk: () => void
  // The CLI's task_* system lines: subagents starting and finishing. Some
  // (web-fetch) never send the SubagentStart/Stop hooks, so the chat view
  // also drives the agent bar's subagent rows from these.
  onTask?: (line: Record<string, unknown>) => void
  onExit: () => void
}

export interface History {
  items: RawItem[]
  info: ChatInfo
}

export async function readHistory(sessionFile: string | undefined): Promise<History> {
  const reader = new ChatItems()
  const info: ChatInfo = {}
  let items: RawItem[] = []
  const byId = new Map<string, number>()
  try {
    const { transcript_path } = JSON.parse(readFileSync(sessionFile!, 'utf8'))
    for await (const text of createInterface({ input: createReadStream(transcript_path), crlfDelay: Infinity })) {
      let line: Json
      try {
        line = JSON.parse(text)
      } catch {
        continue // the last line can be half written
      }
      if (line.type === 'ai-title' && typeof line.aiTitle === 'string') info.title = line.aiTitle
      if (line.type === 'permission-mode' && typeof line.permissionMode === 'string') info.mode = line.permissionMode
      if (line.type === 'assistant' && !line.isSidechain) Object.assign(info, usageOf(line))
      for (const item of reader.read(line)) {
        const at = byId.get(item.id)
        if (at !== undefined) items[at] = item
        else byId.set(item.id, items.push(item) - 1)
      }
    }
  } catch {
    // a new conversation has no transcript yet
  }
  if (items.length > MAX_HISTORY) {
    items = [{ kind: 'note', id: 'earlier', text: 'Earlier messages are not shown here. The terminal view has them.' }, ...items.slice(-MAX_HISTORY)]
  }
  return { items, info }
}

function usageOf(line: Json): ChatInfo {
  const message = obj(line.message)
  const usage = obj(message.usage)
  const tokens = ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'output_tokens']
    .reduce((sum, key) => sum + (typeof usage[key] === 'number' ? (usage[key] as number) : 0), 0)
  return tokens > 0 ? { contextTokens: tokens, model: String(message.model) } : {}
}

export class ClaudeChat {
  readonly pid: number
  private proc: ChildProcessWithoutNullStreams
  private reader = new ChatItems()
  private asks = new Map<string, Ask>()
  private info: ChatInfo = {}
  private busy = false
  private ended = false
  private stderr = ''
  private delta = ''
  private deltaTimer?: NodeJS.Timeout
  // Set while the history is read: what arrives meanwhile follows it.
  private held: ChatEvent[] | null = null

  constructor(private options: Options) {
    // Its own process group, so killing it takes the login shell and the CLI.
    this.proc = spawn(options.shell, ['-lic', options.command], { cwd: options.cwd, env: options.env, detached: true })
    this.pid = this.proc.pid ?? 0
    createInterface({ input: this.proc.stdout }).on('line', (line) => this.receive(line))
    this.proc.stderr.on('data', (data) => { this.stderr = (this.stderr + data).slice(-STDERR_TAIL) })
    this.proc.stdin.on('error', () => {}) // it exited; 'close' reports that
    this.proc.on('error', (err) => this.end(err.message))
    this.proc.on('close', (code) => this.end(
      code === 127 ? "'claude' was not found. Install it with: npm install -g @anthropic-ai/claude-code"
      : this.stderr.trim() || `Claude stopped (exit code ${code ?? 'none'}).`,
    ))
    this.control('initialize', {})
    void this.replay(true)
  }

  // Opens the terminal view in the mode picked here. Without it the CLI starts
  // in the user's default mode, which may ask for less than this one did.
  get modeFlag(): string {
    const { mode } = this.info
    return mode && CARRIED_MODES.has(mode) ? ` --permission-mode ${mode === 'default' ? 'manual' : mode}` : ''
  }

  // Sends the whole conversation again: at the start, and when the window lost it.
  async replay(first = false): Promise<void> {
    if (this.held) return
    this.held = []
    const { items, info } = await readHistory(this.options.sessionFile)
    const carried = savedMode(this.options.sessionFile) ?? info.mode
    if (first && carried && CARRIED_MODES.has(carried)) this.control('set_permission_mode', { mode: carried })
    // This process's own state is newer than the file's.
    this.info = { ...info, ...(first ? { mode: undefined } : {}), ...this.info }
    // Nothing from before this start can still be running.
    const settled = first ? items.map((i) => (i.kind === 'tool' && i.status === 'running' ? { ...i, status: 'error' as const, result: 'Stopped' } : i)) : items
    const held = this.held
    this.held = null
    this.emit({
      type: 'reset',
      items: settled.map((item) => this.stored(item)),
      asks: [...this.asks.values()].map((a) => a.ask),
      info: this.info,
      busy: this.busy,
    })
    held.forEach((event) => this.emit(event))
  }

  send(text: string, attachments: ChatAttachment[] = []): void {
    const uuid = randomUUID()
    const images = attachments.map((a) => this.options.images.save({ mediaType: a.mediaType, data: a.data }, a.name)).filter((i) => i !== null)
    const content = attachments.length
      ? [...attachments.map((a) => ({ type: 'image', source: { type: 'base64', media_type: a.mediaType, data: a.data } })), ...(text ? [{ type: 'text', text }] : [])]
      : text
    this.emit({ type: 'items', items: [{ kind: 'user', id: uuid, text, ...(images.length ? { images } : {}) }] })
    this.write({ type: 'user', uuid, message: { role: 'user', content } })
    this.setBusy(true)
  }

  answer(id: string, answer: ChatAnswer): void {
    const pending = this.asks.get(id)
    if (!pending) return
    const response = answer.allow
      ? {
          behavior: 'allow',
          updatedInput: answer.answers ? { ...pending.input, answers: answer.answers } : pending.input,
          ...(answer.always ? { updatedPermissions: pending.suggestions } : {}),
        }
      : { behavior: 'deny', message: answer.message || 'The user said no. Ask what to do instead.' }
    this.write({ type: 'control_response', response: { subtype: 'success', request_id: id, response } })
    this.closeAsk(id)
  }

  handleControl(control: ChatControl): void {
    if (control.action === 'interrupt') this.control('interrupt', {})
    else if (control.action === 'mode') this.control('set_permission_mode', { mode: control.mode })
    else this.control('set_model', { model: control.model })
  }

  kill(): void {
    this.ended = true
    clearTimeout(this.deltaTimer)
    this.proc.stdin.end()
    try {
      process.kill(-this.pid, 'SIGTERM')
    } catch {
      // already gone
    }
  }

  // The terminal view's side of a session; a chat has neither.
  write(message: unknown): void {
    if (typeof message === 'string' || this.ended) return
    this.proc.stdin.write(`${JSON.stringify(message)}\n`)
  }
  resize(): void {}

  private control(subtype: string, fields: Json): void {
    this.write({ type: 'control_request', request_id: `${subtype}:${randomUUID()}`, request: { subtype, ...fields } })
  }

  private receive(text: string): void {
    if (this.ended) return
    let line: Json
    try {
      line = JSON.parse(text)
    } catch {
      return // something the login shell printed
    }
    switch (line.type) {
      case 'stream_event': return this.streamed(line)
      case 'control_request': return this.asked(line)
      case 'control_cancel_request': return this.closeAsk(String(line.request_id))
      case 'control_response': return this.responded(obj(line.response))
      case 'conversation_reset':
        this.reader = new ChatItems()
        this.info = { ...this.info, contextTokens: undefined, title: undefined }
        return this.emit({ type: 'reset', items: [], asks: [], info: this.info, busy: this.busy })
      case 'system':
        // Each turn begins with one, also a turn Claude starts by itself when
        // something it left running is done.
        if (line.subtype === 'init') {
          this.setBusy(true)
          this.setInfo({ model: String(line.model), mode: String(line.permissionMode) })
        } else if (line.subtype === 'status' && typeof line.permissionMode === 'string') this.setInfo({ mode: line.permissionMode })
        else if (typeof line.subtype === 'string' && line.subtype.startsWith('task_')) this.options.onTask?.(line)
        break
      case 'result': return this.finished(line)
      case 'assistant':
        if (!line.parent_tool_use_id) {
          this.dropDelta()
          this.setInfo(usageOf(line))
        }
    }
    this.add(this.reader.read(line))
  }

  private streamed(line: Json): void {
    const delta = obj(obj(line.event).delta)
    if (line.parent_tool_use_id || delta.type !== 'text_delta') return
    this.delta += String(delta.text)
    this.deltaTimer ??= setTimeout(() => {
      const text = this.delta
      this.dropDelta()
      this.emit({ type: 'delta', text })
    }, DELTA_MS)
  }

  // The finished text block replaces what was streamed of it.
  private dropDelta(): void {
    clearTimeout(this.deltaTimer)
    this.deltaTimer = undefined
    this.delta = ''
  }

  private asked(line: Json): void {
    const request = obj(line.request)
    const id = String(line.request_id)
    if (request.subtype !== 'can_use_tool') {
      return this.write({ type: 'control_response', response: { subtype: 'error', request_id: id, error: 'Not supported by vIDE' } })
    }
    const input = obj(request.input)
    const suggestions = Array.isArray(request.permission_suggestions) ? request.permission_suggestions : []
    const questions = request.tool_name === 'AskUserQuestion' && Array.isArray(input.questions) ? (input.questions as ChatQuestion[]) : undefined
    const ask: ChatAsk = { id, tool: String(request.tool_name), input, canAlways: suggestions.length > 0, ...(questions ? { questions } : {}) }
    this.asks.set(id, { ask, input, suggestions })
    this.emit({ type: 'ask', ask })
    this.options.onAsk()
  }

  private closeAsk(id: string): void {
    if (this.asks.delete(id)) this.emit({ type: 'ask-done', id })
  }

  private responded(response: Json): void {
    const id = String(response.request_id)
    if (response.subtype === 'error') {
      if (!id.startsWith('interrupt:')) this.add([{ kind: 'note', id: randomUUID(), text: String(response.error), tone: 'error' }])
      return
    }
    const body = obj(response.response)
    if (id.startsWith('set_model:') && typeof body.model === 'string') this.setInfo({ model: body.model })
    if (!id.startsWith('initialize:')) return
    const list = (v: unknown) => (Array.isArray(v) ? (v as Json[]) : [])
    this.setInfo({
      commands: list(body.commands).map((c) => ({ name: String(c.name), description: String(c.description ?? '') })),
      models: list(body.models).map((m) => ({ value: String(m.value), label: String(m.displayName ?? m.value) })),
      ...(this.info.mode ? {} : { mode: String(body.current_permission_mode ?? 'default') }),
    })
  }

  private finished(line: Json): void {
    this.dropDelta()
    const models = Object.entries(obj(line.modelUsage))
    const used = obj((models.find(([name]) => name === this.info.model) ?? models[0])?.[1])
    if (typeof used.contextWindow === 'number') this.setInfo({ contextWindow: used.contextWindow })
    const items: RawItem[] = this.reader.abandon()
    if (typeof line.duration_ms === 'number') items.push({ kind: 'end', id: randomUUID(), ms: line.duration_ms })
    this.add(items)
    // Open asks stay: a background subagent's outlive the turn that started
    // it, and the CLI cancels the ones it drops (control_cancel_request).
    this.emit({ type: 'delta', text: '' })
    this.setBusy(false)
  }

  private end(message: string): void {
    if (this.ended) return
    this.ended = true
    this.dropDelta()
    this.add(this.reader.abandon())
    ;[...this.asks.keys()].forEach((id) => this.closeAsk(id))
    this.setBusy(false)
    this.emit({ type: 'exit', message })
    this.options.onExit()
  }

  private stored(item: RawItem): ChatItem {
    return withImages(item, (image) => this.options.images.save(image))
  }

  private add(items: RawItem[]): void {
    if (items.length) this.emit({ type: 'items', items: items.map((item) => this.stored(item)) })
  }

  private setInfo(info: ChatInfo): void {
    if (Object.entries(info).every(([key, value]) => this.info[key as keyof ChatInfo] === value)) return
    this.info = { ...this.info, ...info }
    this.emit({ type: 'info', info })
    const file = modeFileOf(this.options.sessionFile)
    if (file && info.mode && CARRIED_MODES.has(info.mode)) {
      try { writeFileSync(file, info.mode) } catch { /* only a convenience */ }
    }
  }

  private setBusy(busy: boolean): void {
    if (this.busy === busy) return
    this.busy = busy
    this.options.onBusy(busy)
  }

  private emit(event: ChatEvent): void {
    if (this.held) this.held.push(event)
    else this.options.emit(event)
  }
}
