import { randomUUID } from 'crypto'
import { codexSessionFor } from './codexSession'
import { imagesSince, readTurns, type CodexTurn } from './codexTurns'
import { buildMarkedCommand, cleanScriptOutput, waitForScriptResult } from './scriptRun'

// Sub-agents Claude starts in vIDE itself: a Codex session, or a terminal
// running a command. Unlike Claude's own subagents these are real sessions
// with a row the user can open and type in.
//
// Claude uses the `vide-agent` command (VIDE_AGENT_SCRIPT, next to the `open`
// shim on PATH) and runs it in the background. It ends once the agent has
// something to report, and Claude Code wakes itself when a background command
// ends. So the report is the command's output, and nothing has to poll.

export const VIDE_AGENT_ROUTE = '/vide-agent'
export const MAX_CODEX_AGENTS = 3
export const MAX_TERMINAL_AGENTS = 5
// A --keep terminal reports what it printed in its first moments.
export const KEEP_REPORT_MS = 3000
// The window has this long to open the row and start the session.
export const OPEN_TIMEOUT_MS = 20_000
const COMMAND_TIMEOUT_MS = 24 * 60 * 60 * 1000
const MAX_TAIL_CHARS = 64 * 1024
// Codex announces a finished turn slightly before it is in the session file.
const TURN_RETRIES = 12
const TURN_RETRY_MS = 250
const CODEX_ENTER_DELAY_MS = 300

// Codex's question in a folder it has not worked in before. It asks before
// anything else and sends no notification for it.
const TRUST_QUESTION = 'Trust and continue'

// First line of every answer: the id to wait for, or "-". Then the text.
export const VIDE_AGENT_SCRIPT = `#!/bin/sh
# Lets Claude start sub-agents the user can see in vIDE (electron/videAgent.ts).
if [ -z "$VIDE_INSTANCE_ID" ] || [ -z "$VIDE_BROWSER_SHIM_SOCK" ]; then
  echo "vide-agent only works in a Claude session inside vIDE" >&2
  exit 1
fi
post() {
  for arg in "$@"; do
    set -- "$@" --data-urlencode "arg=$arg"
    shift
  done
  answer=$(curl -sS --unix-socket "$VIDE_BROWSER_SHIM_SOCK" -H "X-Vide-Window-Id: $VIDE_WINDOW_ID" \\
    -H "X-Vide-Instance-Id: $VIDE_INSTANCE_ID" "$@" http://vide-browser-shim${VIDE_AGENT_ROUTE}) || {
    echo "vide-agent: could not reach vIDE" >&2
    exit 1
  }
  case "$answer" in
    error:*) printf '%s\\n' "$answer" >&2; exit 1 ;;
  esac
  id=$(printf '%s\\n' "$answer" | sed -n 1p)
  printf '%s\\n' "$answer" | sed 1d
}
# "-" as the last argument: the text comes from stdin.
last=
for last in "$@"; do :; done
if [ "$last" = "-" ]; then
  text=$(cat)
  n=$#
  for arg in "$@"; do
    n=$((n - 1))
    [ "$n" -gt 0 ] && set -- "$@" "$arg"
    shift
  done
  set -- "$@" "$text"
fi
[ $# -gt 0 ] || set -- help
post "$@"
[ "$id" = "-" ] || post wait "$id"
`

const USAGE = `vide-agent codex "<name>" "<task>"         start Codex on a task, then wait for its report
vide-agent terminal "<name>" "<command>"   run a command in a visible terminal, then wait for its output
vide-agent terminal --keep "<name>" "<command>"   the same for something that never ends, like a dev server: returns at once
vide-agent send <id> "<text>"              give an idle agent its next task or command, then wait
vide-agent wait <id>                       wait for the report again
vide-agent read <id>                       what it is doing, and its last report or output
vide-agent list
vide-agent close <id>
"-" as the last argument reads the text from stdin.`

// Without it Claude reaches for vide-agent when asked for "agents in the browser".
const BROWSER_AGENTS_PROMPT =
  '- Agents that work in the browser are your own subagents (the Agent tool, a type with the vide-browser tools), not `vide-agent`: each one gets a live page of its own in the user\'s Agent Meet.'

