import { SOUNDS, type SoundEvent } from '@/lib/sounds'
import { testSound, useSoundSettingsStore } from '@/stores/soundSettingsStore'
import { Select } from '@/components/ui/Select'
import { SpeakerIcon } from '@/components/ActivityBar/ActivityBar'
import { FeatureBlock, SettingRow } from './FeatureBlock'

const SOUND_OPTIONS = SOUNDS.map((sound) => ({ value: sound.id, label: sound.label }))

export function SoundsSettingsPage() {
  const volume = useSoundSettingsStore((s) => s.volume)
  const setVolume = useSoundSettingsStore((s) => s.setVolume)
  const muted = useSoundSettingsStore((s) => s.muted)
  const setMuted = useSoundSettingsStore((s) => s.setMuted)

  return (
    <div className="h-full overflow-auto bg-panel p-6">
      <div className="max-w-[1000px]">
        <h1 className="mb-1 text-base font-semibold text-fg">Sounds</h1>
        <p className="mb-4 text-sm text-fg-muted">Short sounds for when you are looking elsewhere.</p>

        <div className="pb-6">
          <SettingRow label="Volume" htmlFor="sound-volume">
            <div className="flex items-center gap-3">
              <input
                id="sound-volume"
                type="range"
                min={0}
                max={100}
                step={5}
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                // Heard once let go, not at every step on the way.
                onPointerUp={() => testSound('done')}
                onKeyUp={(e) => { if (e.key !== 'Tab') testSound('done') }}
                className="w-40 cursor-pointer accent-accent"
              />
              <output htmlFor="sound-volume" className="w-11 text-right text-sm text-fg-muted">{volume}%</output>
            </div>
          </SettingRow>
          {muted && (
            <SettingRow label="Muted" description="From the speaker button in the agent bar.">
              <button
                type="button"
                onClick={() => setMuted(false)}
                className="rounded-lg border border-border px-3 py-1.5 text-sm text-fg transition-colors hover:border-fg-subtle"
              >
                Unmute
              </button>
            </SettingRow>
          )}
        </div>

        <SoundBlock event="notification" title="Notifications" description="When something new arrives at the bell." />
        <SoundBlock event="done" title="Agent finishes" description="When Claude Code or Codex finishes a reply, in any session." />
        <SoundBlock event="approval" title="Agent needs approval" description="When Claude Code or Codex waits for your permission, in any session." />
      </div>
    </div>
  )
}

function SoundBlock({ event, title, description }: { event: SoundEvent; title: string; description: string }) {
  const enabled = useSoundSettingsStore((s) => s.enabled[event])
  const setEnabled = useSoundSettingsStore((s) => s.setEnabled)
  const soundId = useSoundSettingsStore((s) => s.soundId[event])
  const setSoundId = useSoundSettingsStore((s) => s.setSoundId)
  const id = `sound-${event}`

  return (
    <FeatureBlock title={title} description={description} toggle={{ checked: enabled, onChange: (value) => setEnabled(event, value) }}>
      <SettingRow label="Sound" htmlFor={id}>
        <div className="flex items-center gap-2">
          <div className="w-44">
            <Select
              id={id}
              value={soundId}
              onChange={(value) => {
                setSoundId(event, value)
                testSound(event)
              }}
              options={SOUND_OPTIONS}
              ariaLabel={`${title}: sound`}
            />
          </div>
          <button
            type="button"
            onClick={() => testSound(event)}
            aria-label={`${title}: test sound`}
            title="Test sound"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border text-fg transition-colors hover:border-fg-subtle [&>svg]:h-4 [&>svg]:w-4"
          >
            <SpeakerIcon />
          </button>
        </div>
      </SettingRow>
    </FeatureBlock>
  )
}
