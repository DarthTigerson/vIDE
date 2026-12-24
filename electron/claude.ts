import { BrowserWindow, ipcMain } from 'electron'
import * as pty from 'node-pty'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { writeFile } from 'fs/promises'
import { join } from 'path'
import { getMobileBroadcaster } from './mobile'
import { ROCKY_CODEX_FLAGS, ROCKY_FLAGS, ROCKY_SETTINGS, rockyCodexSpawnEnv, rockySpawnEnv } from './rocky'
import { CODEX_NOTIFY_FLAGS, codexSessionFor, createNotificationScanner } from './codexSession'
import { videAgentPrompt, type VideAgents } from './videAgent'
import { SubagentTracker } from './subagents'
import { REFUSAL_MAX_OUTPUT, refusedBackgroundSession } from './backgroundSession'
import { isMultiRepoProject, MULTI_REPO_PATHS_PROMPT } from './multiRepoPaths'
import { CHAT_FLAGS, ClaudeChat } from './claudeChat'
import { CLAUDE_BROWSER_ARG, CLAUDE_BROWSER_FLAGS, claudeBrowserConfig, CODEX_BROWSER_FLAGS, codexBrowserConfig } from './browserAgents'
import { chatViewPrompt, CLAUDE_CANVAS_FLAGS, claudeCanvasConfig, CODEX_CANVAS_FLAGS, codexCanvasConfig } from './canvas/agents'
import { ChatImageStore } from './chatImages'
import { lastSession, listSessions, sessionsDir, type SavedSession } from './claudeSessions'
import { isTrustedFolder } from './claudeTrust'
import type { ChatAnswer, ChatAttachment, ChatControl, ChatEvent } from './claudeChatTypes'

type SessionMode = 'attach' | 'new' | 'continue' | 'resume'

const COMMANDS: Record<Exclude<SessionMode, 'attach'>, string> = {
  new: 'claude',
  continue: 'claude --continue',
  resume: 'claude --resume',
}

// Codex by default hands its work to a background server that outlives the
// terminal: it would keep using memory after vIDE quits, and not have the PATH
// that keeps links inside vIDE. Versions before that server lack the flag.
const CODEX_FLAGS = `$(codex --help 2>/dev/null | grep -qe --no-daemon && echo --no-daemon) ${CODEX_NOTIFY_FLAGS}`

const CODEX_COMMANDS: typeof COMMANDS = {
  new: `codex ${CODEX_FLAGS}`,
  continue: `codex resume --last ${CODEX_FLAGS}`,
  resume: `codex resume ${CODEX_FLAGS}`,
}

const INSTALL_MESSAGE = "Install it with: npm install -g @anthropic-ai/claude-code"

// Session restore: Claude Code runs SessionStart hooks on startup, /resume,
// /clear and compact, with a JSON payload carrying the current session_id
// and transcript_path. This hook (merged with the user's own hooks, not
// replacing them) saves that payload to a per-instance file named by the
// VIDE_CLAUDE_SESSION_FILE env var, so a restored instance can be respawned
// with `claude --resume <id>` instead of starting a new conversation. The
// path travels via env rather than being baked into this JSON so it never
// needs shell quoting (userData lives under "Application Support").
const SESSION_HOOK_SETTINGS = {
  hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'cat > "$VIDE_CLAUDE_SESSION_FILE"' }] }] },
}

// Asks vIDE before every shell command whether it would open a web page outside
// vIDE (browserGuard.ts). It goes through the running app's socket rather than
// starting a process that loads the check each time. -f, the short timeout and
// `|| true` make any failure allow the command.
// The second one sends a built-in subagent's browser calls to a tab of its own
// (BrowserBridge.browserToolHook): its answer adds a tabId, so each subagent is
// its own Meet tile without Claude passing anything on.
const BROWSER_GUARD_HOOK = {
  PreToolUse: [{
    matcher: 'Bash',
    hooks: [{
      type: 'command',
      command:
        'curl -sf --max-time 2 --unix-socket "$VIDE_BROWSER_SHIM_SOCK" -H "X-Vide-Window-Id: $VIDE_WINDOW_ID" ' +
        '--data-binary @- http://vide-browser-shim/guard-command || true',
    }],
  }, {
    matcher: 'mcp__vide-browser__.*',
    hooks: [{
      type: 'command',
      command:
        'curl -sf --max-time 2 --unix-socket "$VIDE_BROWSER_SHIM_SOCK" -H "X-Vide-Window-Id: $VIDE_WINDOW_ID" ' +
        '-H "X-Vide-Instance-Id: $VIDE_INSTANCE_ID" --data-binary @- http://vide-browser-shim/browser-tool-hook || true',
    }],
  }],
}

