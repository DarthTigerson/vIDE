import type { KeyboardEvent, ReactNode, Ref } from 'react'
import { formatRelativeTime } from '@/components/Browser/formatRelativeTime'

// The look shared by Recent files, Recent projects and the chat's session list.
// Sizes grow with the nearest @container; rows are `--row` tall.

function shortAge(at: number): string {
  const age = formatRelativeTime(at)
  return age === 'Yesterday' ? '1d' : age
}

// The time of day, or the date once it's from another day.
function exactTime(at: number): string {
  const date = new Date(at)
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

const PLUS = <svg viewBox="0 0 12 12" stroke="currentColor" strokeWidth="1.3"><path d="M6 1v10M1 6h10" /></svg>

export function HeadingButton({ label, title, icon, onClick }: { label: string; title?: string; icon?: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="flex h-7 shrink-0 items-center gap-1.5 rounded-sm px-2 text-sm @5xl:text-base text-fg-muted outline-none transition-colors hover:bg-white/5 hover:text-fg focus-visible:bg-white/5 focus-visible:text-fg"
    >
      <span className={`text-accent ${icon ? '[&>svg]:size-4' : '[&>svg]:size-3'}`} aria-hidden="true">{icon ?? PLUS}</span>
      {label}
    </button>
  )
}

export function RecentSearch({ inputRef, value, label, onChange, onKeyDown }: {
  inputRef: Ref<HTMLInputElement>
  value: string
  label: string
  onChange: (value: string) => void
  onKeyDown: (e: KeyboardEvent) => void
}) {
  return (
    <div className="flex h-7 @5xl:h-8 min-w-0 flex-1 items-center gap-2 rounded-sm border border-border bg-bg pl-2 pr-1 text-fg-subtle focus-within:ring-1 focus-within:ring-accent/70">
      <svg className="size-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (!e.nativeEvent.isComposing) onKeyDown(e) }}
        placeholder={label}
        aria-label={label}
        className="min-w-0 flex-1 bg-transparent text-xs @5xl:text-sm text-fg outline-none placeholder:text-fg-subtle"
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => onChange('')}
          className="flex size-5 shrink-0 items-center justify-center rounded-sm hover:bg-white/10 hover:text-fg"
        >
          ×
        </button>
      )}
    </div>
  )
}

export function RecentRow({ at, age, icon, name, detail, active, onClick, children }: {
  at: number
  // Shown instead of how long ago it was.
  age?: string
  icon: ReactNode
  name: string
  detail: string
  // Chosen with the arrow keys; looks like pointing at it.
  active?: boolean
  onClick: () => void
  children?: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-active={active || undefined}
      className="group relative flex h-(--row) w-full items-center gap-3 rounded-sm px-2 text-left outline-none transition-colors hover:bg-white/5 focus-visible:bg-white/5 data-active:bg-white/5"
    >
      <time dateTime={new Date(at).toISOString()} className="w-14 @5xl:w-16 shrink-0 whitespace-nowrap text-right text-xs @5xl:text-sm tabular-nums text-fg-subtle">
        <span className="group-hover:hidden group-focus-visible:hidden group-data-active:hidden">{age ?? shortAge(at)}</span>
        <span className="hidden text-accent group-hover:inline group-focus-visible:inline group-data-active:inline">{exactTime(at)}</span>
      </time>
      <span className="flex w-[1.125rem] shrink-0 justify-center text-fg-muted">{icon}</span>
      <span className="min-w-0 truncate text-sm @5xl:text-base font-medium text-fg">
        {name}
        {detail && <span className="ml-2 text-xs @5xl:text-sm font-normal text-fg-subtle">{detail}</span>}
      </span>
      {children}
    </button>
  )
}
