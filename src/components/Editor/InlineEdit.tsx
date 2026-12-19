import { useEffect, useRef, useState } from 'react'
import { useInlineEditStore } from '@/stores/inlineEditStore'
import { useInlineEditSettingsStore } from '@/stores/inlineEditSettingsStore'
import { CLAUDE_MODELS } from '@/stores/claudeModels'
import { Select } from '@/components/ui/Select'
import { getRecentInlineEdits } from '@/lib/inlineEditRecents'
import type { InlineEditView } from '@/lib/inlineEditMonaco'

const MODEL_OPTIONS = CLAUDE_MODELS.map((m) => ({ value: m.id, label: m.label }))

const BUTTON = 'shrink-0 rounded-sm border px-2.5 py-1 text-xs transition-colors'
const PRIMARY = `${BUTTON} border-accent bg-accent text-on-accent hover:opacity-90`
const PLAIN = `${BUTTON} border-border text-fg-muted hover:text-fg`

// Up and Down go through earlier requests, like a shell's history.
function RequestInput({ placeholder, autoFocus, onSubmit, inputRef }: {
  placeholder: string
  autoFocus?: boolean
  onSubmit: (instruction: string) => void
  inputRef: React.RefObject<HTMLInputElement | null>
}) {
  const [text, setText] = useState('')
  const [recent, setRecent] = useState(-1)
  const typed = useRef('')

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus()
  }, [autoFocus, inputRef])

  function showRecent(index: number) {
    const recents = getRecentInlineEdits()
    if (index < -1 || index >= recents.length) return
    if (recent === -1) typed.current = text
    setRecent(index)
    setText(index === -1 ? typed.current : recents[index])
  }

  return (
    <input
      ref={inputRef}
      type="text"
      aria-label={placeholder}
      placeholder={placeholder}
      value={text}
      onChange={(e) => { setText(e.target.value); setRecent(-1) }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault()
          showRecent(recent + (e.key === 'ArrowUp' ? 1 : -1))
        } else if (e.key === 'Enter' && !e.nativeEvent.isComposing && text.trim()) {
          e.preventDefault()
          onSubmit(text.trim())
        }
      }}
      className="min-w-0 flex-1 bg-transparent px-1.5 py-1 text-sm text-fg placeholder:text-fg-subtle focus:outline-hidden"
    />
  )
}

// Inline Edit's floating parts: the box under the code, and a tick and cross on
// each proposed change. The change itself is drawn by inlineEditMonaco.ts.
export function InlineEdit({ view }: { view: InlineEditView }) {
  const status = useInlineEditStore((s) => s.status)
  const instruction = useInlineEditStore((s) => s.instruction)
  const errorMessage = useInlineEditStore((s) => s.errorMessage)
  const hunkCount = useInlineEditStore((s) => s.review?.hunks.length ?? 0)
  const model = useInlineEditSettingsStore((s) => s.model)
  const setModel = useInlineEditSettingsStore((s) => s.setModel)
  const inputRef = useRef<HTMLInputElement>(null)
  const { actions } = view
  const several = hunkCount > 1

  return (
    <>
      {status === 'reviewing' && several && view.hunkTops.map((top, i) => (
        <div key={i} className="absolute z-20 flex -translate-x-full gap-0.5" style={{ top, left: view.right - 6 }}>
          <HunkButton label="Accept this change" className="text-green-500" onClick={() => actions.accept(i)}>✓</HunkButton>
          <HunkButton label="Reject this change" className="text-red-400" onClick={() => actions.reject(i)}>✕</HunkButton>
        </div>
      ))}
      <div
        data-inline-edit
        role="group"
        aria-label="Inline Edit"
        // Keeps the focus where it was, so Enter and Esc go on working.
        onMouseDown={(e) => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault() }}
        onKeyDown={(e) => {
          // An open model menu closes on Escape first.
          if (e.key !== 'Escape' || e.currentTarget.querySelector('[aria-expanded=true]')) return
          e.preventDefault()
          actions.close()
        }}
        className={['absolute z-30 flex min-h-[46px] items-center gap-2 rounded-lg border bg-popover px-2 py-1.5 shadow-xl shadow-black/40', status === 'error' ? 'border-red-500/60' : 'border-border'].join(' ')}
        style={{ top: view.barTop, left: view.left, width: view.width }}
      >
        {status === 'prompting' && (
          <>
            <RequestInput key="ask" placeholder="Describe the change…" autoFocus inputRef={inputRef} onSubmit={actions.submit} />
            <div className="w-32 shrink-0">
              <Select compact ariaLabel="Inline Edit Model" value={model} options={MODEL_OPTIONS} onChange={(id) => { setModel(id); inputRef.current?.focus() }} />
            </div>
          </>
        )}
        {status === 'generating' && (
          <>
            <span className="ml-1.5 h-2 w-2 shrink-0 animate-pulse rounded-full bg-accent" />
            <span role="status" className="min-w-0 flex-1 truncate text-sm text-fg">{instruction}</span>
            <button type="button" className={PLAIN} onClick={actions.close}>Cancel</button>
          </>
        )}
        {status === 'reviewing' && (
          <>
            <button type="button" className={PRIMARY} onClick={actions.acceptAll}>{several ? 'Accept All' : 'Accept'}</button>
            <button type="button" className={PLAIN} onClick={actions.close}>{several ? 'Reject All' : 'Reject'}</button>
            <RequestInput key="more" placeholder="Ask for another change…" inputRef={inputRef} onSubmit={actions.submit} />
          </>
        )}
        {status === 'error' && (
          <>
            <span role="alert" className="min-w-0 flex-1 px-1.5 text-sm text-red-400">{errorMessage ?? 'Something went wrong'}</span>
            <button type="button" className={PLAIN} onClick={actions.close}>Dismiss</button>
          </>
        )}
      </div>
    </>
  )
}

function HunkButton({ label, className, onClick, children }: { label: string; className: string; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      // Enter and Esc should keep reaching the editor.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`flex h-[18px] w-7 items-center justify-center rounded-sm border border-border bg-popover text-xs hover:brightness-125 ${className}`}
    >
      {children}
    </button>
  )
}
