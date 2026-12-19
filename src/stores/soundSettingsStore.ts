import { create } from 'zustand'
import { playSound, soundById, type SoundEvent } from '@/lib/sounds'

// The done sound's keys are older than this page, hence the two families.
const ENABLED_KEYS: Record<SoundEvent, string> = {
  done: 'vide:claudeDoneSound:enabled',
  notification: 'vide:sounds:notification:enabled',
}
const SOUND_KEYS: Record<SoundEvent, string> = {
  done: 'vide:claudeDoneSound:soundId',
  notification: 'vide:sounds:notification:soundId',
}
const MUTED_KEY = 'vide:claudeDoneSound:muted'
const VOLUME_KEY = 'vide:sounds:volume'
const DEFAULT_VOLUME = 60

// Sounds that come closer together than this are heard as one.
const QUIET_MS = 1000

function load(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}
function save(key: string, value: string): void {
  try { localStorage.setItem(key, value) } catch {}
}

function loadVolume(): number {
  const value = parseInt(load(VOLUME_KEY) ?? '', 10)
  return value >= 0 && value <= 100 ? value : DEFAULT_VOLUME
}

interface SoundSettingsStore {
  enabled: Record<SoundEvent, boolean>
  // An unknown id (the old Ding and Beep) becomes the default sound.
  soundId: Record<SoundEvent, string>
  // Independent of `enabled` — a quick mute/unmute toggle (agent bar) that
  // silences everything without turning it off in Settings.
  muted: boolean
  // 0 to 100.
  volume: number
  setEnabled: (event: SoundEvent, value: boolean) => void
  setSoundId: (event: SoundEvent, id: string) => void
  setMuted: (value: boolean) => void
  setVolume: (value: number) => void
}

export const useSoundSettingsStore = create<SoundSettingsStore>((set) => ({
  enabled: {
    done: load(ENABLED_KEYS.done) === 'true',
    // On unless switched off.
    notification: load(ENABLED_KEYS.notification) !== 'false',
  },
  soundId: {
    done: soundById(load(SOUND_KEYS.done)).id,
    notification: soundById(load(SOUND_KEYS.notification)).id,
  },
  muted: load(MUTED_KEY) === 'true',
  volume: loadVolume(),

  setEnabled: (event, value) => {
    save(ENABLED_KEYS[event], String(value))
    set((s) => ({ enabled: { ...s.enabled, [event]: value } }))
  },

  setSoundId: (event, id) => {
    save(SOUND_KEYS[event], id)
    set((s) => ({ soundId: { ...s.soundId, [event]: id } }))
  },

  setMuted: (value) => {
    save(MUTED_KEY, String(value))
    set({ muted: value })
  },

  setVolume: (value) => {
    save(VOLUME_KEY, String(value))
    set({ volume: value })
  },
}))

// From Settings: always heard, even muted.
export function testSound(event: SoundEvent): void {
  const { soundId, volume } = useSoundSettingsStore.getState()
  void playSound(soundId[event], event, volume)
}

let last: { event: SoundEvent; at: number } | null = null

// Something happened. Several things at once make one sound, not a pile of
// them; Claude being done counts for more than a notification.
export function soundFor(event: SoundEvent): void {
  const { enabled, muted, soundId, volume } = useSoundSettingsStore.getState()
  if (!enabled[event] || muted) return
  const now = Date.now()
  if (last && now - last.at < QUIET_MS && !(event === 'done' && last.event === 'notification')) return
  last = { event, at: now }
  void playSound(soundId[event], event, volume)
}
