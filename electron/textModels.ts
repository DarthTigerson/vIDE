import { ipcMain } from 'electron'
import { spawn } from 'child_process'
import { readFile } from 'fs/promises'
import { homedir, tmpdir } from 'os'
import { join } from 'path'
import { createInterface } from 'readline'
import { isContextOverflow } from './bridgeCompact'
import { requestDispatcher } from './bridgeHttp'
import { ThinkTagSplitter } from './bridgeReasoning'
import type { CodexModelInfo, CodexTextModel, ServerTextModel } from './textModelTypes'

// One question, one answer, no tools: how Inline Edit and commit messages use
// a model that isn't Claude. (Claude's CLI is run by those two themselves.)

export interface TextRequest {
  system?: string
  prompt: string
  onText: (text: string) => void
  signal: AbortSignal
}

// Codex starts slower than `claude -p` and reports its answer only when it is
// complete; a local model may first have to read a long prompt.
const CODEX_TIMEOUT_MS = 120_000
const SERVER_TIMEOUT_MS = 5 * 60_000

// The message of the error is shown to the user.
export async function askTextModel(model: CodexTextModel | ServerTextModel, request: TextRequest): Promise<void> {
  if ('codex' in model) await askCodex(model, request)
  else await askServer(model, request)
}

// The user's config is left out, like `--setting-sources ''` for Claude: it
// would start their MCP servers each time. No shell and a read-only sandbox,
// since a diff or a file can contain text that reads like instructions.
const CODEX_COMMAND = [
  'exec codex exec --json --ephemeral --skip-git-repo-check --ignore-user-config --ignore-rules',
  '--sandbox read-only --disable shell_tool',
  `-c 'approval_policy="never"' -c 'model_reasoning_effort="low"'`,
].join(' ')

function askCodex(model: CodexTextModel, { system, prompt, onText, signal }: TextRequest): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return resolve()
    const command = `${CODEX_COMMAND}${model.codex ? ' -m "$VIDE_CODEX_MODEL"' : ''} -`
    const proc = spawn(process.env.SHELL ?? '/bin/zsh', ['-lic', command], {
      cwd: tmpdir(),
      env: { ...process.env, VIDE_CODEX_MODEL: model.codex },
      // Its own process group, so stopping it takes the login shell and the CLI.
      detached: true,
    })
    let answered = false
    let output = ''
    let failure: string | null = null

    const stop = () => {
      try { process.kill(-proc.pid!, 'SIGTERM') } catch { /* already gone */ }
    }
    const timer = setTimeout(() => { failure = 'Timed out'; stop() }, CODEX_TIMEOUT_MS)
    signal.addEventListener('abort', stop)
    const settle = (error?: string) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      if (error && !signal.aborted) reject(new Error(error))
      else resolve()
    }

    createInterface({ input: proc.stdout }).on('line', (line) => {
      let event: { type?: string; message?: string; error?: { message?: string }; item?: { type?: string; text?: string } }
      try { event = JSON.parse(line) } catch { return } // the shell's own output
      if (event.type === 'item.completed' && event.item?.type === 'agent_message' && event.item.text) {
        answered = true
        onText(event.item.text)
      } else if (event.type === 'turn.failed' || event.type === 'error') {
        output += event.error?.message ?? event.message ?? ''
      }
    })
    proc.stderr.on('data', (chunk) => { output = (output + chunk).slice(-4000) })
    proc.stdin.on('error', () => {}) // it exited; 'close' reports that
    proc.stdin.end(system ? `${system}\n\n${prompt}` : prompt)
    proc.on('error', () => settle('Failed to start Codex'))
    proc.on('close', (code) => {
      if (code === 0 && answered) settle()
      else if (code === 127) settle('Codex CLI not found')
      else if (failure) settle(failure)
      else if (/not logged in|codex login|\b401\b/i.test(output)) settle('Codex is not logged in')
      else settle('Codex could not answer')
    })
  })
}

async function askServer(model: ServerTextModel, { system, prompt, onText, signal }: TextRequest): Promise<void> {
  const timeout = AbortSignal.timeout(SERVER_TIMEOUT_MS)
  const fail = (message: string) => { if (!signal.aborted) throw new Error(timeout.aborted ? 'Timed out' : message) }
  let response: Response
  try {
    response = await fetch(`${model.endpoint}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${model.apiKey}` },
      body: JSON.stringify({
        model: model.modelId,
        messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }],
        stream: true,
        ...(model.reasoningEffort ? { reasoning_effort: model.reasoningEffort } : {}),
      }),
      signal: AbortSignal.any([signal, timeout]),
      dispatcher: requestDispatcher(SERVER_TIMEOUT_MS),
    } as RequestInit)
  } catch {
    return fail(`Could not reach ${model.name}`)
  }
  if (!response.ok || !response.body) {
    const body = await response.text().catch(() => '')
    return fail(isContextOverflow(response.status, body) ? `Too long for ${model.name}` : `${model.name} answered with error ${response.status}`)
  }

  const think = new ThinkTagSplitter()
  const decoder = new TextDecoder()
  let buffer = ''
  const readLine = (line: string) => {
    if (!line.startsWith('data:')) return
    let chunk: { choices?: { delta?: { content?: string } }[] }
    try { chunk = JSON.parse(line.slice('data:'.length)) } catch { return } // [DONE]
    const { text } = think.push(chunk.choices?.[0]?.delta?.content ?? '')
    if (text) onText(text)
  }
  try {
    for await (const bytes of response.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(bytes, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      lines.forEach(readLine)
    }
    readLine(buffer)
    const { text } = think.flush()
    if (text) onText(text)
  } catch {
    fail(`${model.name} stopped answering`)
  }
}

// The models this Codex login can use, from the list the CLI itself keeps.
// Empty until Codex has run once.
export async function listCodexModels(): Promise<CodexModelInfo[]> {
  try {
    const file = join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'models_cache.json')
    const { models } = JSON.parse(await readFile(file, 'utf8')) as { models: { slug: string; display_name?: string; visibility?: string }[] }
    return models.filter((m) => m.visibility === 'list').map((m) => ({ id: m.slug, label: m.display_name ?? m.slug }))
  } catch {
    return []
  }
}

export function registerTextModelHandlers(): void {
  ipcMain.handle('codex:models', () => listCodexModels())
}
