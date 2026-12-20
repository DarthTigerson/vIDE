import { useEffect } from 'react'
import { useModelSettingsStore } from '@/stores/modelSettingsStore'
import { useUsagePassiveSettingsStore } from '@/stores/usagePassiveSettingsStore'
import { useEditorStore } from '@/stores/editorStore'
import { USAGE_GRAPH_TAB_PATH } from '@/components/Settings/paths'
import { FeatureBlock } from './FeatureBlock'

export function ClaudeSettingsPage() {
  const claudeEnabled = useModelSettingsStore((s) => s.enabled.claude)
  const setModelEnabled = useModelSettingsStore((s) => s.setEnabled)
  const passiveUsageEnabled = useUsagePassiveSettingsStore((s) => s.enabled)
  const setPassiveUsageEnabled = useUsagePassiveSettingsStore((s) => s.setEnabled)

  useEffect(() => {
    useUsagePassiveSettingsStore.getState().init()
  }, [])


  return (
    <div className="h-full overflow-auto bg-panel p-6">
      <div className="max-w-[1000px]">
        <h1 className="mb-1 text-base font-semibold text-fg">Claude</h1>
        <p className="mb-4 text-sm text-fg-muted">Claude Code in vIDE.</p>

        <FeatureBlock
          title="Claude"
          description="Show Claude Code in the model dropdown."
          toggle={{ checked: claudeEnabled, onChange: (value) => setModelEnabled('claude', value), label: 'Claude' }}
        />

        <FeatureBlock
          title="Usage monitoring"
          description="Track Claude Code usage in the background, even with the usage panel and mobile display closed. Off by default: usage is otherwise only tracked while one of those is open. The history shows in the Usage Graph tab."
          toggle={{ checked: passiveUsageEnabled, onChange: setPassiveUsageEnabled, label: 'Passive usage monitoring' }}
          dimWhenOff={false}
        >
          <button
            type="button"
            onClick={() => useEditorStore.getState().openTab({ path: USAGE_GRAPH_TAB_PATH, content: '', dirty: false })}
            className="h-8 rounded-sm border border-border px-3 text-sm text-fg transition-colors hover:border-fg-subtle"
          >
            Open Usage Graph
          </button>
        </FeatureBlock>
      </div>
    </div>
  )
}
