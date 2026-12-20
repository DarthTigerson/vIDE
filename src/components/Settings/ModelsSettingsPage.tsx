import { useInlineEditSettingsStore } from '@/stores/inlineEditSettingsStore'
import { useCommitMessageSettingsStore, type CommitMessageRules } from '@/stores/commitMessageSettingsStore'
import { textModelType, useTextModelGroups } from '@/lib/textModels'
import { Select } from '@/components/ui/Select'
import { FeatureBlock, SettingRow } from './FeatureBlock'
import { InlineEditPreview, CommitMessagePreview } from './previews/modelPreviews'

const RULES_OPTIONS: { value: CommitMessageRules; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'rocky', label: 'Rocky' },
]

// `name` starts the rows' accessible names, as both features have them.
function ModelRows({ id, name, model, onChange }: { id: string; name: string; model: string; onChange: (value: string) => void }) {
  const groups = useTextModelGroups(model)
  const type = textModelType(model)
  const models = groups.find((g) => g.type === type)?.models ?? []
  return (
    <>
      <SettingRow label="Model type">
        <div className="w-52">
          <Select
            id={`${id}-type`}
            value={type}
            onChange={(next) => {
              const group = groups.find((g) => g.type === next)
              if (group && next !== type) onChange(group.models[0].value)
            }}
            options={groups.map((g) => ({ value: g.type, label: g.label }))}
            ariaLabel={`${name} Model Type`}
          />
        </div>
      </SettingRow>
      <SettingRow label="Model">
        <div className="w-52">
          <Select id={`${id}-model`} value={model} onChange={onChange} options={models} ariaLabel={`${name} Model`} />
        </div>
      </SettingRow>
    </>
  )
}

export function ModelsSettingsPage() {
  const inlineEdit = useInlineEditSettingsStore()
  const commit = useCommitMessageSettingsStore()

  return (
    <div className="h-full overflow-auto bg-panel p-6">
      <div className="max-w-[1000px]">
        <h1 className="mb-1 text-base font-semibold text-fg">Models</h1>
        <p className="mb-4 text-sm text-fg-muted">Which model writes for you around vIDE. Turn on Codex, Bridge or Llama on their own pages to pick them here.</p>

        <FeatureBlock
          title="Inline edit (⌘K)"
          description="Select code, or place your cursor, and press ⌘K to describe a change."
          toggle={{ checked: inlineEdit.enabled, onChange: inlineEdit.setEnabled, label: 'Inline Edit (Cmd+K)' }}
          preview={<InlineEditPreview />}
        >
          <ModelRows id="inline-edit" name="Inline Edit" model={inlineEdit.model} onChange={inlineEdit.setModel} />
        </FeatureBlock>

        <FeatureBlock
          title="Commit messages"
          description="A button next to the commit message box in the Git panel that writes a message from your staged diff."
          toggle={{ checked: commit.enabled, onChange: commit.setEnabled, label: 'Commit Messages' }}
          preview={<CommitMessagePreview />}
        >
          <ModelRows id="commit-message" name="Commit Message" model={commit.model} onChange={commit.setModel} />
          <SettingRow label="Rules" description="Rocky writes the message the way Rocky speaks.">
            <div className="w-52">
              <Select id="commit-message-rules" value={commit.rules} onChange={(v) => commit.setRules(v as CommitMessageRules)} options={RULES_OPTIONS} ariaLabel="Commit Message Rules" />
            </div>
          </SettingRow>
          <SettingRow label="Prompt" htmlFor="commit-message-prompt" stacked>
            <textarea
              id="commit-message-prompt"
              value={commit.prompt}
              onChange={(e) => commit.setPrompt(e.target.value)}
              placeholder="Leave empty for the default prompt"
              rows={3}
              className="w-full resize-none rounded-lg border border-border bg-bg px-2 py-1.5 text-sm text-fg placeholder:text-fg-subtle focus:border-accent/60 focus:outline-hidden"
            />
          </SettingRow>
        </FeatureBlock>
      </div>
    </div>
  )
}
