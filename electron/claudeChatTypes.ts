// What the main process sends the chat view of a Claude session, and gets back.
// Type-only: the renderer imports it too.

export interface ChatImage {
  // Small data URL for the transcript.
  thumb: string
  // The full picture on disk, opened in an editor tab on click.
  path: string
  width: number
  height: number
  name?: string
}

export type ChatItem =
  | { kind: 'user'; id: string; text: string; images?: ChatImage[] }
  | { kind: 'text'; id: string; text: string }
  | { kind: 'thinking'; id: string; text: string }
  | {
      kind: 'tool'
      id: string
      name: string
      input: Record<string, unknown>
      status: 'running' | 'done' | 'error'
      result?: string
      images?: ChatImage[]
    }
  | { kind: 'note'; id: string; text: string; tone?: 'ok' | 'error' }
  | { kind: 'compacted'; id: string }
  | { kind: 'end'; id: string; ms: number }

export interface ChatQuestion {
  question: string
  header?: string
  multiSelect?: boolean
  options: { label: string; description?: string }[]
}

// A tool call Claude can't go on with until the user answers.
export interface ChatAsk {
  id: string
  tool: string
  input: Record<string, unknown>
  questions?: ChatQuestion[]
  // Claude offered a rule that stops it asking again.
  canAlways: boolean
}

export interface ChatInfo {
  mode?: string
  model?: string
  models?: { value: string; label: string }[]
  commands?: { name: string; description: string }[]
  contextTokens?: number
  contextWindow?: number
  title?: string
}

export type ChatEvent =
  | { type: 'reset'; items: ChatItem[]; asks: ChatAsk[]; info: ChatInfo; busy: boolean }
  // Each item is added, or replaces the one with its id.
  | { type: 'items'; items: ChatItem[] }
  | { type: 'delta'; text: string }
  | { type: 'ask'; ask: ChatAsk }
  | { type: 'ask-done'; id: string }
  | { type: 'info'; info: ChatInfo }
  | { type: 'exit'; message: string }

export type ChatAnswer =
  | { allow: true; always?: boolean; answers?: Record<string, string> }
  | { allow: false; message?: string }

export type ChatControl = { action: 'interrupt' } | { action: 'mode'; mode: string } | { action: 'model'; model: string }

export interface ChatAttachment {
  name: string
  mediaType: string
  // base64, without the data: prefix
  data: string
}
