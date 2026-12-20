import { useInlineEditSettingsStore } from '@/stores/inlineEditSettingsStore'
import { useCommitMessageSettingsStore } from '@/stores/commitMessageSettingsStore'
import { useTextModelGroups } from '@/lib/textModels'
import { TextModelIcon } from '@/components/ActivityBar/TextModelIcon'
import { PreviewFrame, MiniCode } from './primitives'

// Live pictures for Settings › Models (VIDE-145).

export function InlineEditPreview() {
  const enabled = useInlineEditSettingsStore((s) => s.enabled)
  const model = useInlineEditSettingsStore((s) => s.model)
  const label = useTextModelGroups(model).flatMap((g) => g.models).find((m) => m.value === model)?.label
  return (
    <PreviewFrame testId="inline-edit-preview">
      <MiniCode lines={[
        { n: 14, lineClassName: 'bg-accent/15', segments: [{ text: 'await', token: 'keyword' }, { text: ' repo.fetch()' }] },
      ]} />
      {enabled ? (
        <div className="mx-2.5 mb-2.5 flex items-center gap-2 rounded-lg border border-border bg-popover px-2 py-1 text-[10.5px]">
          <span className="flex-1 text-fg">Retry three times on failure</span>
          <span className="rounded-lg border border-border bg-bg px-1.5 text-fg">{label}</span>
        </div>
      ) : (
        <div className="px-2.5 pb-2.5 text-[10.5px] text-fg-subtle">⌘K does nothing while this is off.</div>
      )}
    </PreviewFrame>
  )
}

export function CommitMessagePreview() {
  const { enabled, model, rules } = useCommitMessageSettingsStore()
  const rocky = rules === 'rocky'
  return (
    <PreviewFrame testId="commit-message-preview" caption="Git panel">
      <div className="m-2.5 mt-1.5 flex items-start gap-2 rounded-sm border border-border bg-panel px-2 py-1.5 text-[10.5px]">
        <span className={['flex-1', enabled ? 'text-fg' : 'text-fg-subtle'].join(' ')}>
          {enabled ? (rocky ? 'Footer toggle added for inline diff highlight. Good good good.' : 'Add a footer toggle for the inline diff highlight') : 'Message'}
        </span>
        {enabled && <span data-testid="commit-message-preview-button" className="flex h-5 w-5 shrink-0 items-center justify-center [&>*]:h-4 [&>*]:w-4"><TextModelIcon model={model} rocky={rocky} /></span>}
      </div>
    </PreviewFrame>
  )
}
