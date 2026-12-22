import { relPath, type ToolView } from './bridgeToolView'
import type { ChatItem } from '../../../electron/claudeChatTypes'

export type ToolItem = Extract<ChatItem, { kind: 'tool' }>

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

// How one of Claude Code's tool calls reads in the rail.
export function describeClaudeTool(name: string, input: Record<string, unknown>, cwd: string): ToolView {
  const file = str(input.file_path) ?? str(input.notebook_path) ?? str(input.path)
  const path = file ? relPath(file, cwd) : undefined
  switch (name) {
    case 'Read': {
      const from = typeof input.offset === 'number' ? input.offset : undefined
      const range = from === undefined ? undefined : `:${from}${typeof input.limit === 'number' ? `–${from + input.limit - 1}` : ''}`
      return { icon: 'read', verb: 'Read', activeVerb: 'Reading', ask: 'read', target: path, range }
    }
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { icon: 'edit', verb: 'Edited', activeVerb: 'Editing', ask: 'edit', target: path }
    case 'Write':
      return { icon: 'edit', verb: 'Wrote', activeVerb: 'Writing', ask: 'write', target: path }
    case 'Bash':
      return { icon: 'run', verb: 'Ran', activeVerb: 'Running', ask: 'run', target: str(input.description) ?? str(input.command)?.split('\n')[0] }
    case 'Grep':
      return { icon: 'search', verb: 'Searched', activeVerb: 'Searching', ask: 'search', target: str(input.pattern) }
    case 'Glob':
      return { icon: 'search', verb: 'Found files', activeVerb: 'Finding files', ask: 'find files', target: str(input.pattern) }
    case 'WebSearch':
      return { icon: 'search', verb: 'Searched the web', activeVerb: 'Searching the web', ask: 'search the web', target: str(input.query) }
    case 'WebFetch':
      return { icon: 'read', verb: 'Read page', activeVerb: 'Reading page', ask: 'read a page', target: str(input.url) }
    case 'Agent':
    case 'Task':
      return { icon: 'tool', verb: 'Sub-agent', activeVerb: 'Sub-agent', ask: 'start a sub-agent', target: str(input.description) }
    case 'Skill':
      return { icon: 'tool', verb: 'Used skill', activeVerb: 'Using skill', ask: 'use a skill', target: str(input.skill) }
    case 'AskUserQuestion':
      return { icon: 'tool', verb: 'Asked', activeVerb: 'Asking', ask: 'ask' }
    case 'ExitPlanMode':
      return { icon: 'list', verb: 'Planned', activeVerb: 'Planning', ask: 'start on this plan' }
    case 'TodoWrite':
      return { icon: 'list', verb: 'Updated the to-do list', activeVerb: 'Updating the to-do list', ask: 'update the to-do list' }
    default: {
      // mcp__server__some_tool
      const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? []
      const label = tool ? tool.replace(/_/g, ' ') : name
      return { icon: 'tool', verb: label, activeVerb: label, ask: `use ${label}`, target: path ?? server }
    }
  }
}

// The replacements a file edit makes, for its diff.
export function editsOf(name: string, input: Record<string, unknown>): { oldString: string; newString: string }[] {
  const pair = (e: Record<string, unknown>) =>
    typeof e.old_string === 'string' && typeof e.new_string === 'string' ? [{ oldString: e.old_string, newString: e.new_string }] : []
  if (name === 'Edit') return pair(input)
  if (name === 'MultiEdit' && Array.isArray(input.edits)) return input.edits.flatMap(pair)
  return []
}

// The canvas a finished vIDE Canvas publish (or template, or restore) made,
// read from its result ("... version 3. URL: vide-canvas://<id>/").
const CANVAS_TOOL = /^mcp__vide-canvas__canvas_(publish|from_template|restore)$/

export function canvasOfStep(item: ChatItem): { id: string; version: number } | null {
  if (item.kind !== 'tool' || item.status !== 'done' || !CANVAS_TOOL.test(item.name) || !item.result) return null
  const id = /vide-canvas:\/\/([a-z0-9]{12})\//.exec(item.result)?.[1]
  const version = Number(/version (\d+)/.exec(item.result)?.[1])
  return id && Number.isInteger(version) && version > 0 ? { id, version } : null
}

// Steps worth keeping in view once a turn is over; the others fold away.
export function isKeptStep(item: ChatItem): boolean {
  if (item.kind === 'note' || item.kind === 'text') return true
  return item.kind === 'tool' && item.status === 'done' && (editsOf(item.name, item.input).length > 0 || item.name === 'Write' || !!item.images?.length || !!canvasOfStep(item))
}

// What the folded steps were, e.g. "read 2" and "ran 3".
export function countSteps(items: ChatItem[]): { icon: ToolView['icon']; label: string }[] {
  const of = (icon: ToolView['icon']) => items.filter((i) => i.kind === 'tool' && describeClaudeTool(i.name, i.input, '').icon === icon).length
  return ([['read', 'read'], ['search', 'searched'], ['run', 'ran']] as const)
    .map(([icon, verb]) => ({ icon, label: `${verb} ${of(icon)}`, count: of(icon) }))
    .filter((s) => s.count > 0)
    .map(({ icon, label }) => ({ icon, label }))
}

export function changedFiles(items: ChatItem[]): number {
  const files = items.flatMap((i) =>
    i.kind === 'tool' && i.status === 'done' && ['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(i.name)
      ? [i.input.file_path ?? i.input.notebook_path] : [])
  return new Set(files).size
}

export type ChatGroup =
  | { kind: 'user'; item: Extract<ChatItem, { kind: 'user' }> }
  | { kind: 'compacted'; id: string }
  | { kind: 'turn'; id: string; steps: ChatItem[]; answer: ChatItem[]; ms?: number }

// Splits the list at each user message and finished turn. In a turn, the text after the last
// tool call is the answer; everything before it is work on the rail.
export function groupChat(items: ChatItem[]): ChatGroup[] {
  const groups: ChatGroup[] = []
  let turn: Extract<ChatGroup, { kind: 'turn' }> | null = null
  for (const item of items) {
    if (item.kind === 'user' || item.kind === 'compacted') {
      turn = null
      groups.push(item.kind === 'user' ? { kind: 'user', item } : { kind: 'compacted', id: item.id })
      continue
    }
    // Work that follows a finished turn (a background task reporting back, a
    // changed model) is its own turn, so the answer before it stays put.
    if (!turn || (turn.ms !== undefined && item.kind !== 'end')) groups.push((turn = { kind: 'turn', id: item.id, steps: [], answer: [] }))
    if (item.kind === 'end') turn.ms = item.ms
    else turn.steps.push(item)
  }
  for (const group of groups) {
    if (group.kind !== 'turn') continue
    const last = group.steps.findLastIndex((i) => i.kind !== 'text')
    group.answer = group.steps.splice(last + 1)
  }
  return groups
}