// Added to Claude's system prompt. Codex is only mentioned when it is on.
export function videAgentPrompt(codex: boolean): string {
  return [
    'SUB-AGENTS IN vIDE: the `vide-agent` shell command starts sub-agents the user can watch, open and type into, as rows under this session. They come on top of any other sub-agents you have. Run `vide-agent help` for all commands.',
    ...(codex ? [
      '- `vide-agent codex "<short name>" - <<\'EOF\'` followed by the task hands work to OpenAI Codex. Use it for visual work (images, icons, illustrations, visual polish), or when the user asks for Codex; not for ordinary coding. ' +
      'Codex sees nothing of this conversation: give it the goal, the files, the constraints and where to save its work, and leave those files alone until it reports. The user answers its permission questions, not you.',
    ] : []),
    '- `vide-agent terminal "<short name>" "<command>"` runs a command in a visible terminal. The user wants to watch real work happen, so always use it, not your normal shell, for tests, type checks, builds, installs, scripts, dev servers and logs (`--keep` for one that never ends), however short. ' +
    'Your normal shell is for quick looks and small steps: reading and searching files, git, listing processes. Run the next command of the same sort in the same terminal with `send` instead of opening another. ' +
    'A command that stops to ask something waits for the user, so pass flags like `--yes`/`-y` or `CI=1` to keep it from asking.',
    '- Always run these with run_in_background: the command ends with the agent\'s report, and that wakes you. Until then do other work or end your turn; never poll or sleep. (`--keep`, `read`, `list` and `close` return at once.)',
    '- `vide-agent send <id> "<text>"` gives the same agent a follow-up. Once you have checked its work and need nothing more from it, close it with `vide-agent close <id>`: a finished agent still takes up memory. Leave it open only if it failed and the user should look, if the user asks, or for a `--keep` terminal.',
    '- `vide-agent` sub-agents do not open web pages for the user. If a report names a page the user should see, open it yourself.',
    BROWSER_AGENTS_PROMPT,
  ].join('\n')
}

const CODEX_PREAMBLE =
  'Claude Code started you as a sub-agent inside vIDE. Your final message is sent back to Claude, so finish with what you did and the full paths of the files you made or changed. ' +
  'Do not open web pages or browsers: if there is a page to look at, give its address or path in that message and Claude opens it.\n\n'

// Said when it matters: Claude tends to forget it from its system prompt.
const closeReminder = (id: string): string =>
  `\n\n[vIDE: it is still open. Send a follow-up with vide-agent send ${id}, or close it once you need nothing more: vide-agent close ${id}]`

type Status = 'starting' | 'working' | 'waiting' | 'idle'

interface Agent {
  id: string
  windowId: number
  parentId: string
  type: 'codex' | 'terminal'
  // Started by a Rocky session.
  rocky: boolean
  name: string
  status: Status
  // Handed to the session when it starts (codex).
  task?: string
  // Turns already reported (codex).
  seen: number
  settling: boolean
  tail: string
  token: string
  report: string
  waiters: Set<(report: string) => void>
  openTimer?: NodeJS.Timeout
  unwatch?: () => void
}

export interface OpenAgentRequest {
  id: string
  parentId: string
  // A Rocky session gets Rocky Codex.
  kind: 'codex' | 'rocky-codex' | 'terminal'
  name: string
  command?: string
}

export interface VideAgentDeps {
  // null when the session may not start agents, else whether Codex is on and
  // whether the session is Rocky.
  parent: (windowId: number, instanceId: string) => { codex: boolean; rocky: boolean } | null
  // false when the window is gone.
  open: (windowId: number, request: OpenAgentRequest) => boolean
  close: (windowId: number, id: string) => void
  writeCodex: (windowId: number, id: string, data: string) => void
  isCodexBusy: (windowId: number, id: string) => boolean
  writeTerminal: (windowId: number, id: string, data: string) => void
  watchTerminal: (windowId: number, id: string, onData: (data: string) => void, onExit: () => void) => () => void
  // The session asks the user something.
  askUser: (windowId: number, id: string) => void
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function codexReport(name: string, id: string, turns: CodexTurn[], images: string[]): string {
  const last = turns[turns.length - 1]
  const files = [...new Set(turns.flatMap((turn) => turn.files))]
  const outcome = last.error ? `could not finish: ${last.error}` : last.interrupted ? 'was stopped by the user before it finished.' : 'finished.'
  return [
    `Codex sub-agent "${name}" (${id}) ${outcome}`,
    ...(last.message ? [`Its report:\n${last.message}`] : []),
    ...(files.length ? [`Files it edited:\n${files.join('\n')}`] : []),
    ...(images.length ? [`Images it generated:\n${images.join('\n')}`] : []),
  ].join('\n\n')
}

export class VideAgents {
  private agents = new Map<string, Agent>()

