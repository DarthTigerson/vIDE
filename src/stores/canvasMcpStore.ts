import { create } from 'zustand'

const ENABLED_KEY = 'vide:canvas:mcpEnabled'

function getBool(key: string, def: boolean): boolean {
  const value = localStorage.getItem(key)
  return value === null ? def : value === 'true'
}

interface CanvasMcpStore {
  enabled: boolean
  pending: boolean
  error: string | null
  setEnabled: (value: boolean) => Promise<void>
}

export const useCanvasMcpStore = create<CanvasMcpStore>((set) => ({
  enabled: getBool(ENABLED_KEY, true),
  pending: false,
  error: null,

  setEnabled: async (value) => {
    set({ pending: true, error: null })
    try {
      if (value) await window.api.canvasMcpEnable()
      else await window.api.canvasMcpDisable()
      localStorage.setItem(ENABLED_KEY, String(value))
      set({ enabled: value, pending: false })
    } catch (err) {
      set({ pending: false, error: err instanceof Error ? err.message : String(err) })
    }
  },
}))

// Tells main the stored state on every app start: main hands vide-canvas to
// each Claude and Codex session it starts while this is on (canvas/agents.ts).
Promise.resolve().then(() => {
  // Imported (via bridgeStore) by node-env tests too, where there's no preload API.
  if (typeof window === 'undefined' || !window.api?.canvasMcpEnable) return
  const { enabled } = useCanvasMcpStore.getState()
  if (enabled) window.api.canvasMcpEnable().catch(() => {})
  else window.api.canvasMcpDisable().catch(() => {})
})
