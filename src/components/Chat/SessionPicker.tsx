import { useEffect, useRef, useState } from 'react'
import type { AssistantKind, SavedSession } from '@/types/api'
import { ClaudeIcon } from '@/components/ActivityBar/ActivityBar'
import { HeadingButton, RecentRow, RecentSearch } from '@/components/ui/RecentList'
import { useTypeToSearch } from '@/hooks/useTypeToSearch'
import { useClaudeChatStore } from '@/stores/claudeChatStore'
import { useClaudeStore } from '@/stores/claudeStore'

const BACK = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5M11 6l-6 6 6 6" /></svg>

// The project's earlier conversations, in place of the chat until one is picked.
export function SessionPicker({ id, kind, cwd }: { id: string; kind: AssistantKind; cwd: string }) {
  const instances = useClaudeStore((s) => s.instances)
  const [sessions, setSessions] = useState<SavedSession[] | null>(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(-1)
  const rootRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  useTypeToSearch(rootRef, searchRef)

  useEffect(() => {
    let current = true
    searchRef.current?.focus()
    window.api.claudeChatSessions(cwd).catch(() => []).then((found) => { if (current) setSessions(found) })
    return () => { current = false }
  }, [cwd])

  useEffect(() => { listRef.current?.children[active]?.scrollIntoView?.({ block: 'nearest' }) }, [active])

  const needle = query.trim().toLowerCase()
  const shown = (sessions ?? []).filter((s) => `${s.title} ${s.detail}`.toLowerCase().includes(needle))

  const back = () => useClaudeChatStore.getState().update(id, { picking: false })
  const search = (value: string) => { setQuery(value); setActive(value.trim() ? 0 : -1) }
  const pick = (session: SavedSession) => {
    const open = instances.find((inst) => inst.id === session.openIn)
    if (!open) {
      void useClaudeChatStore.getState().continueSession(cwd, id, kind, session.id)
      return
    }
    back()
    useClaudeStore.getState().setActiveInstance(open.id)
  }

  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 flex-col p-3">
      <div className="mb-2 flex items-center gap-x-2 border-b border-border pb-2 pl-2">
        <h2 className="min-w-0 grow truncate text-sm @5xl:text-base font-semibold text-fg">Continue a session</h2>
        <HeadingButton label="Back" icon={BACK} onClick={back} />
      </div>
      <div className="mb-2 flex">
        <RecentSearch
          inputRef={searchRef}
          value={query}
          label="Search sessions"
          onChange={search}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') setActive((i) => Math.min(i + 1, shown.length - 1))
            else if (e.key === 'ArrowUp') setActive((i) => Math.max(i - 1, 0))
            else if (e.key === 'Enter') { if (shown[active]) pick(shown[active]) }
            else if (e.key !== 'Escape') return
            else if (query) search('')
            else back()
            e.preventDefault()
          }}
        />
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto [--row:2.25rem]">
        {sessions && shown.length === 0 && (
          <p className="m-auto px-4 text-center text-sm text-fg-subtle @5xl:text-base">
            {sessions.length > 0 ? 'No matches' : 'Sessions in this project show up here'}
          </p>
        )}
        <ul ref={listRef} aria-label="Sessions">
          {shown.map((session, i) => {
            const open = instances.find((inst) => inst.id === session.openIn)
            return (
              <li key={session.id}>
                <RecentRow
                  at={session.at}
                  age={session.openIn ? 'open' : undefined}
                  icon={<span className="[&>svg]:size-[1.125rem]"><ClaudeIcon color={open?.hue ?? 'currentColor'} /></span>}
                  name={session.title}
                  detail={session.detail}
                  active={i === active}
                  onClick={() => pick(session)}
                />
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