  constructor(private deps: VideAgentDeps) {}

  // The vide-agent route. Never rejects: the script prints what it gets.
  async handle(windowId: number, parentId: string | undefined, body: string, signal?: AbortSignal): Promise<string> {
    try {
      const parent = parentId ? this.deps.parent(windowId, parentId) : null
      if (!parent || !parentId) throw new Error('only a Claude session can start sub-agents')
      const [verb, ...args] = new URLSearchParams(body).getAll('arg')
      switch (verb) {
        case 'codex':
          if (!parent.codex) throw new Error('Codex is turned off in vIDE (Settings → Codex)')
          return this.startCodex(windowId, parentId, args, parent.rocky)
        case 'terminal': return await this.startTerminal(windowId, parentId, args)
        case 'send': return this.send(this.find(parentId, args[0]), args[1])
        case 'wait': return `-\n${await this.wait(this.find(parentId, args[0]), signal)}`
        case 'read': return `-\n${this.describe(this.find(parentId, args[0]))}`
        case 'list': {
          const own = [...this.agents.values()].filter((a) => a.parentId === parentId)
          return `-\n${own.map((a) => `${a.id}  ${a.status}  ${a.name}`).join('\n') || 'No sub-agents are open.'}`
        }
        case 'close': {
          const agent = this.find(parentId, args[0])
          this.deps.close(windowId, agent.id)
          return `-\nClosed "${agent.name}".`
        }
        case 'help': return `-\n${USAGE}`
        default: throw new Error(`unknown command "${verb ?? ''}"\n${USAGE}`)
      }
    } catch (err) {
      return `error: ${err instanceof Error ? err.message : String(err)}`
    }
  }

  // ---- What ClaudeManager tells us about the sessions it runs ----

  // The task for a Codex session that is being started for the first time.
  takeTask(id: string): string | undefined {
    const agent = this.agents.get(id)
    if (!agent?.task) return undefined
    const { task } = agent
    agent.task = undefined
    agent.status = 'working'
    clearTimeout(agent.openTimer)
    return task
  }

  handleOutput(id: string, data: string): void {
    const agent = this.agents.get(id)
    if (!agent) return
    const asked = agent.tail.includes(TRUST_QUESTION)
    agent.tail = (agent.tail + data).slice(-MAX_TAIL_CHARS)
    if (agent.seen === 0 && !asked && agent.tail.includes(TRUST_QUESTION)) {
      agent.status = 'waiting'
      this.deps.askUser(agent.windowId, id)
    }
  }

  handleApproval(id: string): void {
    const agent = this.agents.get(id)
    if (agent) agent.status = 'waiting'
  }

  // Output again: the question was answered.
  handleBusy(id: string): void {
    const agent = this.agents.get(id)
    if (agent?.status === 'waiting') agent.status = 'working'
  }

  // The session went quiet or announced a finished turn (`finished`).
  async handleQuiet(id: string, pid: number, finished = false): Promise<void> {
    const agent = this.agents.get(id)
    if (!agent || agent.settling) return
    agent.settling = true
    try {
      for (let attempt = 0; attempt < (finished ? TURN_RETRIES : 1); attempt++) {
        if (attempt > 0) await sleep(TURN_RETRY_MS)
        const session = await codexSessionFor(pid)
        if (!session) continue
        const turns = await readTurns(session.transcript_path)
        // /clear and /resume move the session to another conversation.
        const fresh = turns.slice(turns.length < agent.seen ? 0 : agent.seen)
        if (fresh.length === 0) continue
        agent.seen = turns.length
        const images = await imagesSince(session, fresh[0].startedAt)
        agent.status = 'idle'
        this.deliver(agent, codexReport(agent.name, id, fresh, images) + closeReminder(id))
        return
      }
      // Quiet with the turn still open: a question, or a long command.
    } catch (err) {
      console.error('[vide-agent] could not read the Codex session:', err)
    } finally {
      agent.settling = false
    }
  }

  handleExit(id: string): void {
    const agent = this.agents.get(id)
    if (!agent) return
    const output = cleanScriptOutput(agent.tail.slice(-4000), agent.token)
    this.remove(agent, agent.status === 'idle'
      ? `"${agent.name}" (${id}) is closed.`
      : `"${agent.name}" (${id}) was closed before it finished.${output && agent.type === 'terminal' ? `\n\nIts last output:\n${output}` : ''}`)
  }

