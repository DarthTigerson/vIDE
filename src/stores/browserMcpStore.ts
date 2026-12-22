import { create } from 'zustand'

const ENABLED_KEY = 'vide:browser:mcpEnabled'

function getBool(key: string, def: boolean): boolean {
  const value = localStorage.getItem(key)
  return value === null ? def : value === 'true'
}

interface BrowserMcpStore {
  enabled: boolean
  pending: boolean
  error: string | null
  setEnabled: (value: boolean) => Promise<void>
}

export const useBrowserMcpStore = create<BrowserMcpStore>((set) => ({
  enabled: getBool(ENABLED_KEY, false),
  pending: false,
  error: null,

  setEnabled: async (value) => {
    set({ pending: true, error: null })
    try {
      if (value) await window.api.browserMcpEnable()
      else await window.api.browserMcpDisable()
      localStorage.setItem(ENABLED_KEY, String(value))
      set({ enabled: value, pending: false })
    } catch (err) {
      set({ pending: false, error: err instanceof Error ? err.message : String(err) })
    }
  },
}))

// Tell main the stored toggle state on every app start; it decides whether new
// Claude/Codex sessions get vide-browser (browserAgents.ts).
Promise.resolve().then(() => {
  // Imported (via bridgeStore) by node-env tests too, where there's no preload API.
  if (typeof window === 'undefined' || !window.api?.browserMcpEnable) return
  const { enabled } = useBrowserMcpStore.getState()
  if (enabled) window.api.browserMcpEnable().catch(() => {})
  else window.api.browserMcpDisable().catch(() => {})
})
