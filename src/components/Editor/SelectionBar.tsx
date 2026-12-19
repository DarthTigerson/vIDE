import type { ReactNode } from 'react'
import { useClaudeStore } from '@/stores/claudeStore'
import { SessionIcon } from '@/components/ActivityBar/SessionIcon'
import { useSelectionActions } from './useSelectionActions'
import { BAR_HEIGHT, placeSelectionBar, type SelectionBarAnchor } from './selectionBarAnchor'

export const TOOLTIP_ROOM = 30

// Matches the classes below: 30px buttons, 2px gaps, 3px padding and a border.
function barWidth(buttons: number, divider: boolean): number {
  return buttons * 30 + (buttons - 1) * 2 + (divider ? 5 : 0) + 8
}

function BarButton({ label, disabled, tooltipBelow, wide, onClick, children }: {
  label: string
  disabled?: boolean
  tooltipBelow: boolean
  wide?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={disabled || undefined}
      onClick={() => { if (!disabled) onClick() }}
      className={['group relative flex items-center justify-center rounded-sm text-fg-muted', wide ? 'h-8 flex-1' : 'h-[28px] w-[30px]', disabled ? 'cursor-default' : 'hover:bg-white/5 hover:text-fg'].join(' ')}
    >
      <span className={['flex', disabled ? 'opacity-35' : ''].join(' ')}>{children}</span>
      <span
        className={[
          'pointer-events-none absolute z-10 whitespace-nowrap rounded-sm bg-black/90 px-2 py-1 text-xs text-gray-200 opacity-0 transition-opacity duration-100 delay-150 group-hover:opacity-100',
          tooltipBelow ? 'top-full mt-2' : 'bottom-full mb-2',
          wide ? 'left-1/2 -translate-x-1/2' : 'right-0',
        ].join(' ')}
      >
        {label}
      </span>
    </button>
  )
}

// Send, Inline Edit and Explain as icons, in the selection bar and on top of the
// right-click menu. `getText` is read on click, so the code sent is whatever is
// highlighted at that moment.
export function SelectionActionButtons({ getText, nothingSelected, inlineEditTooLong, tooltipBelow, wide, onInlineEdit, onDone }: {
  getText: () => string | null
  nothingSelected?: boolean
  inlineEditTooLong: boolean
  tooltipBelow: boolean
  // Shares the full width out equally between the icons.
  wide?: boolean
  onInlineEdit: () => void
  onDone: () => void
}) {
  const { session, sendLabel, canInlineEdit, canExplain, busy } = useSelectionActions()
  const layout = { tooltipBelow, wide }
  const run = (send: (text: string) => void) => () => {
    const text = getText()
    if (text) send(text)
    onDone()
  }

  return (
    <>
      {session && sendLabel && (
        <BarButton label={sendLabel} disabled={nothingSelected} {...layout} onClick={run(useClaudeStore.getState().sendSelection)}>
          <SessionIcon session={session} still />
        </BarButton>
      )}
      {canInlineEdit && (
        <BarButton label="Inline Edit" disabled={inlineEditTooLong} {...layout} onClick={() => { onInlineEdit(); onDone() }}>
          <InlineEditIcon />
        </BarButton>
      )}
      {canExplain && (
        <>
          {/* Takes no width of its own when wide, so the icons stay evenly spaced. */}
          <span className={['h-4 w-px bg-border', wide ? '-mr-px' : 'mx-px'].join(' ')} />
          <BarButton label="Explain" disabled={nothingSelected || busy} {...layout} onClick={run(useClaudeStore.getState().explainSelection)}>
            <ExplainIcon />
          </BarButton>
        </>
      )}
    </>
  )
}

export function SelectionBar({ anchor, ...actions }: {
  anchor: SelectionBarAnchor
  getText: () => string | null
  inlineEditTooLong: boolean
  onInlineEdit: () => void
  onDone: () => void
}) {
  const { session, canInlineEdit, canExplain } = useSelectionActions()
  if (!session && !canInlineEdit) return null

  const { top, right } = placeSelectionBar(anchor, barWidth([session, canInlineEdit, canExplain].filter(Boolean).length, canExplain))

  return (
    <div
      role="toolbar"
      aria-label="Selection actions"
      // Keeps the focus, and so the highlight, in the editor.
      onMouseDown={(e) => e.preventDefault()}
      className="absolute z-20 flex -translate-x-full items-center gap-0.5 rounded-sm border border-border bg-popover p-[3px] shadow-lg shadow-black/40"
      style={{ top, left: right, height: BAR_HEIGHT }}
    >
      <SelectionActionButtons {...actions} tooltipBelow={top < TOOLTIP_ROOM} />
    </div>
  )
}

// A text cursor with the AI spark.
export function InlineEditIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" xmlns="http://www.w3.org/2000/svg">
      <path d="M4.5 4H6a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4.5M11.5 4H10a2 2 0 0 0-2 2M11.5 20H10a2 2 0 0 1-2-2" />
      <path fill="currentColor" stroke="none" d="M17 5.5Q18 10 22.5 11Q18 12 17 16.5Q16 12 11.5 11Q16 10 17 5.5z" />
    </svg>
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