// What Claude itself says is happening: subagents starting and finishing (their
// rows in the agent bar, subagents.ts), turns ending, and permission prompts
// (the done sound, handleHookEvent). The response is discarded: a hook's
// stdout would be read as an instruction.
const EVENT_HOOK = {
  hooks: [{
    type: 'command',
    command:
      'curl -sf -o /dev/null --max-time 2 --unix-socket "$VIDE_BROWSER_SHIM_SOCK" -H "X-Vide-Window-Id: $VIDE_WINDOW_ID" ' +
      '-H "X-Vide-Instance-Id: $VIDE_INSTANCE_ID" --data-binary @- http://vide-browser-shim/claude-event || true',
  }],
}
const EVENT_HOOKS = {
  SubagentStart: [EVENT_HOOK],
  SubagentStop: [EVENT_HOOK],
  Stop: [EVENT_HOOK],
  StopFailure: [EVENT_HOOK],
  Notification: [{ matcher: 'permission_prompt', ...EVENT_HOOK }],
}

// Instance ids become filenames and session ids go into the shell command,
// so both must be plain ids (UUIDs in practice).
const SAFE_ID = /^[A-Za-z0-9-]+$/

// Resumes the conversation this instance last had, or starts a new one if none was recorded or its transcript is gone (e.g. a
// /clear that never got a message, or transcript saving turned off).
function restoreCommand(sessionFile: string, codex: boolean): string {
  try {
    const { session_id, transcript_path } = JSON.parse(readFileSync(sessionFile, 'utf8'))
    if (
      typeof session_id === 'string' && SAFE_ID.test(session_id) &&
      typeof transcript_path === 'string' && existsSync(transcript_path)
    ) {
      return codex ? `codex resume ${session_id} ${CODEX_FLAGS}` : `claude --resume ${session_id}`
    }
  } catch {
    // missing or unreadable record — fall through to a fresh session
  }
  return (codex ? CODEX_COMMANDS : COMMANDS).new
}

function hasValidSize(cols: number, rows: number): boolean {
  return Number.isFinite(cols) && Number.isFinite(rows) && cols > 0 && rows > 0
}

// "Busy" detection for the animated status icon: the PTY's raw output stream
// can't distinguish the CLI's own generated output from it echoing the
// user's own keystrokes back to redraw its input box, so a naive "any output
// = busy" heuristic would show "busy" for the entire time the user is typing
// a prompt. Instead, output that arrives within ECHO_WINDOW_MS of our own
// last write to that pty is assumed to be an echo and ignored; output that
// arrives without a recent write behind it is real generation. Busy clears
// itself IDLE_TIMEOUT_MS after the last non-echo output, via a timer rather
// than polling, since "went idle" is a transition that happens purely from
// time passing with no new event to trigger it.
export const ECHO_WINDOW_MS = 400
export const IDLE_TIMEOUT_MS = 1500

interface InstanceState {
  proc?: Pick<pty.IPty, 'pid' | 'kill' | 'write' | 'resize'>
  // Set when the session is shown as a chat instead of a terminal; it is `proc` too.
  chat?: ClaudeChat
  kind?: string
  // Codex is on in Settings, so this Claude session may start it.
  codexAgents?: boolean
  cwd?: string
  lastInputAt: number
  busy: boolean
  busyTimer?: NodeJS.Timeout
  // Claude reported its turn over; the done sound follows once its output
  // settles (see handleHookEvent).
  turnEnded: boolean
  // Last size the renderer asked for. claude:spawn awaits a multi-repo check
  // before creating the PTY, and the renderer's first fit + resize lands
  // during that wait with no process to apply it to; the PTY is spawned at
  // this size instead of 80x24 so the CLI never draws for the wrong width.
  size?: { cols: number; rows: number }
  subagents?: SubagentTracker
  sendDone?: () => void
  sendApproval?: () => void
}

