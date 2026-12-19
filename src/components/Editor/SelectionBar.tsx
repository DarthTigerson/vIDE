import type { ReactNode } from 'react'
import { selectActiveSession, useClaudeStore } from '@/stores/claudeStore'
import { useLlamaModelsStore } from '@/stores/llamaModelsStore'
import { agentLabel, isTerminalKind } from '@/lib/agentKinds'
import { useActiveModelBusy } from '@/lib/modelBusy'
import { SessionIcon } from '@/components/ActivityBar/SessionIcon'
import { BAR_HEIGHT, placeSelectionBar, type SelectionBarAnchor } from './selectionBarAnchor'

const TOOLTIP_ROOM = 30

function BarButton({ label, disabled, tooltipBelow, onClick, children }: {
  label: string
  disabled?: boolean
  tooltipBelow: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={disabled || undefined}
      onClick={() => { if (!disabled) onClick() }}
      className={['group relative flex h-[28px] w-[30px] items-center justify-center rounded-sm text-fg-muted', disabled ? 'cursor-default' : 'hover:bg-white/5 hover:text-fg'].join(' ')}
    >
      <span className={['flex', disabled ? 'opacity-35' : ''].join(' ')}>{children}</span>
      <span
        className={[
          'pointer-events-none absolute right-0 whitespace-nowrap rounded-sm bg-black/90 px-2 py-1 text-xs text-gray-200 opacity-0 transition-opacity duration-100 delay-150 group-hover:opacity-100',
          tooltipBelow ? 'top-full mt-2' : 'bottom-full mb-2',
        ].join(' ')}
      >
        {label}
      </span>
    </button>
  )
}

// The icons over a mouse selection. `getText` is read on click, so the code
// sent is whatever is highlighted at that moment.
export function SelectionBar({ anchor, getText, onDone }: {
  anchor: SelectionBarAnchor
  getText: () => string | null
  onDone: () => void
}) {
  const session = useClaudeStore(selectActiveSession)
  const llamaModels = useLlamaModelsStore((s) => s.models)
  const busy = useActiveModelBusy()
  if (!session) return null

  const canExplain = !isTerminalKind(session.kind)
  const { top, right } = placeSelectionBar(anchor, canExplain ? 75 : 38)
  const tooltipBelow = top < TOOLTIP_ROOM
  const run = (send: (text: string) => void) => () => {
    const text = getText()
    if (text) send(text)
    onDone()
  }

  return (
    <div
      role="toolbar"
      aria-label="Selection actions"
      // Keeps the focus, and so the highlight, in the editor.
      onMouseDown={(e) => e.preventDefault()}
      className="absolute z-20 flex -translate-x-full items-center gap-0.5 rounded-sm border border-border bg-popover p-[3px] shadow-lg shadow-black/40"
      style={{ top, left: right, height: BAR_HEIGHT }}
    >
      <BarButton label={`Send to ${agentLabel(session.kind, llamaModels)}`} tooltipBelow={tooltipBelow} onClick={run(useClaudeStore.getState().sendSelection)}>
        <SessionIcon session={session} still />
      </BarButton>
      {canExplain && (
        <>
          <span className="mx-px h-4 w-px bg-border" />
          <BarButton label="Explain" disabled={busy} tooltipBelow={tooltipBelow} onClick={run(useClaudeStore.getState().explainSelection)}>
            <ExplainIcon />
          </BarButton>
        </>
      )}
    </div>
  )
}

export function ExplainIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" xmlns="http://www.w3.org/2000/svg">
      <path d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" />
      <path d="M9.8 8.7a2.3 2.3 0 1 1 3.3 2.1c-.8.4-1.1.8-1.1 1.4M12 14.4v.1" />
    </svg>
  )
}
