import { toLaunchConfig, useLlamaModelsStore } from '@/stores/llamaModelsStore'
import { useLlamaStore } from '@/stores/llamaStore'

// Starts a llama model's server if it isn't running. Health-checks first so a
// server started externally (or in a prior session) is discovered without a
// redundant relaunch. False when it didn't come up.
export async function ensureLlamaServer(modelId: string): Promise<boolean> {
  const model = useLlamaModelsStore.getState().models.find((m) => m.id === modelId)
  if (!model?.enabled) return false

  const healthUrl = `http://${model.host}:${model.port}/health`

  // Fast path: server already reachable — just sync the run state so the UI
  // shows the green dot, then proceed immediately.
  try {
    const probe = await fetch(healthUrl, { signal: AbortSignal.timeout(1500) })
    if (probe.ok) {
      const runs = useLlamaStore.getState().runs
      if (!runs[modelId]?.running) {
        useLlamaStore.setState((s) => ({
          runs: { ...s.runs, [modelId]: { ...(s.runs[modelId] ?? { output: '', error: null, exitCode: null }), running: true } },
        }))
      }
      return true
    }
  } catch {}

  // Server not reachable — launch it, then poll until ready (up to 60 s).
  useLlamaStore.getState().startModel(modelId, toLaunchConfig(model))

  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 500))
    try {
      const resp = await fetch(healthUrl, { signal: AbortSignal.timeout(1000) })
      if (resp.ok) return true
    } catch {}
  }
  return false
}
