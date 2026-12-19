import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const { localStorageStore } = vi.hoisted(() => {
  const localStorageStore: Record<string, string> = {}
  ;(global as any).localStorage = {
    getItem: (k: string) => localStorageStore[k] ?? null,
    setItem: (k: string, v: string) => { localStorageStore[k] = v },
    removeItem: (k: string) => { delete localStorageStore[k] },
    clear: () => { Object.keys(localStorageStore).forEach((k) => delete localStorageStore[k]) },
  }
  return { localStorageStore }
})

const playSound = vi.fn()
vi.mock('@/lib/sounds', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/sounds')>()), playSound: (...args: unknown[]) => playSound(...args) }))

beforeEach(() => {
  localStorage.clear()
  vi.resetModules()
  playSound.mockClear()
})

const load = () => import('../soundSettingsStore')

describe('soundSettingsStore', () => {
  it('takes the approval sound over from the done sound until it is set', async () => {
    localStorage.setItem('vide:claudeDoneSound:enabled', 'true')
    localStorage.setItem('vide:claudeDoneSound:soundId', 'hex')
    const { useSoundSettingsStore } = await load()
    expect(useSoundSettingsStore.getState()).toMatchObject({ enabled: { approval: true }, soundId: { approval: 'hex' } })
    useSoundSettingsStore.getState().setEnabled('approval', false)
    useSoundSettingsStore.getState().setSoundId('approval', 'drop')
    vi.resetModules()
    const again = (await load()).useSoundSettingsStore.getState()
    expect(again).toMatchObject({ enabled: { done: true, approval: false }, soundId: { done: 'hex', approval: 'drop' } })
  })

  it('starts with only the notification sound on, Eridian, unmuted', async () => {
    const { useSoundSettingsStore } = await load()
    expect(useSoundSettingsStore.getState()).toMatchObject({
      enabled: { done: false, approval: false, notification: true }, soundId: { done: 'eridian', approval: 'eridian', notification: 'eridian' }, muted: false, volume: 60,
    })
  })

  it('keeps every setting across restarts', async () => {
    const first = (await load()).useSoundSettingsStore.getState()
    first.setEnabled('notification', false)
    first.setEnabled('done', true)
    first.setSoundId('notification', 'glass')
    first.setSoundId('done', 'felt')
    first.setMuted(true)
    first.setVolume(0)
    vi.resetModules()
    expect((await load()).useSoundSettingsStore.getState()).toMatchObject({
      enabled: { done: true, notification: false }, soundId: { done: 'felt', notification: 'glass' }, muted: true, volume: 0,
    })
  })

  it('keeps the old done sound switched on, with Eridian in place of Ding and Beep', async () => {
    localStorage.setItem('vide:claudeDoneSound:enabled', 'true')
    localStorage.setItem('vide:claudeDoneSound:soundId', 'beep')
    expect((await load()).useSoundSettingsStore.getState()).toMatchObject({ enabled: { done: true, notification: true }, soundId: { done: 'eridian' } })
  })
})

describe('soundFor', () => {
  const setup = async () => {
    const store = await load()
    store.useSoundSettingsStore.setState({ enabled: { done: true, approval: true, notification: true } })
    return store
  }
  afterEach(() => { vi.useRealTimers() })

  it('makes one sound of several things at once, but lets Claude being done through', async () => {
    vi.useFakeTimers()
    const { soundFor } = await setup()
    soundFor('notification')
    soundFor('notification')
    expect(playSound).toHaveBeenCalledTimes(1)
    soundFor('done')
    expect(playSound).toHaveBeenLastCalledWith('eridian', 'done', 60)
    soundFor('notification')
    soundFor('done')
    expect(playSound).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1000)
    soundFor('notification')
    expect(playSound).toHaveBeenCalledTimes(3)
  })

  it('lets an approval through right after a finished turn, not the other way round', async () => {
    vi.useFakeTimers()
    const { soundFor, useSoundSettingsStore } = await setup()
    useSoundSettingsStore.setState({ enabled: { done: true, approval: true, notification: true } })
    soundFor('done')
    soundFor('approval')
    soundFor('done')
    expect(playSound.mock.calls.map((c) => c[1])).toEqual(['done', 'approval'])
  })

  it('is silent when switched off or muted, while Settings can still test', async () => {
    const { soundFor, testSound, useSoundSettingsStore } = await setup()
    useSoundSettingsStore.setState({ enabled: { done: true, approval: true, notification: false } })
    soundFor('notification')
    useSoundSettingsStore.setState({ muted: true })
    soundFor('done')
    expect(playSound).not.toHaveBeenCalled()
    testSound('done')
    expect(playSound).toHaveBeenCalledOnce()
  })
})
