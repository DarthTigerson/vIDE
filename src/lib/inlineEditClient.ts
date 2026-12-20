import { useInlineEditStore } from '@/stores/inlineEditStore'
import { resolveTextModel, textModelType } from './textModels'
import type { TextModel } from '../../electron/textModelTypes'

let nextRequestId = 0

function generateRequestId(): string {
  nextRequestId += 1
  return `inline-edit-${Date.now()}-${nextRequestId}`
}

let subscribed = false

export function subscribeToInlineEditEvents(): void {
  if (subscribed) return
  subscribed = true

  window.api.onInlineEditEvent((event) => {
    const store = useInlineEditStore.getState()
    if (event.type === 'delta') store.appendDelta(event.requestId, event.text)
    else if (event.type === 'done') store.finishGenerating(event.requestId)
    else store.fail(event.requestId, event.message)
  })
}

export function startInlineEdit(params: {
  prefix: string
  suffix: string
  selection: string
  instruction: string
  language: string
  model: string
}): void {
  const requestId = generateRequestId()
  useInlineEditStore.getState().startGenerating(requestId, params.instruction)
  const { model, ...request } = params
  const send = (resolved: TextModel) => window.api.inlineEditStart({ requestId, ...request, model: resolved })
  if (textModelType(model) === 'claude') return send(model)
  // A llama model's server may have to start first.
  resolveTextModel(model).then(
    // Not when it was cancelled or asked again meanwhile.
    (resolved) => { if (useInlineEditStore.getState().requestId === requestId) send(resolved) },
    (err: Error) => useInlineEditStore.getState().fail(requestId, err.message),
  )
}

export function cancelInlineEdit(): void {
  window.api.inlineEditCancel()
  useInlineEditStore.getState().backToReview()
}

export function _resetInlineEditClientForTesting(): void {
  subscribed = false
}
