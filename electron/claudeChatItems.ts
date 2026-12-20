import type { ChatImage, ChatItem } from './claudeChatTypes'

// Turns Claude Code's messages into chat items. Its transcript files and its
// stream-json output use the same user/assistant shape, so both go through here.

export interface RawImage {
  mediaType: string
  data: string
}

// An item whose pictures haven't been stored yet (chatImages.ts).
export type RawItem = ChatItem & { rawImages?: RawImage[] }

const MAX_RESULT = 4000
const MAX_INPUT = 12_000

type Block = Record<string, unknown> & { type?: string }

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}\n… [truncated]` : s)
const tag = (text: string, name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1].trim()
// eslint-disable-next-line no-control-regex
const stripAnsi = (s: string) => s.replace(/\x1b\[[\d;]*m/g, '')

function clipInput(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object') return {}
  return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, typeof v === 'string' ? clip(v, MAX_INPUT) : v]))
}

function imagesIn(blocks: Block[]): RawImage[] {
  return blocks.flatMap((b) => {
    const source = b.type === 'image' ? (b.source as Record<string, unknown> | undefined) : undefined
    return source?.type === 'base64' && typeof source.data === 'string'
      ? [{ mediaType: str(source.media_type) || 'image/png', data: source.data }]
      : []
  })
}

const textIn = (blocks: Block[]) => blocks.filter((b) => b.type === 'text').map((b) => str(b.text)).join('\n')

// Text the user typed, or what Claude Code put in the conversation in its place.
function userText(id: string, raw: string, rawImages: RawImage[]): RawItem[] {
  const text = raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
  if (text.startsWith('[Request interrupted')) return [{ kind: 'note', id, text: 'Stopped' }]
  const command = tag(text, 'command-name')
  if (command) return [{ kind: 'user', id, text: [command, tag(text, 'command-args')].filter(Boolean).join(' ') }]
  const output = tag(text, 'local-command-stdout') ?? tag(text, 'local-command-stderr')
  if (output !== undefined) return output ? [{ kind: 'note', id, text: clip(stripAnsi(output), MAX_RESULT) }] : []
  if (text.startsWith('<task-notification>')) {
    const summary = tag(text, 'summary')
    const tone = ({ completed: 'ok', failed: 'error' } as const)[tag(text, 'status') ?? '']
    return summary ? [{ kind: 'note', id, text: summary, ...(tone ? { tone } : {}) }] : []
  }
  if (text.startsWith('<local-command-caveat>')) return []
  if (!text && rawImages.length === 0) return []
  return [{ kind: 'user', id, text, ...(rawImages.length ? { rawImages } : {}) }]
}

export class ChatItems {
  // Calls still waiting for their result, which arrives in a later message.
  private open = new Map<string, Extract<ChatItem, { kind: 'tool' }>>()

  // The items a message adds or changes.
  read(raw: unknown): RawItem[] {
    const line = raw as Record<string, unknown> | null
    if (!line || typeof line !== 'object') return []
    const id = str(line.uuid)
    if (line.type === 'system') {
      if (line.subtype === 'compact_boundary') return [{ kind: 'compacted', id }]
      if (line.subtype === 'turn_duration' && typeof line.durationMs === 'number') return [{ kind: 'end', id, ms: line.durationMs }]
      return []
    }
    if (line.type !== 'user' && line.type !== 'assistant') return []
    // A subagent's own messages; it has its row in the activity bar.
    if (line.isSidechain || line.parent_tool_use_id) return []
    if (line.isMeta || line.isCompactSummary) return []

    const content = (line.message as { content?: unknown } | undefined)?.content
    if (typeof content === 'string') return line.type === 'user' ? userText(id, content, []) : [{ kind: 'text', id, text: content }]
    if (!Array.isArray(content)) return []
    const blocks = content as Block[]
    return line.type === 'assistant' ? this.assistant(id, blocks) : this.user(id, blocks)
  }

  private assistant(id: string, blocks: Block[]): RawItem[] {
    return blocks.flatMap((b, i): RawItem[] => {
      if (b.type === 'text') return str(b.text).trim() ? [{ kind: 'text', id: `${id}:${i}`, text: str(b.text) }] : []
      if (b.type === 'thinking') return [{ kind: 'thinking', id: `${id}:${i}`, text: str(b.thinking) }]
      if (b.type !== 'tool_use') return []
      const item = { kind: 'tool' as const, id: str(b.id), name: str(b.name), input: clipInput(b.input), status: 'running' as const }
      this.open.set(item.id, item)
      return [item]
    })
  }

  private user(id: string, blocks: Block[]): RawItem[] {
    const results = blocks.filter((b) => b.type === 'tool_result')
    if (results.length === 0) return userText(id, textIn(blocks), imagesIn(blocks))
    return results.flatMap((b): RawItem[] => {
      const call = this.open.get(str(b.tool_use_id))
      if (!call) return []
      this.open.delete(call.id)
      const parts = Array.isArray(b.content) ? (b.content as Block[]) : []
      const rawImages = imagesIn(parts)
      return [{
        ...call,
        status: b.is_error ? 'error' : 'done',
        result: clip(typeof b.content === 'string' ? b.content : textIn(parts), MAX_RESULT),
        ...(rawImages.length ? { rawImages } : {}),
      }]
    })
  }

  // Calls that will never get a result, because the turn or the process ended.
  abandon(): RawItem[] {
    const left = [...this.open.values()].map((call): RawItem => ({ ...call, status: 'error', result: 'Stopped' }))
    this.open.clear()
    return left
  }
}

export function withImages(item: RawItem, store: (image: RawImage) => ChatImage | null): ChatItem {
  const { rawImages, ...rest } = item
  if (!rawImages || (rest.kind !== 'user' && rest.kind !== 'tool')) return rest as ChatItem
  return { ...rest, images: rawImages.map(store).filter((image): image is ChatImage => image !== null) }
}

// A list with each new item added, or put in place of the one with its id.
export function mergeItems<T extends ChatItem>(items: T[], next: T[]): T[] {
  const merged = [...items]
  for (const item of next) {
    const at = merged.findLastIndex((i) => i.id === item.id)
    if (at === -1) merged.push(item)
    else merged[at] = item
  }
  return merged
}