interface WindowState {
  instances: Map<string, InstanceState>
}

interface BrowserBridgeLike {
  getSpawnEnv(windowId: number): Record<string, string>
  registerRoute?(url: string, handler: (windowId: number, body: string, instanceId?: string) => Promise<unknown>): void
  setSubagentLabeler?(labeler: (windowId: number, instanceId: string, agentId: string) => string): void
  subagentStopped?(windowId: number, instanceId: string, agentId: string): void
}

function newInstanceState(): InstanceState {
  return { lastInputAt: 0, busy: false, turnEnded: false }
}

export class ClaudeManager {
  private byWindow = new Map<number, WindowState>()
  private agents?: VideAgents
  // Told when a session's process ends, so what hangs off it (its agent
  // browser tabs) can be closed.
  private onSessionEnd?: (windowId: number, instanceId: string) => void
  private images?: ChatImageStore

  // sessionDir enables session restore (see SESSION_HOOK_SETTINGS); without
  // it every spawn behaves exactly as before.
  constructor(private browserBridge?: BrowserBridgeLike, private sessionDir?: string) {
    if (sessionDir) {
      mkdirSync(sessionDir, { recursive: true })
      this.images = new ChatImageStore(join(sessionDir, 'images'))
      this.images.prune()
    }
  }

