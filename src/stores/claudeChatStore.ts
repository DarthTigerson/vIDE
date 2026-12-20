import { create } from 'zustand'
import type { AssistantKind } from '@/types/api'
import type { ChatAnswer, ChatAsk, ChatAttachment, ChatControl, ChatEvent, ChatInfo, ChatItem } from '../../electron/claudeChatTypes'
import { mergeItems } from '../../electron/claudeChatItems'
import { useClaudeStore } from './claudeStore'
import { usePeekEventStore } from './peekEventStore'
import { codexAgentsEnabled } from './modelSettingsStore'

// Claude sessions shown as a chat. The conversation itself lives in the main
// process (electron/claudeChat.ts); this holds what is on screen.

export interface DraftImage extends ChatAttachment {
  id: string
  size: number
  error?: string
}

export interface ClaudeChatState {
  cwd: string
  loaded: boolean
  items: ChatItem[]
  // The answer being written, until its finished text arrives.
  live: string
  asks: ChatAsk[]
  info: ChatInfo
  // Claude's process ended; the message says why.
  exited: string | null
  draft: string
  images: DraftImage[]
  // The list of earlier sessions is shown in its place.
  picking?: boolean
}

const blank = (cwd: string): ClaudeChatState => ({ cwd, loaded: false, items: [], live: '', asks: [], info: {}, exited: null, draft: '', images: [] })

// Older ones leave the screen in a very long session; they stay in the transcript.
const MAX_ITEMS = 800

interface Store {
  chats: Record<string, ClaudeChatState>
  // Starts the session's chat, once; `force` starts it again after it ended.
  start: (cwd: string, id: string, kind: AssistantKind, force?: boolean) => void
  // Moves the chat to that conversation, or else the project's last one that isn't open.
  continueSession: (cwd: string, id: string, kind: AssistantKind, sessionId?: string) => Promise<void>
  // Shows the list of earlier sessions in place of the chat.
  pickSession: (cwd: string, id: string, kind: AssistantKind) => void
  drop: (id: string) => void
  receive: (id: string, event: ChatEvent) => void
  send: (id: string, text: string, images?: DraftImage[]) => void
  answer: (id: string, askId: string, answer: ChatAnswer) => void
  control: (id: string, control: ChatControl) => void
  update: (id: string, change: Partial<ClaudeChatState> | ((chat: ClaudeChatState) => Partial<ClaudeChatState>)) => void
}

function applyEvent(chat: ClaudeChatState, event: ChatEvent): Partial<ClaudeChatState> {
  switch (event.type) {
    case 'reset': return { loaded: true, exited: null, items: event.items, asks: event.asks, info: event.info, live: '' }
    case 'items': return {
      items: mergeItems(chat.items, event.items).slice(-MAX_ITEMS),
      ...(event.items.some((i) => i.kind === 'text') ? { live: '' } : {}),
    }
    // An empty delta clears the line: the turn is over.
    case 'delta': return { live: event.text ? chat.live + event.text : '' }
    case 'ask': return { asks: [...chat.asks, event.ask] }
    case 'ask-done': return { asks: chat.asks.filter((a) => a.id !== event.id) }
    case 'info': return { info: { ...chat.info, ...event.info } }
    case 'exit': return { loaded: true, exited: event.message, live: '' }
  }
}

export const useClaudeChatStore = create<Store>((set, get) => ({
  chats: {},

  start: (cwd, id, kind, force = false) => {
    const chat = get().chats[id]
    if (chat && !force) return
    set((s) => ({ chats: { ...s.chats, [id]: chat ? { ...chat, exited: null } : blank(cwd) } }))
    void window.api.claudeChatSpawn(cwd, id, kind, codexAgentsEnabled())
  },

  continueSession: async (cwd, id, kind, sessionId) => {
    // A chat not shown yet would otherwise start its own conversation first.
    const isNew = !get().chats[id]
    if (isNew) set((s) => ({ chats: { ...s.chats, [id]: blank(cwd) } }))
    get().update(id, { picking: false })
    // The other conversation brings its own title.
    const { titleByInstance, setTitle } = useClaudeStore.getState()
    setTitle(id, '')
    if (await window.api.claudeChatContinue(cwd, id, kind, codexAgentsEnabled(), sessionId)) return
    if (isNew) get().start(cwd, id, kind, true)
    setTitle(id, titleByInstance[id] ?? '')
    usePeekEventStore.getState().show(sessionId ? 'That session is open in another window or no longer there' : 'No earlier session to continue', 'claude')
  },

  pickSession: (cwd, id, kind) => {
    get().start(cwd, id, kind)
    get().update(id, { picking: true })
  },

  drop: (id) => set((s) => {
    if (!(id in s.chats)) return s
    const { [id]: _gone, ...chats } = s.chats
    return { chats }
  }),

  receive: (id, event) => {
    const chat = get().chats[id]
    if (!chat) return
    get().update(id, applyEvent(chat, event))
    const claude = useClaudeStore.getState()
    if (event.type === 'reset') {
      claude.setBusy(id, event.busy)
      claude.setWaiting(id, event.asks.length > 0)
    }
    if (event.type === 'ask-done' && get().chats[id].asks.length === 0) claude.setWaiting(id, false)
    // The terminal view's title comes from the CLI; here from Claude's name for
    // the conversation, or its first message while it has none.
    if (event.type === 'reset' || event.type === 'items') {
      const { info, items } = get().chats[id]
      const first = items.find((i) => i.kind === 'user' && i.text && !i.text.startsWith('/'))
      const title = info.title ?? (first?.kind === 'user' ? first.text.split('\n')[0].slice(0, 60) : undefined)
      if (title && (info.title || !claude.titleByInstance[id])) claude.setTitle(id, title)
    }
  },

  send: (id, text, images = []) => {
    if (!text.trim() && images.length === 0) return
    window.api.claudeChatSend(id, text, images.map(({ name, mediaType, data }) => ({ name, mediaType, data })))
  },

  answer: (id, askId, answer) => window.api.claudeChatAnswer(id, askId, answer),
  control: (id, control) => window.api.claudeChatControl(id, control),

  update: (id, change) => set((s) => {
    const chat = s.chats[id]
    if (!chat) return s
    return { chats: { ...s.chats, [id]: { ...chat, ...(typeof change === 'function' ? change(chat) : change) } } }
  }),
}))
