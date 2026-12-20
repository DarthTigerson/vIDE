import { create } from 'zustand'
import type { CodexModelInfo } from '../../electron/textModelTypes'

interface CodexModelsStore {
  models: CodexModelInfo[]
  load: () => Promise<void>
}

export const useCodexModelsStore = create<CodexModelsStore>((set) => ({
  models: [],
  load: async () => {
    try {
      set({ models: await window.api.codexModels() })
    } catch {}
  },
}))