  registerHandlers(): void {
    this.browserBridge?.registerRoute?.('/claude-event', async (windowId, body, instanceId) => {
      const inst = instanceId ? this.byWindow.get(windowId)?.instances.get(instanceId) : undefined
      if (inst && instanceId) this.handleHookEvent(inst, instanceId, body, windowId)
      return {}
    })
    // A built-in subagent's Meet tile is named by what it was asked to do.
    this.browserBridge?.setSubagentLabeler?.((windowId, instanceId, agentId) => {
      const agent = this.byWindow.get(windowId)?.instances.get(instanceId)?.subagents?.list().find((a) => a.id === agentId)
      return agent?.description || agent?.type || ''
    })

    ipcMain.handle('claude:spawn', async (event, cwd: string, instanceId: string, mode: SessionMode = 'attach', kind?: string, codexAgents = false) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) return
      const multiRepo = await isMultiRepoProject(cwd)
      if (!win.isDestroyed()) this.spawn(win, cwd, instanceId, mode, kind, multiRepo, codexAgents)
    })

    ipcMain.handle('claude:chat-spawn', async (event, cwd: string, instanceId: string, kind?: string, codexAgents = false) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (win) await this.spawnChat(win, cwd, instanceId, kind, codexAgents)
    })

    ipcMain.handle('claude:chat-continue', async (event, cwd: string, instanceId: string, kind?: string, codexAgents = false, sessionId?: string) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      return win ? this.continueChat(win, cwd, instanceId, kind, codexAgents, sessionId) : false
    })

    ipcMain.handle('claude:chat-sessions', (_event, cwd: string) => this.chatSessions(cwd))

    ipcMain.on('claude:chat-send', (event, instanceId: string, text: string, attachments: ChatAttachment[]) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (win) this.chatOf(win, instanceId)?.send(text, attachments)
    })

    ipcMain.on('claude:chat-answer', (event, instanceId: string, askId: string, answer: ChatAnswer) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (win) this.chatOf(win, instanceId)?.answer(askId, answer)
    })

    ipcMain.on('claude:chat-control', (event, instanceId: string, control: ChatControl) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (win) this.chatOf(win, instanceId)?.handleControl(control)
    })

    ipcMain.on('claude:write', (event, instanceId: string, data: string) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (win) this.write(win, instanceId, data)
    })

    ipcMain.on('claude:resize', (event, instanceId: string, cols: number, rows: number) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (win) this.resize(win, instanceId, cols, rows)
    })

    ipcMain.on('claude:kill', (event, instanceId: string) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (win) this.kill(win, instanceId)
    })
  }

  chatOf(win: BrowserWindow, instanceId: string): ClaudeChat | undefined {
    return this.byWindow.get(win.id)?.instances.get(instanceId)?.chat
  }

  // The same session shown as a chat (claudeChat.ts). Coming from the terminal
  // view this stops the terminal's CLI and resumes its conversation, and the
  // other way round.
  async spawnChat(win: BrowserWindow, cwd: string, instanceId: string, kind?: string, codexAgents = false): Promise<void> {
    const [multiRepo, trusted] = await Promise.all([isMultiRepoProject(cwd), isTrustedFolder(cwd)])
    if (win.isDestroyed()) return
    if (!trusted) {
      const message = 'Claude has not been told to trust this folder yet. Switch to the terminal view and answer its question first.'
      this.send(win, 'claude:chat', instanceId, { type: 'exit', message } satisfies ChatEvent)
      return
    }
    this.spawn(win, cwd, instanceId, 'attach', kind, multiRepo, codexAgents, undefined, true)
  }

  // Moves a chat to another of the project's conversations: `sessionId`, or else
  // the last one. Never to one that a session has open, as two processes would
  // then write to it. False when there is none.
  async continueChat(win: BrowserWindow, cwd: string, instanceId: string, kind?: string, codexAgents = false, sessionId?: string): Promise<boolean> {
    if (!this.sessionDir || !SAFE_ID.test(instanceId)) return false
    const open = this.openSessions()
    const own = this.sessionIdOf(instanceId)
    if (own) open.set(own, instanceId)
    const next = sessionId ?? await lastSession(cwd, open)
    if (!next || !SAFE_ID.test(next) || open.has(next) || win.isDestroyed()) return false
    const transcript_path = join(sessionsDir(cwd), `${next}.jsonl`)
    if (!existsSync(transcript_path)) return false
    const inst = this.stateFor(win.id).instances.get(instanceId)
    inst?.proc?.kill()
    if (inst) inst.proc = inst.chat = undefined
    // Starting the chat resumes whatever this names.
    writeFileSync(join(this.sessionDir, `${instanceId}.json`), JSON.stringify({ session_id: next, transcript_path }))
    await this.spawnChat(win, cwd, instanceId, kind, codexAgents)
    return true
  }

  // The project's conversations, with the session that has each one open.
  async chatSessions(cwd: string): Promise<SavedSession[]> {
    const open = this.openSessions()
    return (await listSessions(cwd)).map((session) => ({ ...session, openIn: open.get(session.id) }))
  }

  // Conversations with a running process, and whose it is.
  private openSessions(): Map<string, string> {
    const open = new Map<string, string>()
    for (const { instances } of this.byWindow.values()) {
      for (const [id, { proc }] of instances) {
        const sessionId = proc && this.sessionIdOf(id)
        if (sessionId) open.set(sessionId, id)
      }
    }
    return open
  }

  private sessionIdOf(instanceId: string): string | undefined {
    try {
      return JSON.parse(readFileSync(join(this.sessionDir!, `${instanceId}.json`), 'utf8')).session_id
    } catch {
      return undefined
    }
  }

  // `kind` is the renderer's AssistantKind; 'rocky' (Rocky Code, VIDE-108)
  // is the same CLI plus ROCKY_FLAGS, on every mode including restore.
  // multiRepo adds MULTI_REPO_PATHS_PROMPT, and Claude gets videAgentPrompt, on
  // every mode too: the CLI re-renders its system prompt from the current
  // flags. 'codex' is OpenAI's
  // CLI: same PTY handling, but none of Claude's flags or hooks;
  // 'rocky-codex' adds Rocky's voice to it.
  // backgroundId opens that background session, which keeps the flags it was
  // started with; only the refusal check below passes it.
  spawn(win: BrowserWindow, cwd: string, instanceId: string, mode: SessionMode = 'attach', kind?: string, multiRepo = false, codexAgents = false, backgroundId?: string, chat = false): void {
    const rocky = kind === 'rocky'
    const rockyCodex = kind === 'rocky-codex'
    const codex = kind === 'codex' || rockyCodex
    const state = this.stateFor(win.id)
    const inst = state.instances.get(instanceId) ?? newInstanceState()
    state.instances.set(instanceId, inst)
    const selectedMode = mode === 'continue' || mode === 'new' || mode === 'resume' ? mode : 'attach'

    const attachingToSameCwd = inst.proc && inst.cwd === cwd && !!inst.chat === chat
    if (selectedMode === 'attach' && attachingToSameCwd) {
      void inst.chat?.replay()
      // The renderer may have reloaded and lost its copy.
      if (inst.subagents?.list().length) this.send(win, 'claude:subagents', instanceId, inst.subagents.list())
      return
    }

    const chatMode = !chat && inst.cwd === cwd ? inst.chat?.modeFlag ?? '' : ''
    inst.proc?.kill()
    inst.proc = undefined
    inst.chat = undefined
    clearTimeout(inst.busyTimer)
    inst.cwd = undefined
    inst.subagents?.clear()
    inst.subagents = new SubagentTracker((agents) => this.send(win, 'claude:subagents', instanceId, agents))
    inst.turnEnded = false
    inst.kind = kind
    inst.codexAgents = codexAgents
    inst.sendDone = () => this.send(win, 'claude:done', instanceId)
    inst.sendApproval = () => this.send(win, 'claude:approval', instanceId)

    try {
      const shell = process.env.SHELL ?? '/bin/zsh'
      // Lets a login flow's `open`/`xdg-open` call route into vIDE's own
      // Browser panel (VIDE-7) instead of escaping to the OS browser.
      const shimEnv = this.browserBridge?.getSpawnEnv(win.id)
      // `-lic` makes this a login shell, which re-derives PATH from scratch
      // via macOS's path_helper — clobbering anything we set in `env`
      // before the shell body runs, so /usr/bin/open would always win over
      // our shim dir if we relied on the env var alone. Re-exporting PATH
      // here, inside the command string, runs after that clobbering.
      const sessionFile =
        this.sessionDir && SAFE_ID.test(instanceId) ? join(this.sessionDir, `${instanceId}.json`) : undefined
      // A plain attach with no live process is a restore (app relaunch or
      // switching back to this project) — pick up where the instance left off.
      let baseCommand = selectedMode === 'attach' && sessionFile
        ? restoreCommand(sessionFile, codex)
        : (codex ? CODEX_COMMANDS : COMMANDS)[selectedMode === 'attach' ? 'new' : selectedMode]
      // One --settings for everything; it is single-quoted in the shell
      // command, so nothing in it may contain an apostrophe.
      const hooks = { ...(sessionFile ? SESSION_HOOK_SETTINGS.hooks : {}), ...(shimEnv ? { ...BROWSER_GUARD_HOOK, ...EVENT_HOOKS } : {}) }
      const settings = { ...(Object.keys(hooks).length > 0 ? { hooks } : {}), ...(rocky ? ROCKY_SETTINGS : {}) }
      // A Codex sub-agent's first start comes with its task.
      const task = codex && selectedMode === 'attach' ? this.agents?.takeTask(instanceId) : undefined
      const prompts = [
        ...(multiRepo ? [MULTI_REPO_PATHS_PROMPT] : []),
        ...(shimEnv && this.agents && !codex ? [videAgentPrompt(codexAgents)] : []),
        ...(chat && !codex ? [chatViewPrompt()] : []),
      ].join('\n\n')
      const codexCanvas = codex ? codexCanvasConfig(shimEnv, instanceId) : null
      const claudeCanvas = codex ? null : claudeCanvasConfig(shimEnv, instanceId)
      const codexBrowser = codex ? codexBrowserConfig(shimEnv, instanceId) : null
      const claudeBrowser = codex ? null : claudeBrowserConfig(shimEnv, instanceId)
      if (claudeCanvas) baseCommand += ` ${CLAUDE_CANVAS_FLAGS}`
      if (claudeBrowser) baseCommand += ` ${claudeCanvas ? CLAUDE_BROWSER_ARG : CLAUDE_BROWSER_FLAGS}`
      if (!codex && Object.keys(settings).length > 0) baseCommand += ` --settings '${JSON.stringify(settings)}'`
      if (rocky) baseCommand += ` ${ROCKY_FLAGS}`
      else if (rockyCodex) baseCommand += ` ${ROCKY_CODEX_FLAGS}`
      else if (prompts && !codex) baseCommand += ' --append-system-prompt "$VIDE_SYSTEM_PROMPT"'
      if (codexCanvas) baseCommand += ` ${CODEX_CANVAS_FLAGS}`
      if (codexBrowser) baseCommand += ` ${CODEX_BROWSER_FLAGS}`
      if (task) baseCommand += ' -- "$VIDE_CODEX_TASK"'
      baseCommand += chat ? ` ${CHAT_FLAGS}` : chatMode
      if (backgroundId) baseCommand = `claude attach ${backgroundId}`
      const command = shimEnv ? `export PATH="${shimEnv.VIDE_BROWSER_SHIM_BIN}:$PATH"; ${baseCommand}` : baseCommand
      const env = {
        ...(process.env as Record<string, string>),
        ...shimEnv,
        ...(shimEnv ? { VIDE_INSTANCE_ID: instanceId } : {}),
        ...(sessionFile ? { VIDE_CLAUDE_SESSION_FILE: sessionFile } : {}),
        ...(rocky ? rockySpawnEnv(prompts || undefined) : {}),
        ...(rockyCodex ? rockyCodexSpawnEnv(prompts || undefined) : {}),
        ...(!rocky && !codex && prompts ? { VIDE_SYSTEM_PROMPT: prompts } : {}),
        ...(task ? { VIDE_CODEX_TASK: task, VIDE_SUB_AGENT: '1' } : {}),
        ...codexCanvas,
        ...claudeCanvas,
        ...codexBrowser,
        ...claudeBrowser,
      }
      if (chat) {
        this.startChat(win, inst, instanceId, { shell, command, cwd, env, sessionFile })
        return
      }
      const proc = pty.spawn(shell, ['-lic', command], {
        name: 'xterm-color',
        cols: inst.size?.cols ?? 80,
        rows: inst.size?.rows ?? 24,
        cwd,
        env,
      })
      inst.proc = proc
      inst.cwd = cwd
      const notified = codex ? createNotificationScanner() : undefined
      let firstOutput = ''
      proc.onData((data) => {
        if (firstOutput.length <= REFUSAL_MAX_OUTPUT) firstOutput += data
        const event = notified?.(data)
        if (codex) this.agents?.handleOutput(instanceId, data)
        if (event === 'approval') {
          this.agents?.handleApproval(instanceId)
          inst.sendApproval?.()
        } else if (event === 'done') {
          // Its report goes to Claude, whose own turn then ends with a sound.
          if (!this.agents?.isAwaited(instanceId)) inst.sendDone?.()
          void this.agents?.handleQuiet(instanceId, proc.pid, true)
        }
        if (!win.isDestroyed()) win.webContents.send('claude:data', instanceId, data)
        getMobileBroadcaster().emit('claude:data', instanceId, data)

        const now = Date.now()
        const sinceInput = now - inst.lastInputAt
        // Likely an echo of our own input, so it can't start a busy episode.
        // It does extend one: typing a follow-up while Claude works hides the
        // real output, and must not make it look finished.
        if (sinceInput <= ECHO_WINDOW_MS && !inst.busy) return

        this.setBusy(win, inst, instanceId, true)
        clearTimeout(inst.busyTimer)
        inst.busyTimer = setTimeout(() => {
          this.setBusy(win, inst, instanceId, false)
          if (codex && sessionFile) void this.recordCodexSession(proc.pid, sessionFile)
          if (codex) void this.agents?.handleQuiet(instanceId, proc.pid)
        }, IDLE_TIMEOUT_MS)
      })
      proc.onExit((exit) => {
        const current = inst.proc === proc && state.instances.get(instanceId) === inst
        if (inst.proc === proc) {
          inst.proc = undefined
          inst.cwd = undefined
          inst.subagents?.clear()
          this.agents?.handleExit(instanceId)
          this.onSessionEnd?.(win.id, instanceId)
        }
        clearTimeout(inst.busyTimer)
        inst.busyTimer = undefined
        inst.turnEnded = false // quitting isn't finishing
        this.setBusy(win, inst, instanceId, false)

        // The conversation is running in the background: open it there instead
        // of leaving the panel on the CLI's refusal.
        if (codex || backgroundId || !current || win.isDestroyed() || exit.exitCode === 0 || firstOutput.length > REFUSAL_MAX_OUTPUT) return
        const refused = refusedBackgroundSession(firstOutput)
        if (refused) this.spawn(win, cwd, instanceId, mode, kind, multiRepo, codexAgents, refused)
      })
    } catch {
      const errorMessage = codex
        ? `\r\nError: 'codex' not found in PATH.\r\nInstall it with: npm install -g @openai/codex\r\n`
        : `\r\nError: 'claude' not found in PATH.\r\n${INSTALL_MESSAGE}\r\n`
      if (!win.isDestroyed()) win.webContents.send('claude:data', instanceId, errorMessage)
      getMobileBroadcaster().emit('claude:data', instanceId, errorMessage)
    }
  }

  private startChat(win: BrowserWindow, inst: InstanceState, instanceId: string, launch: { shell: string; command: string; cwd: string; env: Record<string, string>; sessionFile?: string }): void {
    if (!this.images) return
    const current = () => inst.chat === chat
    this.setBusy(win, inst, instanceId, false)
    const chat: ClaudeChat = new ClaudeChat({
      ...launch,
      images: this.images,
      emit: (event) => { if (current()) this.send(win, 'claude:chat', instanceId, event) },
      onBusy: (busy) => { if (current()) this.setBusy(win, inst, instanceId, busy) },
      onAsk: () => { if (current()) inst.sendApproval?.() },
      onTask: (line) => { if (current()) inst.subagents?.handleTask(line) },
      onExit: () => {
        if (!current()) return
        inst.proc = undefined
        inst.chat = undefined
        inst.cwd = undefined
        inst.turnEnded = false
        inst.subagents?.clear()
        this.agents?.handleExit(instanceId)
        this.onSessionEnd?.(win.id, instanceId)
      },
    })
    inst.chat = chat
    inst.proc = chat
    inst.cwd = launch.cwd
  }

  // Codex's counterpart of Claude's SessionStart hook: same file, same shape.
  // Checked each time the session goes quiet, as /clear and /resume move it to
  // another conversation.
  private async recordCodexSession(pid: number, sessionFile: string): Promise<void> {
    try {
      const record = await codexSessionFor(pid)
      if (record) await writeFile(sessionFile, JSON.stringify(record))
    } catch (err) {
      console.error('[codex] could not record the session to restore:', err)
    }
  }

  // Set once at startup: the two need each other.
  setAgents(agents: VideAgents): void {
    this.agents = agents
  }

  setSessionEndHandler(handler: (windowId: number, instanceId: string) => void): void {
    this.onSessionEnd = handler
  }

  // Whether this session may start vIDE sub-agents: a running Claude.
  agentParent(windowId: number, instanceId: string): { codex: boolean; rocky: boolean } | null {
    const inst = this.byWindow.get(windowId)?.instances.get(instanceId)
    return inst?.proc && (inst.kind === undefined || inst.kind === 'claude' || inst.kind === 'rocky') ? { codex: inst.codexAgents ?? false, rocky: inst.kind === 'rocky' } : null
  }

  // Whether a session is running in this window (comment relay, canvas/relay.ts).
  hasSession(windowId: number, instanceId: string): boolean {
    return !!this.byWindow.get(windowId)?.instances.get(instanceId)?.proc
  }

  isBusy(windowId: number, instanceId: string): boolean {
    return this.byWindow.get(windowId)?.instances.get(instanceId)?.busy ?? false
  }

  askUser(win: BrowserWindow, instanceId: string): void {
    this.send(win, 'claude:approval', instanceId)
  }

  write(win: BrowserWindow, instanceId: string, data: string): void {
    const inst = this.stateFor(win.id).instances.get(instanceId)
    if (!inst) return
    inst.lastInputAt = Date.now()
    inst.proc?.write(data)
  }

  resize(win: BrowserWindow, instanceId: string, cols: number, rows: number): void {
    if (!hasValidSize(cols, rows)) return
    const state = this.stateFor(win.id)
    const inst = state.instances.get(instanceId) ?? newInstanceState()
    state.instances.set(instanceId, inst)
    inst.size = { cols: Math.floor(cols), rows: Math.floor(rows) }
    inst.proc?.resize(inst.size.cols, inst.size.rows)
  }

  kill(win: BrowserWindow, instanceId: string): void {
    const state = this.stateFor(win.id)
    const inst = state.instances.get(instanceId)
    if (!inst) return
    clearTimeout(inst.busyTimer)
    inst.proc?.kill()
    inst.subagents?.clear()
    state.instances.delete(instanceId)
    this.onSessionEnd?.(win.id, instanceId)
  }

  // Busy is only a guess from output timing (a launch banner or a resize
  // repaint looks the same as a reply), fine for the icon but not for a sound.
  // The sound needs Claude's own Stop event (Codex: createNotificationScanner).
  private handleHookEvent(inst: InstanceState, instanceId: string, body: string, windowId: number): void {
    inst.subagents?.handleEvent(body)
    let event: { hook_event_name?: string; agent_id?: unknown; background_tasks?: { type?: string; status?: string }[] } | null
    try {
      event = JSON.parse(body)
    } catch {
      return
    }
    switch (event?.hook_event_name) {
      case 'SubagentStop':
        if (typeof event.agent_id === 'string') this.browserBridge?.subagentStopped?.(windowId, instanceId, event.agent_id)
        return
      case 'Notification': // a permission prompt (see the matcher)
        if (!inst.chat) inst.sendApproval?.() // a chat reports its own
        return
      case 'Stop':
      case 'StopFailure': {
        // With subagents still out, Claude carries on when they report back.
        const tasks = Array.isArray(event.background_tasks) ? event.background_tasks : []
        inst.turnEnded = !tasks.some((task) => task?.type === 'subagent' && task.status === 'running')
        if (this.agents?.hasAwaited(instanceId)) inst.turnEnded = false
        // Otherwise wait for the output to settle: another Stop hook may send
        // Claude back to work, or a queued prompt may start right away.
        if (!inst.busy) this.settleTurn(inst)
      }
    }
  }

  private settleTurn(inst: InstanceState): void {
    if (!inst.turnEnded) return
    inst.turnEnded = false
    inst.sendDone?.()
  }

  private setBusy(win: BrowserWindow, inst: InstanceState, instanceId: string, busy: boolean): void {
    if (inst.busy === busy) return
    inst.busy = busy
    if (busy) this.agents?.handleBusy(instanceId)
    this.send(win, 'claude:busy', instanceId, busy)
    if (!busy) this.settleTurn(inst)
  }

  private send(win: BrowserWindow, channel: string, instanceId: string, ...args: unknown[]): void {
    if (!win.isDestroyed()) win.webContents.send(channel, instanceId, ...args)
    getMobileBroadcaster().emit(channel, instanceId, ...args)
  }

  // Every live Claude PTY, for the RAM panel's per-session rows
  // (system:getMemoryBreakdown). The pid is the login shell; the CLI and its
  // MCP servers are its descendants.
  listProcesses(): { windowId: number; instanceId: string; pid: number }[] {
    return [...this.byWindow].flatMap(([windowId, state]) =>
      [...state.instances].flatMap(([instanceId, inst]) => (inst.proc ? [{ windowId, instanceId, pid: inst.proc.pid }] : []))
    )
  }

  private stateFor(winId: number): WindowState {
    let state = this.byWindow.get(winId)
    if (!state) {
      state = { instances: new Map() }
      this.byWindow.set(winId, state)
    }
    return state
  }

  disposeWindow(winId: number): void {
    const state = this.byWindow.get(winId)
    if (!state) return
    for (const inst of state.instances.values()) {
      clearTimeout(inst.busyTimer)
      inst.subagents?.clear(true)
      inst.proc?.kill()
    }
    this.byWindow.delete(winId)
  }
}
