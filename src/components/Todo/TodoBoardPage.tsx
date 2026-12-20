import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTypeToSearch } from '@/hooks/useTypeToSearch'
import { useTodoStore, EMPTY_TODOS } from '@/stores/todoStore'
import { useEditorStore } from '@/stores/editorStore'
import { buildTodoDetailPath } from '@/components/Settings/paths'
import { TODO_COLUMNS, filterTodos, groupTodosByStatus, sortTodos } from '@/lib/todoBoard'
import type { TodoSortDirection, TodoSortMode } from '@/lib/todoBoard'
import { Modal } from '@/components/ui/Modal'
import { ArchiveIcon } from './ArchiveIcon'
import { BoardIcon } from './BoardIcon'
import { TodoCard } from './TodoCard'
import { TodoArchiveList } from './TodoArchiveList'
import { TodoCardMenu, TodoSortMenu } from './TodoContextMenu'
import type { Todo, TodoStatus } from '@/types/api'

function autoGrow(el: HTMLTextAreaElement) {
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight}px`
}

export function TodoBoardPage({ projectId }: { projectId: string }) {
  const project = useTodoStore((s) => s.projects.find((p) => p.id === projectId))
  const todos = useTodoStore((s) => s.todosByProject[projectId] ?? EMPTY_TODOS)
  const loadTodos = useTodoStore((s) => s.loadTodos)
  const createTodo = useTodoStore((s) => s.createTodo)
  const updateTodo = useTodoStore((s) => s.updateTodo)
  const reorderTodo = useTodoStore((s) => s.reorderTodo)
  const archiveTodo = useTodoStore((s) => s.archiveTodo)
  const archiveTodos = useTodoStore((s) => s.archiveTodos)
  const view = useTodoStore((s) => s.boardViewByProject[projectId] ?? 'board')
  const setView = useTodoStore((s) => s.setBoardView)
  const setColumnScroll = useTodoStore((s) => s.setColumnScroll)
  const openTab = useEditorStore((s) => s.openTab)

  const [addingStatus, setAddingStatus] = useState<TodoStatus | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const areaRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  useTypeToSearch(areaRef, searchInputRef)
  // Keyed per column so each column's in-progress "+ Add issue" text survives
  // closing the composer (blur, switching columns) without being committed —
  // only Enter actually creates a todo; Escape is the one thing that clears it.
  const [drafts, setDrafts] = useState<Partial<Record<TodoStatus, string>>>({})
  const newTitleInputRef = useRef<HTMLTextAreaElement | null>(null)
  const [sortModes, setSortModes] = useState<Record<TodoStatus, TodoSortMode>>({
    backlog: 'manual',
    todo: 'manual',
    in_progress: 'manual',
    done: 'manual',
  })
  const [sortDirections, setSortDirections] = useState<Record<TodoStatus, TodoSortDirection>>({
    backlog: 'asc',
    todo: 'asc',
    in_progress: 'asc',
    done: 'asc',
  })
  type BoardMenu =
    | { type: 'card'; x: number; y: number; todo: Todo }
    | { type: 'sort'; x: number; y: number; status: TodoStatus }
  const [menu, setMenu] = useState<BoardMenu | null>(null)
  const [archiveAllConfirmOpen, setArchiveAllConfirmOpen] = useState(false)

  useEffect(() => {
    loadTodos(projectId)
  }, [projectId, loadTodos])

  const groups = groupTodosByStatus(todos)
  const archived = todos.filter((t) => t.archived)

  function openDetail(todoId: string) {
    openTab({ path: buildTodoDetailPath(projectId, todoId), content: '', dirty: false })
  }

  // Restores a column's remembered scroll offset the instant its scroll
  // container (re)mounts — covers returning from a todo detail tab, toggling
  // back from the archive view, and switching projects, all of which unmount
  // this div without React otherwise remembering where it was scrolled to.
  function registerColumnScroll(status: TodoStatus) {
    return (el: HTMLDivElement | null) => {
      if (!el) return
      const saved = useTodoStore.getState().columnScrollByProject[projectId]?.[status]
      if (saved != null) el.scrollTop = saved
    }
  }

  function handleColumnDrop(e: React.DragEvent, status: TodoStatus) {
    e.preventDefault()
    const draggedId = e.dataTransfer.getData('text/plain')
    if (draggedId) reorderTodo(projectId, draggedId, status, null)
  }

  function handleCardDrop(
    status: TodoStatus,
    targetId: string,
    placement: 'before' | 'after',
    draggedId: string
  ) {
    const list = groups[status]
    const targetIndex = list.findIndex((t) => t.id === targetId)
    const beforeId = placement === 'before' ? targetId : (list[targetIndex + 1]?.id ?? null)
    reorderTodo(projectId, draggedId, status, beforeId)
  }

  // Explicit cancel (Escape) — throws away the draft, unlike just clicking
  // away, which only hides the composer and keeps the draft for next time.
  function discardDraft(status: TodoStatus) {
    setDrafts((prev) => {
      const next = { ...prev }
      delete next[status]
      return next
    })
    setAddingStatus(null)
  }

  // "/" jumps straight into the search box without needing to click first —
  // matches the Gmail/GitHub/Slack convention. Only fires when focus isn't
  // already in a text field, so it doesn't eat a literal "/" typed into a
  // title/description.
  function handleContainerKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== '/') return
    const active = document.activeElement
    const isTyping = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement
    if (isTyping) return
    event.preventDefault()
    searchInputRef.current?.focus()
  }

  function openCardMenu(e: React.MouseEvent, todo: Todo) {
    setMenu({ type: 'card', x: e.clientX, y: e.clientY, todo })
  }

  function openSortMenu(e: React.MouseEvent, status: TodoStatus) {
    e.preventDefault()
    setMenu({ type: 'sort', x: e.clientX, y: e.clientY, status })
  }

  async function archiveAllDone() {
    await archiveTodos(
      groups.done.map((todo) => todo.id),
      true
    )
    setArchiveAllConfirmOpen(false)
  }

  async function duplicateTodo(todo: Todo) {
    const copy = await createTodo(projectId, `${todo.title} (copy)`)
    await updateTodo(copy.id, {
      description: todo.description,
      status: todo.status,
      label: todo.label,
      tags: todo.tags,
    })
  }

  async function handleCreate(status: TodoStatus) {
    const title = (drafts[status] ?? '').trim()
    if (!title) return
    const todo = await createTodo(projectId, title)
    if (status !== 'backlog') await updateTodo(todo.id, { status })
    setDrafts((prev) => ({ ...prev, [status]: '' }))
    const el = newTitleInputRef.current
    if (el) {
      el.style.height = 'auto'
      el.focus()
    }
  }

  // Clicking away from the composer is usually accidental (a stray click,
  // Tab, switching windows), not "throw this away" — only Escape means
  // that. So blur just hides the composer; the draft stays in `drafts` and
  // reappears if this column's composer is reopened, but nothing is created
  // until Enter is actually pressed.
  function handleComposerBlur() {
    setAddingStatus(null)
  }

  return (
    <div
      ref={areaRef}
      className="h-full flex flex-col bg-panel overflow-hidden relative"
      tabIndex={-1}
      onKeyDown={handleContainerKeyDown}
    >
      <div className="h-11 px-4 border-b border-border shrink-0 flex items-center justify-between gap-3">
        <h1 className="text-sm font-semibold text-fg shrink-0">{project?.name ?? 'Todo'}</h1>
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative shrink-0">
            <input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Press / to search"
              aria-label="Search todos"
              className="w-48 h-7 rounded-sm border border-border bg-bg pl-2 pr-6 text-xs text-fg placeholder:text-fg-subtle focus:outline-hidden focus:ring-1 focus:ring-accent/70"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className="absolute right-1 top-1/2 -translate-y-1/2 w-4 h-4 flex items-center justify-center rounded-sm text-fg-subtle hover:text-fg hover:bg-white/10"
              >
                ×
              </button>
            )}
          </div>
          <div className="relative flex bg-white/5 rounded-md p-0.5 shrink-0">
            <div
              className={`absolute inset-y-0.5 w-7 rounded-sm bg-white/10 transition-transform ${view === 'archive' ? 'translate-x-7' : 'translate-x-0'}`}
            />
            <button
              type="button"
              aria-pressed={view === 'board'}
              aria-label="Board"
              title="Board"
              onClick={() => setView(projectId, 'board')}
              className={`relative w-7 h-6 flex items-center justify-center rounded-sm ${view === 'board' ? 'text-fg' : 'text-fg-muted'}`}
            >
              <BoardIcon />
            </button>
            <button
              type="button"
              aria-pressed={view === 'archive'}
              aria-label="Archive"
              title="Archive"
              onClick={() => setView(projectId, 'archive')}
              className={`relative w-7 h-6 flex items-center justify-center rounded-sm ${view === 'archive' ? 'text-fg' : 'text-fg-muted'}`}
            >
              <ArchiveIcon />
            </button>
          </div>
        </div>
      </div>

      {view === 'board' ? (
        <div className="flex-1 min-h-0 overflow-x-auto flex divide-x divide-border">
          {TODO_COLUMNS.map((col) => (
            <div
              key={col.status}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => handleColumnDrop(e, col.status)}
              onContextMenu={(e) => openSortMenu(e, col.status)}
              className="flex-1 min-w-[240px] min-h-0 flex flex-col bg-sidebar/30"
            >
              <div className="px-3 py-2 flex items-center justify-between shrink-0 border-b border-border/60">
                <h2 className="text-xs font-semibold text-fg-muted uppercase tracking-wider">
                  {col.title}
                </h2>
                <span className="text-[0.65rem] leading-none px-1.5 py-1 rounded-full bg-white/5 text-fg-subtle">
                  {filterTodos(groups[col.status], searchQuery).length}
                </span>
              </div>
              <div
                ref={registerColumnScroll(col.status)}
                onScroll={(e) => setColumnScroll(projectId, col.status, e.currentTarget.scrollTop)}
                className="flex-1 min-h-0 flex flex-col gap-2 overflow-y-auto p-3"
              >
                {sortTodos(
                  filterTodos(groups[col.status], searchQuery),
                  sortModes[col.status],
                  sortDirections[col.status]
                ).map((todo) => (
                  <TodoCard
                    key={todo.id}
                    todo={todo}
                    onOpen={() => openDetail(todo.id)}
                    onDropOn={(draggedId, placement) =>
                      handleCardDrop(col.status, todo.id, placement, draggedId)
                    }
                    onContextMenu={(e) => openCardMenu(e, todo)}
                  />
                ))}
                {addingStatus === col.status ? (
                  <div className="rounded-sm border border-accent/60 bg-sidebar p-2">
                    <textarea
                      ref={(el) => {
                        newTitleInputRef.current = el
                        // Restoring a multi-line draft needs the same resize
                        // the onChange handler does, but that only fires on
                        // typing — so size it once when the composer mounts.
                        if (el) autoGrow(el)
                      }}
                      autoFocus
                      rows={1}
                      value={drafts[col.status] ?? ''}
                      onChange={(e) => {
                        setDrafts((prev) => ({ ...prev, [col.status]: e.target.value }))
                        autoGrow(e.target)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          handleCreate(col.status)
                        } else if (e.key === 'Escape') {
                          discardDraft(col.status)
                        }
                      }}
                      onBlur={handleComposerBlur}
                      placeholder="What needs to be done?"
                      className="w-full bg-transparent text-sm leading-5 text-fg placeholder:text-fg-subtle resize-none outline-hidden max-h-10 overflow-y-auto"
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingStatus(col.status)}
                    className="text-left text-xs text-fg-subtle hover:text-fg-muted px-1 py-1"
                  >
                    + Add issue
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <TodoArchiveList
          todos={filterTodos(archived, searchQuery)}
          onOpen={openDetail}
          onUnarchive={(id) => archiveTodo(id, false)}
        />
      )}

      {menu?.type === 'card' && (
        <TodoCardMenu
          x={menu.x}
          y={menu.y}
          todo={menu.todo}
          columnSortMode={sortModes[menu.todo.status]}
          columnSortDirection={sortDirections[menu.todo.status]}
          onClose={() => setMenu(null)}
          onDuplicate={() => duplicateTodo(menu.todo)}
          onMoveTo={(status) => updateTodo(menu.todo.id, { status })}
          onSetLabel={(label) => updateTodo(menu.todo.id, { label })}
          onArchive={() => archiveTodo(menu.todo.id, true)}
          onSortColumnMode={(mode) =>
            setSortModes((prev) => ({ ...prev, [menu.todo.status]: mode }))
          }
          onSortAllMode={(mode) =>
            setSortModes({ backlog: mode, todo: mode, in_progress: mode, done: mode })
          }
          onSortColumnDirection={(direction) =>
            setSortDirections((prev) => ({ ...prev, [menu.todo.status]: direction }))
          }
          onSortAllDirection={(direction) =>
            setSortDirections({
              backlog: direction,
              todo: direction,
              in_progress: direction,
              done: direction,
            })
          }
          onArchiveAll={
            menu.todo.status === 'done' ? () => setArchiveAllConfirmOpen(true) : undefined
          }
        />
      )}

      {menu?.type === 'sort' && (
        <TodoSortMenu
          x={menu.x}
          y={menu.y}
          columnSortMode={sortModes[menu.status]}
          columnSortDirection={sortDirections[menu.status]}
          onClose={() => setMenu(null)}
          onSelectColumnMode={(mode) => setSortModes((prev) => ({ ...prev, [menu.status]: mode }))}
          onSelectAllMode={(mode) =>
            setSortModes({ backlog: mode, todo: mode, in_progress: mode, done: mode })
          }
          onSelectColumnDirection={(direction) =>
            setSortDirections((prev) => ({ ...prev, [menu.status]: direction }))
          }
          onSelectAllDirection={(direction) =>
            setSortDirections({
              backlog: direction,
              todo: direction,
              in_progress: direction,
              done: direction,
            })
          }
          onArchiveAll={
            menu.status === 'done' && groups.done.length > 0
              ? () => setArchiveAllConfirmOpen(true)
              : undefined
          }
        />
      )}

      {archiveAllConfirmOpen && (
        <Modal onClose={() => setArchiveAllConfirmOpen(false)}>
          <h2 className="text-sm font-semibold text-fg mb-1">Archive All Done</h2>
          <p className="text-sm text-fg-muted mb-5">
            Archive all {groups.done.length} done {groups.done.length === 1 ? 'todo' : 'todos'}? You can
            restore them later from the Archive view.
          </p>
          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => setArchiveAllConfirmOpen(false)}
              className="px-4 py-1.5 text-sm rounded-lg border border-border text-fg-muted hover:text-fg hover:border-fg-muted transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={archiveAllDone}
              className="px-4 py-1.5 text-sm rounded-lg bg-red-600/80 hover:bg-red-600 text-white font-semibold transition-colors"
            >
              Archive All
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
