import { create } from 'zustand'
import type { InlineEditReview } from '@/lib/inlineEditReview'

export type InlineEditStatus = 'idle' | 'prompting' | 'generating' | 'reviewing' | 'error'

export interface InlineEditTarget {
  startLineNumber: number
  startColumn: number
  endLineNumber: number
  endColumn: number
}

interface InlineEditStore {
  status: InlineEditStatus
  owner: unknown
  requestId: string | null
  target: InlineEditTarget | null
  accumulatedText: string
  errorMessage: string | null
  // What was asked, shown while the model works on it.
  instruction: string
  // The proposed change. Kept while a further change to it is being made, so
  // cancelling that (or its failing) goes back to it.
  review: InlineEditReview | null

  openPrompt: (owner: unknown, target: InlineEditTarget) => void
  // An edit that can't be asked for: shows why, without a request.
  refuse: (owner: unknown, target: InlineEditTarget, message: string) => void
  closePrompt: () => void
  startGenerating: (requestId: string, instruction?: string) => void
  setReview: (review: InlineEditReview, target: InlineEditTarget) => void
  // Back to the review there was, or idle when there was none.
  backToReview: () => void
  showError: (message: string) => void
  appendDelta: (requestId: string, text: string) => void
  finishGenerating: (requestId: string) => void
  fail: (requestId: string, message: string) => void
  reset: () => void
}

export const useInlineEditStore = create<InlineEditStore>((set, get) => ({
  status: 'idle',
  owner: null,
  requestId: null,
  target: null,
  accumulatedText: '',
  errorMessage: null,
  instruction: '',
  review: null,

  openPrompt: (owner, target) => set({
    status: 'prompting', owner, target, requestId: null, accumulatedText: '', errorMessage: null, instruction: '', review: null,
  }),

  refuse: (owner, target, message) => set({
    status: 'error', owner, target, requestId: null, accumulatedText: '', errorMessage: message, instruction: '', review: null,
  }),

  closePrompt: () => set({
    status: 'idle', owner: null, requestId: null, target: null, accumulatedText: '', errorMessage: null, instruction: '', review: null,
  }),

  startGenerating: (requestId, instruction = '') => set({ status: 'generating', requestId, instruction, accumulatedText: '', errorMessage: null }),

  setReview: (review, target) => set({ status: 'reviewing', review, target, requestId: null }),

  backToReview: () => {
    if (get().review) set({ status: 'reviewing', requestId: null, errorMessage: null })
    else get().reset()
  },

  showError: (message) => set({ status: 'error', requestId: null, errorMessage: message, review: null }),

  appendDelta: (requestId, text) => {
    if (get().requestId !== requestId) return
    set((s) => ({ accumulatedText: s.accumulatedText + text }))
  },

  finishGenerating: (requestId) => {
    if (get().requestId !== requestId) return
    set({ status: 'reviewing' })
  },

  fail: (requestId, message) => {
    if (get().requestId !== requestId) return
    set({ status: 'error', errorMessage: message })
  },

  reset: () => set({
    status: 'idle', owner: null, requestId: null, target: null, accumulatedText: '', errorMessage: null, instruction: '', review: null,
  }),
}))
