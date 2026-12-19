import { readFile } from 'fs/promises'

// Subagents a Claude session has running, for the nested rows under it in the
// agent bar. A subagent has no process of its own (it lives inside the parent
// `claude`), so this is driven by the CLI's SubagentStart/SubagentStop hooks
// (see SUBAGENT_HOOKS in claude.ts).
export interface SubagentInfo {
  id: string
  type: string
  // Empty until the CLI has written the agent's meta file.
  description: string
  status: 'running' | 'done'
}

// A finished agent's row stays this long, so a quick one is still seen.
export const DONE_LINGER_MS = 6000
// SubagentStart fires just before the CLI writes agent-<id>.meta.json.
const META_RETRY_MS = [100, 300, 1000, 3000]

const SAFE_ID = /^[A-Za-z0-9_-]+$/

async function readDescription(transcriptPath: string, agentId: string): Promise<string> {
  const path = `${transcriptPath.replace(/\.jsonl$/, '')}/subagents/agent-${agentId}.meta.json`
  for (const delay of META_RETRY_MS) {
    await new Promise((resolve) => setTimeout(resolve, delay))
    try {
      const { description } = JSON.parse(await readFile(path, 'utf8'))
      return typeof description === 'string' ? description : ''
    } catch {
      // not written yet (or half written) — try again
    }
  }
  return ''
}

export class SubagentTracker {
  private agents = new Map<string, SubagentInfo>()
  private timers = new Map<string, NodeJS.Timeout>()

  constructor(private onChange: (agents: SubagentInfo[]) => void) {}

  list(): SubagentInfo[] {
    return [...this.agents.values()]
  }

  // `body` is a hook's JSON payload. Anything unexpected is ignored: the
  // format belongs to the CLI and can change between versions.
  handleEvent(body: string): void {
    let event: Record<string, unknown>
    try {
      event = JSON.parse(body)
    } catch {
      return
    }
    if (!event || typeof event !== 'object') return
    if (event.hook_event_name === 'Stop') return this.reconcile(event.background_tasks)

    const id = event.agent_id
    if (typeof id !== 'string' || !SAFE_ID.test(id)) return
    if (event.hook_event_name === 'SubagentStart') this.start(id, event)
    else if (event.hook_event_name === 'SubagentStop') this.finish(id)
  }

  // Session ended or is being replaced. `silent` when the window is gone.
  clear(silent = false): void {
    this.timers.forEach(clearTimeout)
    this.timers.clear()
    if (this.agents.size === 0) return
    this.agents.clear()
    if (!silent) this.onChange([])
  }

  private start(id: string, event: Record<string, unknown>): void {
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    // A finished agent can be resumed under the same id.
    const agent: SubagentInfo = {
      id,
      type: typeof event.agent_type === 'string' ? event.agent_type : '',
      description: this.agents.get(id)?.description ?? '',
      status: 'running',
    }
    this.agents.set(id, agent)
    this.onChange(this.list())
    if (agent.description || typeof event.transcript_path !== 'string') return
    void readDescription(event.transcript_path, id).then((description) => {
      const current = this.agents.get(id)
      if (!description || !current) return
      this.agents.set(id, { ...current, description })
      this.onChange(this.list())
    })
  }

  private finish(id: string): void {
    const agent = this.agents.get(id)
    if (!agent || agent.status === 'done') return
    this.agents.set(id, { ...agent, status: 'done' })
    this.timers.set(id, setTimeout(() => {
      this.timers.delete(id)
      this.agents.delete(id)
      this.onChange(this.list())
    }, DONE_LINGER_MS))
    this.onChange(this.list())
  }

  // An interrupted agent may never send SubagentStop. The parent's Stop hook
  // lists what is still running in the background, so anything else is over.
  private reconcile(tasks: unknown): void {
    if (!Array.isArray(tasks)) return
    const alive = new Set(tasks.map((task) => task?.id))
    const gone = this.list().filter((agent) => agent.status === 'running' && !alive.has(agent.id))
    if (gone.length === 0) return
    gone.forEach((agent) => this.agents.delete(agent.id))
    this.onChange(this.list())
  }
}
