import { BrowserWindow } from 'electron'
import { registerChannel } from '../dispatch'
import type { ClaudeManager } from '../../claude'
import type { ChatAnswer, ChatAttachment, ChatControl } from '../../claudeChatTypes'

// Claude session channels, mirroring the ipcMain wiring in
// electron/claude.ts's ClaudeManager.registerHandlers() — same channel
// names, same argument order, same delegation to ClaudeManager's public
// spawn/write/resize/kill methods. As with termChannels, every
// mobile-originated Claude session is bound to the single paired window
// supplied by MobileServer rather than resolved per-call from
// event.sender — ClaudeManager already keys its state by win.id
// internally, so this is just another entry in that same per-window map,
// using a fresh instance id. `mode` is typed `as never` here since
// SessionMode isn't exported from claude.ts; ClaudeManager.spawn still
// validates/narrows it the same way it does for the real window.
export function registerClaudeRelayChannels(claudeManager: ClaudeManager, win: BrowserWindow): void {
  registerChannel('claude:spawn', (cwd: string, instanceId: string, mode?: string, kind?: string) =>
    claudeManager.spawn(win, cwd, instanceId, mode as never, kind))
  registerChannel('claude:write', (instanceId: string, data: string) => claudeManager.write(win, instanceId, data))
  registerChannel('claude:resize', (instanceId: string, cols: number, rows: number) =>
    claudeManager.resize(win, instanceId, cols, rows))
  registerChannel('claude:chat-spawn', (cwd: string, instanceId: string, kind?: string) =>
    claudeManager.spawnChat(win, cwd, instanceId, kind))
  registerChannel('claude:chat-continue', (cwd: string, instanceId: string, kind?: string, _codexAgents?: boolean, sessionId?: string) =>
    claudeManager.continueChat(win, cwd, instanceId, kind, false, sessionId))
  registerChannel('claude:chat-sessions', (cwd: string) => claudeManager.chatSessions(cwd))
  registerChannel('claude:chat-send', (instanceId: string, text: string, attachments: ChatAttachment[]) =>
    claudeManager.chatOf(win, instanceId)?.send(text, attachments))
  registerChannel('claude:chat-answer', (instanceId: string, askId: string, answer: ChatAnswer) =>
    claudeManager.chatOf(win, instanceId)?.answer(askId, answer))
  registerChannel('claude:chat-control', (instanceId: string, control: ChatControl) =>
    claudeManager.chatOf(win, instanceId)?.handleControl(control))
  registerChannel('claude:kill', (instanceId: string) => claudeManager.kill(win, instanceId))
}
