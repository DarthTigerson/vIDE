import { describe, it, expect, vi } from 'vitest'

vi.hoisted(() => {
  const store: Record<string, string> = {}
  ;(global as any).localStorage = {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v },
    removeItem: (k: string) => { delete store[k] },
  }
})
import { MOVABLE_APP_IDS } from '../appFavorites'
import { APP_SETTINGS_PATHS, appEnabledSetter } from '../appSettings'
import { SETTINGS_PAGES } from '@/components/Search/pageCommands'
import { useNotesSettingsStore } from '@/stores/notesSettingsStore'
import { useCanvasSettingsStore } from '@/stores/canvasSettingsStore'

describe('appSettings', () => {
  it('points every app at an existing settings page', () => {
    const pages = new Set(SETTINGS_PAGES.map((p) => p.path))
    for (const id of MOVABLE_APP_IDS) expect(pages.has(APP_SETTINGS_PATHS[id])).toBe(true)
  })

  it('has a setter for every app except the GitHub/GitLab one', () => {
    for (const id of MOVABLE_APP_IDS) expect(appEnabledSetter(id)).toBeTypeOf('function')
  })

  it("flips the app's Enable switch", () => {
    appEnabledSetter('notes')!(true)
    expect(useNotesSettingsStore.getState().enabled).toBe(true)
    appEnabledSetter('notes')!(false)
    expect(useNotesSettingsStore.getState().enabled).toBe(false)
  })

  it('registers Canvas, on by default, with its own Enable switch', () => {
    expect(MOVABLE_APP_IDS).toContain('canvas')
    expect(APP_SETTINGS_PATHS.canvas).toBe('settings://Canvas')
    expect(useCanvasSettingsStore.getState().enabled).toBe(true)
    appEnabledSetter('canvas')!(false)
    expect(useCanvasSettingsStore.getState().enabled).toBe(false)
    expect(localStorage.getItem('vide:canvas:enabled')).toBe('false')
  })
})