  // Whether this id is a sub-agent Claude started (vs. a top-level session).
  isSubAgent(windowId: number, id: string): boolean {
    return this.agents.get(id)?.windowId === windowId
  }

  // For the browser's tab grouping (VIDE-200): whether this is a sub-agent, and
  // the top-level session at the root of its parent chain (itself, if it is one).
  sessionInfo(windowId: number, id: string): { isSubAgent: boolean; mainSessionId: string } {
    let agent = this.agents.get(id)
    if (agent?.windowId !== windowId) return { isSubAgent: false, mainSessionId: id }
    let root = agent.parentId
    // Parents are Claude sessions today; the walk (and the bound) keep a
    // nested sub-agent in its main session's group if that ever changes.
    for (let depth = 0; depth < 8; depth++) {
      agent = this.agents.get(root)
      if (!agent) break
      root = agent.parentId
    }
    return { isSubAgent: true, mainSessionId: root }
  }

  // Someone will tell Claude about this one's finished turn.
  isAwaited(id: string): boolean {
    return (this.agents.get(id)?.waiters.size ?? 0) > 0
  }

  // This Claude session will be woken by an agent, so it isn't done yet.
  hasAwaited(parentId: string): boolean {
    return [...this.agents.values()].some((agent) => agent.parentId === parentId && agent.waiters.size > 0)
  }

  // ---- Commands ----

  private startCodex(windowId: number, parentId: string, [name, task]: string[], rocky: boolean): string {
    if (!name?.trim() || !task?.trim()) throw new Error('usage: vide-agent codex "<name>" "<task>"')
    this.checkRoom(windowId, 'codex', MAX_CODEX_AGENTS)
    const agent = this.add(windowId, parentId, 'codex', name)
    agent.rocky = rocky
    agent.task = CODEX_PREAMBLE + task
    this.open(agent)
    return `${agent.id}\nStarted Codex sub-agent "${agent.name}" (${agent.id}). Its report follows when it is done.`
  }

  private async startTerminal(windowId: number, parentId: string, args: string[]): Promise<string> {
    const keep = args[0] === '--keep'
    const [name, command] = keep ? args.slice(1) : args
    if (!name?.trim() || !command?.trim()) throw new Error('usage: vide-agent terminal [--keep] "<name>" "<command>"')
    this.checkRoom(windowId, 'terminal', MAX_TERMINAL_AGENTS)
    const agent = this.add(windowId, parentId, 'terminal', name)
    agent.unwatch = this.deps.watchTerminal(
      windowId,
      agent.id,
      (data) => {
        clearTimeout(agent.openTimer)
        agent.tail = (agent.tail + data).slice(-MAX_TAIL_CHARS)
      },
      () => this.handleExit(agent.id),
    )
    this.run(agent, command, (marked) => this.open(agent, marked))
    if (!keep) return `${agent.id}\nStarted terminal "${agent.name}" (${agent.id}). Its output follows when the command ends.`
    // Stop waiting afterwards, or this session would count as about to be woken
    // (hasAwaited) for as long as the server runs.
    const stop = new AbortController()
    const early = await Promise.race([this.wait(agent, stop.signal), sleep(KEEP_REPORT_MS).then(() => '')])
    stop.abort()
    return `-\n${early || this.describe(agent)}`
  }

  private send(agent: Agent, text: string | undefined): string {
    if (!text?.trim()) throw new Error('usage: vide-agent send <id> "<text>"')
    if (agent.status === 'waiting') throw new Error(`"${agent.name}" is waiting for the user to answer a question first`)
    if (agent.status !== 'idle' || (agent.type === 'codex' && this.deps.isCodexBusy(agent.windowId, agent.id))) {
      throw new Error(`"${agent.name}" is still working; use: vide-agent wait ${agent.id}`)
    }
    agent.status = 'working'
    agent.report = ''
    if (agent.type === 'terminal') {
      this.run(agent, text, (marked) => this.deps.writeTerminal(agent.windowId, agent.id, marked))
    } else {
      // A bracketed paste, so line breaks don't send it early, then Enter once
      // Codex has taken it in. An ESC in the text could end the paste.
      this.deps.writeCodex(agent.windowId, agent.id, `\x1b[200~${text.replace(/\x1b/g, '')}\x1b[201~`)
      setTimeout(() => this.deps.writeCodex(agent.windowId, agent.id, '\r'), CODEX_ENTER_DELAY_MS)
    }
    return `${agent.id}\nSent to "${agent.name}". Its report follows when it is done.`
  }

