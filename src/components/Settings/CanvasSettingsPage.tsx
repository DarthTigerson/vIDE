import { useCanvasSettingsStore } from '@/stores/canvasSettingsStore'
import { FeatureBlock } from './FeatureBlock'

export function CanvasSettingsPage() {
  const enabled = useCanvasSettingsStore((s) => s.enabled)
  const setEnabled = useCanvasSettingsStore((s) => s.setEnabled)

  return (
    <div className="h-full overflow-auto bg-panel p-6">
      <div className="max-w-[1000px]">
        <h1 className="mb-1 text-base font-semibold text-fg">Canvas</h1>
        <p className="mb-4 text-sm text-fg-muted">Pages, boards of options and decks that agents publish, opened in a browser tab with versions, comments and sharing.</p>

        <FeatureBlock
          title="Canvas"
          description="Adds a Canvas app listing this project's canvases. Whether agents can publish canvases is a separate switch under Agent Tooling."
          toggle={{ checked: enabled, onChange: setEnabled, label: 'Enable Canvas' }}
        />
      </div>
    </div>
  )
}
