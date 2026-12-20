import { useEffect } from 'react'
import type { TextModel } from '../../electron/textModelTypes'
import { CLAUDE_MODELS } from '@/stores/claudeModels'
import { useBridgeSettingsStore } from '@/stores/bridgeSettingsStore'
import { useCodexModelsStore } from '@/stores/codexModelsStore'
import { useLlamaModelsStore } from '@/stores/llamaModelsStore'
import { useModelSettingsStore } from '@/stores/modelSettingsStore'
import { llamaConnectionFor } from './agentKinds'
import { ensureLlamaServer } from './ensureLlamaServer'

// The models Inline Edit and commit messages can use. The setting is one
// string: a Claude model's id as it always was, `codex:<model>` (nothing after
// the colon is Codex's default), `bridge`, or `llama:<id>`.

export type TextModelType = 'claude' | 'codex' | 'bridge' | 'llama'

export interface TextModelGroup {
  type: TextModelType
  label: string
  models: { value: string; label: string }[]
}

const CODEX = 'codex:'
const LLAMA = 'llama:'

const TYPE_LABELS: Record<TextModelType, string> = { claude: 'Claude', codex: 'Codex', bridge: 'Bridge', llama: 'Llama' }

export function textModelType(value: string): TextModelType {
  if (value.startsWith(CODEX)) return 'codex'
  if (value.startsWith(LLAMA)) return 'llama'
  return value === 'bridge' ? 'bridge' : 'claude'
}

// Every type that is on in Settings and has a model set up, plus the selected
// model even when it is neither, so the picker never shows an empty choice.
export function useTextModelGroups(selected: string): TextModelGroup[] {
  const enabled = useModelSettingsStore((s) => s.enabled)
  const codexModels = useCodexModelsStore((s) => s.models)
  const bridge = useBridgeSettingsStore((s) => (s.endpoint ? s.modelId : ''))
  const llamaModels = useLlamaModelsStore((s) => s.models)
  useEffect(() => { if (enabled.codex) void useCodexModelsStore.getState().load() }, [enabled.codex])

  const models: Record<TextModelType, TextModelGroup['models']> = {
    claude: enabled.claude ? CLAUDE_MODELS.map((m) => ({ value: m.id, label: m.label })) : [],
    codex: enabled.codex ? [{ value: CODEX, label: 'Codex default' }, ...codexModels.map((m) => ({ value: CODEX + m.id, label: m.label }))] : [],
    bridge: enabled.bridge && bridge ? [{ value: 'bridge', label: bridge }] : [],
    llama: llamaModels.filter((m) => m.enabled).map((m) => ({ value: LLAMA + m.id, label: m.displayName || m.alias || 'Llama Model' })),
  }
  const current = models[textModelType(selected)]
  if (!current.some((m) => m.value === selected)) current.push({ value: selected, label: unlistedLabel(selected) })

  return (Object.keys(models) as TextModelType[])
    .filter((type) => models[type].length > 0)
    .map((type) => ({ type, label: TYPE_LABELS[type], models: models[type] }))
}

function unlistedLabel(value: string): string {
  const type = textModelType(value)
  if (type === 'claude') return CLAUDE_MODELS.find((m) => m.id === value)?.label ?? value
  if (type === 'codex') return value.slice(CODEX.length) || 'Codex default'
  return type === 'bridge' ? 'Bridge (not set up)' : 'Model not available'
}

// What the main process needs to run the model. Starts a llama model's server
// first. The message of the error it throws is shown to the user.
export async function resolveTextModel(value: string): Promise<TextModel> {
  const type = textModelType(value)
  if (type === 'claude') return value
  if (type === 'codex') return { codex: value.slice(CODEX.length) }
  if (type === 'bridge') {
    const { endpoint, apiKey, modelId } = useBridgeSettingsStore.getState()
    if (!endpoint || !modelId) throw new Error('Bridge is not set up')
    return { endpoint, apiKey, modelId, name: 'Bridge' }
  }
  const connection = llamaConnectionFor(value)
  if (!connection) throw new Error('This model is no longer available')
  const { endpoint, apiKey, modelId } = connection
  if (!(await ensureLlamaServer(value.slice(LLAMA.length)))) throw new Error(`${modelId} did not start`)
  // Thinking first would only make a short answer slow.
  return { endpoint, apiKey, modelId, name: modelId, reasoningEffort: 'none' }
}
