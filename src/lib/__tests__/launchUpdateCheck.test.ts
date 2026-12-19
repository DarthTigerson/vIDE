import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { launchUpdateCheck, LAUNCH_CHECK_MS } from '../launchUpdateCheck'
import { REQUIRED_VERSION_KEY } from '../updateSeverity'

const store: Record<string, string> = {}
const api = { updateGetStatus: vi.fn(), updateCheck: vi.fn() }
const found = (severity: string, lastCheckedAt = Date.now()) => ({ latest: { version: '9.0.0', url: 'u', severity }, lastCheckedAt, failed: false })
const never = { latest: null, lastCheckedAt: null, failed: false }

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  Object.keys(store).forEach((k) => delete store[k])
  vi.stubGlobal('localStorage', { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v } })
  vi.stubGlobal('window', { api })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('launchUpdateCheck', () => {
  it('asks when nothing has been checked yet', async () => {
    api.updateGetStatus.mockResolvedValue(never)
    api.updateCheck.mockResolvedValue(found('normal'))
    expect((await launchUpdateCheck())?.version).toBe('9.0.0')
    expect(store[REQUIRED_VERSION_KEY]).toBeUndefined()
  })

  it('reuses a recent answer instead of asking GitHub again', async () => {
    api.updateGetStatus.mockResolvedValue(found('normal'))
    expect((await launchUpdateCheck())?.version).toBe('9.0.0')
    expect(api.updateCheck).not.toHaveBeenCalled()
  })

  it('asks again when the last answer is old', async () => {
    api.updateGetStatus.mockResolvedValue({ ...never, lastCheckedAt: Date.now() - 60 * 60 * 1000 })
    api.updateCheck.mockResolvedValue(found('normal'))
    expect((await launchUpdateCheck())?.version).toBe('9.0.0')
  })

  it('records a critical release so this very launch is blocked', async () => {
    api.updateGetStatus.mockResolvedValue(never)
    api.updateCheck.mockResolvedValue(found('critical'))
    await launchUpdateCheck()
    expect(store[REQUIRED_VERSION_KEY]).toBe('9.0.0')
  })

  it('gives up on a slow answer, but still records it if it turns out critical', async () => {
    api.updateGetStatus.mockResolvedValue(never)
    api.updateCheck.mockReturnValue(new Promise((resolve) => setTimeout(() => resolve(found('critical')), 5000)))
    const check = launchUpdateCheck()
    await vi.advanceTimersByTimeAsync(LAUNCH_CHECK_MS)
    expect(await check).toBeNull()
    await vi.advanceTimersByTimeAsync(5000)
    expect(store[REQUIRED_VERSION_KEY]).toBe('9.0.0')
  })

  it('carries on when the check fails', async () => {
    api.updateGetStatus.mockRejectedValue(new Error('no handler'))
    expect(await launchUpdateCheck()).toBeNull()
  })
})
