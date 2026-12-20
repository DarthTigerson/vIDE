// Styled after this repo's own commit history (see `git log`): short, plain,
// present/past-tense descriptions — no Conventional Commits type prefixes,
// no trailing period, one line.
export const DEFAULT_COMMIT_PROMPT =
  'Write a single-line git commit message summarizing this diff, in the style of a short, plain, imperative or past-tense description (e.g. "Added editor commands to command palette", "fixed discard panel") — no type prefixes like feat:/fix:, no trailing period, no markdown, no explanation. Respond with ONLY the commit message.'

export function buildCommitMessagePrompt(diff: string, customInstruction: string, rocky = false): string {
  const instruction = [customInstruction.trim() || DEFAULT_COMMIT_PROMPT, ...(rocky ? [ROCKY_COMMIT_RULES] : [])].join('\n\n')
  return `${instruction}\n\n<diff>\n${diff}\n</diff>`
}

export function postProcessCommitMessage(raw: string): string | null {
  let text = raw.trim()
  if (!text) return null

  const fenced = text.match(/```[a-zA-Z0-9]*\n?([\s\S]*?)\n?```/)
  if (fenced) text = fenced[1].trim()

  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1).trim()
  }

  return text || null
}

// What generate() resolves with. 'auth' is the CLI saying its login is gone
// (expired OAuth token, logged out, rejected key) — the one failure the user
// can fix themselves with /login, so the renderer surfaces it differently.
// `reason` is for the user, from the models that aren't Claude.
export type CommitMessageResult = { message: string } | { error: 'auth' | 'failed'; reason?: string }

const AUTH_FAILURE = /\/login|not logged in|invalid api key|oauth token|authentication_error|\b401\b/i

export function isAuthFailure(output: string): boolean {
  return AUTH_FAILURE.test(output)
}

import { BrowserWindow, ipcMain } from 'electron'
import { spawn } from 'child_process'
import { resolveClaudePath } from './claudePath'
import { ROCKY_COMMIT_RULES } from './rocky'
import { askTextModel } from './textModels'
import type { CodexTextModel, ServerTextModel, TextModel } from './textModelTypes'

const TIMEOUT_MS = 30000

export class CommitMessageManager {
  private currentByWindow = new Map<number, { kill: () => unknown }>()

  registerHandlers(): void {
    ipcMain.handle(
      'commitMessage:generate',
      (event, diff: string, model: TextModel, customPrompt: string, rocky?: boolean) => {
        const win = BrowserWindow.fromWebContents(event.sender)
        if (!win) return Promise.resolve(null)
        return this.generate(win.id, diff, model, customPrompt, rocky)
      }
    )
  }

  disposeWindow(windowId: number): void {
    this.currentByWindow.get(windowId)?.kill()
    this.currentByWindow.delete(windowId)
  }

  async generate(
    windowId: number,
    diff: string,
    model: TextModel,
    customPrompt: string,
    rocky = false
  ): Promise<CommitMessageResult> {
    this.currentByWindow.get(windowId)?.kill()

    if (!diff.trim()) return { error: 'failed' }

    const prompt = buildCommitMessagePrompt(diff, customPrompt, rocky)
    if (typeof model !== 'string') return this.ask(windowId, model, prompt)

    const claudePath = await resolveClaudePath()
    if (!claudePath) return { error: 'failed' }

    return new Promise((resolve) => {
      try {
        const proc = spawn(
          claudePath,
          [
            '-p', prompt,
            '--model', model,
            '--output-format', 'text',
            '--no-session-persistence',
            '--tools', '',
            '--setting-sources', '',
          ],
          { stdio: ['pipe', 'pipe', 'pipe'] }
        )
        proc.stdin.end()

        this.currentByWindow.set(windowId, proc)

        let stdout = ''
        let stderr = ''
        let settled = false

        const finish = (result: CommitMessageResult) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          if (this.currentByWindow.get(windowId) === proc) this.currentByWindow.delete(windowId)
          resolve(result)
        }

        const timer = setTimeout(() => {
          proc.kill()
          finish({ error: 'failed' })
        }, TIMEOUT_MS)

        proc.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
        // `claude -p` prints its auth errors on stdout or stderr depending on
        // the version, so both are checked.
        proc.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
        proc.on('error', () => finish({ error: 'failed' }))
        proc.on('close', (code) => {
          if (code !== 0) {
            finish({ error: isAuthFailure(stdout + stderr) ? 'auth' : 'failed' })
            return
          }
          const message = postProcessCommitMessage(stdout)
          finish(message ? { message } : { error: 'failed' })
        })
      } catch {
        resolve({ error: 'failed' })
      }
    })
  }

  private async ask(windowId: number, model: CodexTextModel | ServerTextModel, prompt: string): Promise<CommitMessageResult> {
    const controller = new AbortController()
    const request = { kill: () => controller.abort() }
    this.currentByWindow.set(windowId, request)
    let text = ''
    try {
      await askTextModel(model, { prompt, signal: controller.signal, onText: (part) => { text += part } })
      const message = controller.signal.aborted ? null : postProcessCommitMessage(text)
      return message ? { message } : { error: 'failed' }
    } catch (err) {
      return { error: 'failed', reason: (err as Error).message }
    } finally {
      if (this.currentByWindow.get(windowId) === request) this.currentByWindow.delete(windowId)
    }
  }
}
