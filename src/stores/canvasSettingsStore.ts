import { create } from 'zustand'
import { notifySettingChanged } from '@/lib/notifySettingChanged'

// Under vide:canvas:, so vIDE Sync carries it with the integrations category
// (next to the Canvas MCP switch).
const ENABLED_KEY = 'vide:canvas:enabled'

function getBool(key: string, def: boolean): boolean {
  const value = localStorage.getItem(key)
  return value === null ? def : value === 'true'
}

interface CanvasSettingsStore {
  enabled: boolean
  setEnabled: (value: boolean) => void
}

export const useCanvasSettingsStore = create<CanvasSettingsStore>((set) => ({
  enabled: getBool(ENABLED_KEY, true),
  setEnabled: (value) => {
    localStorage.setItem(ENABLED_KEY, String(value))
    set({ enabled: value })
    notifySettingChanged()
  },
}))
