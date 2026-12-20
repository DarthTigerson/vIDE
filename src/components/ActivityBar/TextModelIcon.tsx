import { pickClaudeGif } from '@/assets/claudeGifs'
import { pickCodexGif } from '@/assets/codexGifs'
import { pickRockyGif } from '@/assets/rockyGifs'
import { textModelType } from '@/lib/textModels'
import { BridgeIcon, ClaudeIcon, CodexIcon, LlamaIcon, RockyIcon } from './ActivityBar'

// A model picked in Settings › Models, drawn like its sessions in the agent
// bar: Rocky's look wins over the model's own.
export function TextModelIcon({ model, rocky }: { model: string; rocky: boolean }) {
  if (rocky) return <RockyIcon />
  switch (textModelType(model)) {
    case 'codex': return <CodexIcon />
    case 'bridge': return <BridgeIcon />
    case 'llama': return <LlamaIcon />
    default: return <ClaudeIcon />
  }
}

// Null for Bridge and llama, which have no gifs: their icon pulses instead.
export function pickTextModelGif(model: string, rocky: boolean): string | null {
  if (rocky) return pickRockyGif()
  const type = textModelType(model)
  return type === 'claude' ? pickClaudeGif() : type === 'codex' ? pickCodexGif() : null
}
