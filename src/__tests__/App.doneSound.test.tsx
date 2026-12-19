import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useClaudeStore } from '@/stores/claudeStore'
import { useSoundSettingsStore, soundFor } from '@/stores/soundSettingsStore'

const { playSound } = vi.hoisted(() => ({ playSound: vi.fn() }))
vi.mock('@/lib/sounds', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/sounds')>()), playSound }))

// Reproduced verbatim from the onClaudeBusy handler in App.tsx — importing
// App.tsx itself isn't viable here (it pulls in monaco-editor, which breaks
// at module-load time under jsdom; see App.autoFollow.test.tsx for the same
// constraint on rendering it), so this exercises the exact wiring logic in
// isolation instead.
function handleClaudeBusy(instanceId: string, busy: boolean, chunkCount: number) {
  const wasBusy = useClaudeStore.getState().busyByInstance[instanceId] ?? false
  useClaudeStore.getState().setBusy(instanceId, busy)
  if (wasBusy && !busy && chunkCount > 1) soundFor('done')
}

// Past the quiet time after the test before.
let now = 0
beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue((now += 5000))
  playSound.mockClear()
  useClaudeStore.setState({ busyByInstance: {} })
  useSoundSettingsStore.setState({ enabled: { done: true, notification: false }, muted: false, soundId: { done: 'wood', notification: 'wood' }, volume: 60 })
})

describe('App — done sound wiring', () => {
  it('plays the configured sound when a multi-chunk turn (a real reply) finishes while enabled and unmuted', () => {
    handleClaudeBusy('instance-1', true, 1)
    handleClaudeBusy('instance-1', false, 2)
    expect(playSound).toHaveBeenCalledWith('wood', 'done', 60)
  })

  it('plays for even a short reply, as long as it streamed more than one chunk', () => {
    handleClaudeBusy('instance-1', true, 1)
    handleClaudeBusy('instance-1', false, 2)
    expect(playSound).toHaveBeenCalledTimes(1)
  })

  it('does not play for a single-chunk blip (e.g. a resize-triggered redraw)', () => {
    handleClaudeBusy('instance-1', true, 1)
    handleClaudeBusy('instance-1', false, 1)
    expect(playSound).not.toHaveBeenCalled()
  })

  it('does not play when the feature is disabled', () => {
    useSoundSettingsStore.setState({ enabled: { done: false, notification: true } })
    handleClaudeBusy('instance-1', true, 1)
    handleClaudeBusy('instance-1', false, 5)
    expect(playSound).not.toHaveBeenCalled()
  })

  it('does not play when muted', () => {
    useSoundSettingsStore.setState({ muted: true })
    handleClaudeBusy('instance-1', true, 1)
    handleClaudeBusy('instance-1', false, 5)
    expect(playSound).not.toHaveBeenCalled()
  })

  it('does not play on the rising edge (idle to busy)', () => {
    handleClaudeBusy('instance-1', true, 5)
    expect(playSound).not.toHaveBeenCalled()
  })

  it('plays the currently configured sound id', () => {
    useSoundSettingsStore.setState({ soundId: { done: 'felt', notification: 'wood' } })
    handleClaudeBusy('instance-1', true, 1)
    handleClaudeBusy('instance-1', false, 3)
    expect(playSound).toHaveBeenCalledWith('felt', 'done', 60)
  })
})