  private wait(agent: Agent, signal?: AbortSignal): Promise<string> {
    if (agent.status === 'idle') return Promise.resolve(agent.report || `"${agent.name}" is idle.`)
    return new Promise((resolve) => {
      agent.waiters.add(resolve)
      // Claude stopped the command: nobody is listening any more.
      signal?.addEventListener('abort', () => agent.waiters.delete(resolve))
    })
  }

  private describe(agent: Agent): string {
    const state = {
      starting: 'is starting.',
      working: 'is working.',
      waiting: 'is waiting for the user to answer a question.',
      idle: 'is idle.',
    }[agent.status]
    const detail = agent.type === 'terminal' ? cleanScriptOutput(agent.tail, agent.token) : agent.report
    return `"${agent.name}" (${agent.id}) ${state}${detail ? `\n\n${agent.type === 'terminal' ? 'Output so far' : 'Last report'}:\n${detail}` : ''}`
  }

  // ---- Internals ----

  // Runs a command line in the terminal; reports once it ends.
  private run(agent: Agent, command: string, start: (marked: string) => void): void {
    const token = randomUUID().slice(0, 8)
    agent.token = token
    agent.tail = ''
    const result = waitForScriptResult({
      token,
      timeoutMs: COMMAND_TIMEOUT_MS,
      startTimeoutMs: COMMAND_TIMEOUT_MS,
      subscribe: (onData, onExit) => this.deps.watchTerminal(agent.windowId, agent.id, onData, onExit),
    })
    void result.then((r) => {
      // 'exited' is handleExit's to report.
      if (r.status !== 'done' || agent.token !== token) return
      agent.status = 'idle'
      this.deliver(agent, `The command in terminal "${agent.name}" (${agent.id}) ended with exit code ${r.exitCode}.\n\nOutput:\n${r.output || '(none)'}${closeReminder(agent.id)}`)
    })
    start(buildMarkedCommand(command, token))
    if (agent.status === 'starting') agent.status = 'working'
  }

  // By id, or by name when only one has it: Claude tends to try the name.
  private find(parentId: string, id: string | undefined): Agent {
    const own = [...this.agents.values()].filter((a) => a.parentId === parentId)
    const named = own.filter((a) => a.name === id)
    const agent = own.find((a) => a.id === id) ?? (named.length === 1 ? named[0] : undefined)
    if (!agent) throw new Error(`no open sub-agent "${id ?? ''}"; see: vide-agent list`)
    return agent
  }

  private checkRoom(windowId: number, type: Agent['type'], max: number): void {
    const open = [...this.agents.values()].filter((agent) => agent.windowId === windowId && agent.type === type)
    if (open.length < max) return
    throw new Error(
      `${max} ${type} sub-agents are already open, the most vIDE allows. Reuse one with send, or close a finished one:\n` +
      open.map((agent) => `${agent.id}  ${agent.status}  ${agent.name}`).join('\n')
    )
  }

  private add(windowId: number, parentId: string, type: Agent['type'], name: string): Agent {
    const agent: Agent = {
      id: `${type}-${randomUUID().slice(0, 8)}`,
      windowId, parentId, type,
      name: name.trim().replace(/\s+/g, ' ').slice(0, 60),
      rocky: false, status: 'starting', seen: 0, settling: false, tail: '', token: '', report: '', waiters: new Set(),
    }
    this.agents.set(agent.id, agent)
    return agent
  }

  private open(agent: Agent, command?: string): void {
    const { id, parentId, name, windowId } = agent
    const kind = agent.type === 'codex' && agent.rocky ? 'rocky-codex' : agent.type
    // Before opening: the session may start, and clear this, right away.
    agent.openTimer = setTimeout(() => {
      this.deps.close(windowId, id)
      this.remove(agent, `vIDE could not open "${name}"; nothing was started.`)
    }, OPEN_TIMEOUT_MS)
    if (!this.deps.open(windowId, { id, parentId, kind, name, ...(command ? { command } : {}) })) {
      this.remove(agent, '')
      throw new Error('the vIDE window this session belongs to is no longer open')
    }
  }

  private deliver(agent: Agent, report: string): void {
    agent.report = report
    const waiters = [...agent.waiters]
    agent.waiters.clear()
    waiters.forEach((resolve) => resolve(report))
  }

  private remove(agent: Agent, report: string): void {
    clearTimeout(agent.openTimer)
    agent.unwatch?.()
    this.agents.delete(agent.id)
    // Also for a wait that is only just on its way in.
    this.deliver(agent, report)
  }
}
