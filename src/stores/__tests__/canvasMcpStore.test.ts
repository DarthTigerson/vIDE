import { describe, it, expect, beforeEach, vi } from 'vitest'

const { localStorageStore, api } = vi.hoisted(() => {
  const localStorageStore: Record<string, string> = {}
  const api = { canvasMcpEnable: vi.fn(async () => {}), canvasMcpDisable: vi.fn(async () => {}) }
  ;(global as any).localStorage = {
    getItem: (k: string) => localStorageStore[k] ?? null,
    setItem: (k: string, v: string) => { localStorageStore[k] = v },
    removeItem: (k: string) => { delete localStorageStore[k] },
  }
  vi.stubGlobal('window', { api })
  return { localStorageStore, api }
})

import { useCanvasMcpStore } from '../canvasMcpStore'

// The store registers itself in a microtask after import; look before any
// test resets the mocks.
const initial = useCanvasMcpStore.getState().enabled
await new Promise((r) => setTimeout(r, 0))
const startup = { enable: api.canvasMcpEnable.mock.calls.length, disable: api.canvasMcpDisable.mock.calls.length }

describe('canvasMcpStore', () => {
  it('defaults enabled to true and registers the server at start-up', () => {
    expect(initial).toBe(true)
    expect(startup).toEqual({ enable: 1, disable: 0 })
  })

  beforeEach(() => {
    Object.keys(localStorageStore).forEach((k) => delete localStorageStore[k])
    api.canvasMcpEnable.mockReset().mockResolvedValue(undefined)
    api.canvasMcpDisable.mockReset().mockResolvedValue(undefined)
    useCanvasMcpStore.setState({ enabled: true, pending: false, error: null })
  })

  it('setEnabled(false) unregisters and persists the choice', async () => {
    await useCanvasMcpStore.getState().setEnabled(false)
    expect(api.canvasMcpDisable).toHaveBeenCalled()
    expect(useCanvasMcpStore.getState().enabled).toBe(false)
    expect(localStorageStore['vide:canvas:mcpEnabled']).toBe('false')
  })

  it('setEnabled(true) registers and persists the choice', async () => {
    useCanvasMcpStore.setState({ enabled: false })
    await useCanvasMcpStore.getState().setEnabled(true)
    expect(api.canvasMcpEnable).toHaveBeenCalled()
    expect(useCanvasMcpStore.getState().enabled).toBe(true)
    expect(localStorageStore['vide:canvas:mcpEnabled']).toBe('true')
  })

  it('keeps the old state and reports the error when registration fails', async () => {
    api.canvasMcpDisable.mockRejectedValue(new Error('claude not found'))
    await useCanvasMcpStore.getState().setEnabled(false)
    expect(useCanvasMcpStore.getState().enabled).toBe(true)
    expect(useCanvasMcpStore.getState().error).toBe('claude not found')
    expect(localStorageStore['vide:canvas:mcpEnabled']).toBeUndefined()
  })
})
