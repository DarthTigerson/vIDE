import { create } from 'zustand'

const CHAT_VIEW_KEY = 'vide:claude:chatView'

function loadChatView(): boolean {
  try {
    return localStorage.getItem(CHAT_VIEW_KEY) === 'true'
  } catch {
    return false
  }
}

interface ClaudeSettingsStore {
  // Claude sessions show in vIDE's own chat instead of the CLI's terminal.
  // Change it through claudeStore's setChatView or switchSessionView, which
  // switch open sessions too.
  chatView: boolean
  setChatView: (value: boolean) => void
}

export const useClaudeSettingsStore = create<ClaudeSettingsStore>((set) => ({
  chatView: loadChatView(),

  setChatView: (value) => {
    try { localStorage.setItem(CHAT_VIEW_KEY, String(value)) } catch {}
    set({ chatView: value })
  },
}))
