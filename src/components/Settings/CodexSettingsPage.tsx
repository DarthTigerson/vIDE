import { useCallback, useEffect, useState } from 'react'
import { useModelSettingsStore } from '@/stores/modelSettingsStore'
import { openUrlInBrowserTab } from '@/components/Chat/terminalLinks'
import { FeatureBlock, SettingRow } from './FeatureBlock'

export const CODEX_INSTALL_URL = 'https://developers.openai.com/codex/cli'

export function CodexSettingsPage() {
  const enabled = useModelSettingsStore((s) => s.enabled.codex)
  const setEnabled = useModelSettingsStore((s) => s.setEnabled)
  const [installed, setInstalled] = useState<boolean | null>(null)

  const check = useCallback(() => {
    setInstalled(null)
    void window.api.onboardingDetectCli('codex').then(setInstalled)
  }, [])
  useEffect(check, [check])

  return (
    <div className="h-full overflow-auto bg-panel p-6">
      <div className="max-w-[1000px]">
        <h1 className="mb-1 text-base font-semibold text-fg">Codex</h1>
        <p className="mb-4 text-sm text-fg-muted">OpenAI’s Codex CLI, in a terminal session beside Claude.</p>

        <FeatureBlock
          title="Codex"
          description="Show Codex in the new session menu, and let Claude hand it tasks as a sub-agent."
          toggle={{ checked: enabled, onChange: (value) => setEnabled('codex', value) }}
          dimWhenOff={false}
        >
          <SettingRow label="Codex CLI">
            {installed === null ? (
              <span className="text-sm text-fg-muted">Checking…</span>
            ) : installed ? (
              <span className="text-sm text-fg-muted">Installed</span>
            ) : (
              <span className="flex items-center gap-3 text-sm">
                <button type="button" onClick={() => openUrlInBrowserTab(CODEX_INSTALL_URL)} className="text-accent hover:underline">
                  Not found, see how to install it
                </button>
                <button type="button" onClick={check} className="text-fg-muted hover:text-fg">
                  Check again
                </button>
              </span>
            )}
          </SettingRow>
        </FeatureBlock>
      </div>
    </div>
  )
}
