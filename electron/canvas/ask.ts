import { spawn } from 'child_process'
import { registerCanvasApi, json, apiError, readJson } from './api'
import { canvasDir } from './store'
import {
  canvasTitle, nativePrompter, promptOnce, readPermissions, rememberPermission,
  type PermissionPrompter,
} from './permissions'

// POST /_api/ask {prompt, system?}: a page asks Claude a question
// (window.vide.ask). Runs the Claude CLI headless with no tools and no MCP
// servers, after the user allowed this canvas once (permissions.ts). Each
// question uses the user's Claude account, hence the caps.

export const MAX_ASK_CHARS = 20_000
export const MAX_ASKS_PER_MINUTE = 20
export const MAX_QUEUED = 3
export const ASK_TIMEOUT_MS = 120_000
const DEFAULT_SYSTEM = 'You answer questions from a page in vIDE Canvas. Reply with the answer only.'

// Arguments only: the prompt goes in on stdin, never on argv. No tools, no
// MCP servers, no settings files (so no hooks or plugins run), no session kept.
export function buildClaudeArgs(system?: string): string[] {
  return [
    '-p',
    '--model', 'haiku',
    '--output-format', 'json',
    '--tools', '',
    '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--setting-sources', '',
    '--no-session-persistence',
    '--system-prompt', system?.trim() ? system : DEFAULT_SYSTEM,
  ]
}

// Text of the CLI's `--output-format json` result.
export function parseClaudeResult(stdout: string): string {
  let parsed: { result?: unknown; is_error?: boolean }
  try {
    parsed = JSON.parse(stdout)
  } catch {
    throw new Error('Claude returned something unreadable')
  }
  if (typeof parsed.result !== 'string') throw new Error('Claude returned no answer')
  if (parsed.is_error) throw new Error(`Claude could not answer: ${parsed.result.slice(0, 200)}`)
  return parsed.result
}

export interface AskRunInput { prompt: string; system?: string; cwd: string; timeoutMs: number }
export type AskRunner = (input: AskRunInput) => Promise<string>

export const claudeRunner: AskRunner = async ({ prompt, system, cwd, timeoutMs }) => {
  let bin: string
  try {
    const { resolveClaudeBinary } = await import('../mcp/mcpRegistration')
    bin = await resolveClaudeBinary()
  } catch {
    throw new Error('The Claude CLI was not found. Install Claude Code to use this.')
  }
  return new Promise<string>((resolve, reject) => {
    const child = spawn(bin, buildClaudeArgs(system), { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let done = false
    const finish = (fn: () => void): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      fn()
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      finish(() => reject(new Error('Claude took too long to answer (timed out)')))
    }, timeoutMs)
    child.stdout.on('data', (d) => { stdout += d })
    child.stderr.on('data', (d) => { stderr += d })
    child.on('error', (err) => finish(() => reject(new Error(`Could not start Claude: ${err.message}`))))
    child.on('close', (code) => finish(() => {
      if (code !== 0) return reject(new Error(`Claude failed${stderr.trim() ? `: ${stderr.trim().slice(0, 200)}` : ` (exit ${code})`}`))
      try { resolve(parseClaudeResult(stdout)) } catch (err) { reject(err) }
    }))
    child.stdin.on('error', () => {})
    child.stdin.end(prompt)
  })
}

export interface AskDeps {
  prompter: PermissionPrompter
  runner: AskRunner
  now: () => number
}

interface CanvasState { times: number[]; tail: Promise<unknown>; queued: number }

class AskError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

// A handler with its own rate-limit and queue state (one per app run).
export function createAskHandler(dataDir: string, deps: AskDeps) {
  const states = new Map<string, CanvasState>()
  const once = new Set<string>()

  async function permitted(id: string): Promise<void> {
    const stored = readPermissions(dataDir, id).ask
    if (stored === 'allow') return
    if (stored === 'deny') throw new AskError('The user did not allow this page to ask Claude questions.', 403)
    const answer = await promptOnce(`${id}:ask`, () =>
      deps.prompter(
        `“${canvasTitle(dataDir, id)}” wants to ask Claude questions.`,
        'Each question uses your Claude account. You can reset this with “Reset Canvas Permissions…” in the Action Palette.',
        true
      )
    )
    if (answer === 'deny') {
      rememberPermission(dataDir, id, 'ask', 'deny')
      throw new AskError('The user did not allow this page to ask Claude questions.', 403)
    }
    if (answer === 'allow') rememberPermission(dataDir, id, 'ask', 'allow')
    else once.add(id)
  }

  return async function handle(id: string, body: unknown): Promise<{ answer: string }> {
    const b = (body ?? {}) as { prompt?: unknown; system?: unknown }
    if (typeof b.prompt !== 'string' || !b.prompt.trim()) throw new AskError('prompt is required', 400)
    if (b.system !== undefined && typeof b.system !== 'string') throw new AskError('system must be text', 400)
    const system = b.system as string | undefined
    if (b.prompt.length + (system?.length ?? 0) > MAX_ASK_CHARS) {
      throw new AskError(`The question is too long: the limit is ${MAX_ASK_CHARS} characters for prompt and system together.`, 413)
    }
    const state = states.get(id) ?? { times: [], tail: Promise.resolve(), queued: 0 }
    states.set(id, state)
    await permitted(id)
    const now = deps.now()
    state.times = state.times.filter((t) => now - t < 60_000)
    if (state.times.length >= MAX_ASKS_PER_MINUTE) {
      throw new AskError(`Too many questions: the limit is ${MAX_ASKS_PER_MINUTE} per minute. Try again shortly.`, 429)
    }
    if (state.queued >= MAX_QUEUED) throw new AskError('Claude is busy with earlier questions from this page. Try again shortly.', 429)
    state.times.push(now)
    state.queued++
    const run = state.tail.then(() => deps.runner({ prompt: b.prompt as string, system, cwd: canvasDir(dataDir, id), timeoutMs: ASK_TIMEOUT_MS }))
    state.tail = run.catch(() => {}).finally(() => { state.queued-- })
    return { answer: await run }
  }
}

export function registerAskRoute(dataDir: string, deps: Partial<AskDeps> = {}): void {
  const handle = createAskHandler(dataDir, {
    prompter: deps.prompter ?? nativePrompter,
    runner: deps.runner ?? claudeRunner,
    now: deps.now ?? Date.now,
  })
  registerCanvasApi('ask', async (request) => {
    if (request.method !== 'POST') return apiError('Use POST', 405)
    try {
      return json(await handle(request.id, readJson(request)))
    } catch (err) {
      return apiError(err instanceof Error ? err.message : String(err), err instanceof AskError ? err.status : 500)
    }
  })
}
