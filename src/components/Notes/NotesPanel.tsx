import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { useTypeToSearch } from '@/hooks/useTypeToSearch'
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent, ReactNode } from 'react'
import type { FileNode } from '@/types/index'
import type { NotesSearchResult } from '@/types/api'
import { useNotesStore } from '@/stores/notesStore'
import { useEditorStore } from '@/stores/editorStore'
import { notifySettingChanged } from '@/lib/notifySettingChanged'
import { buildMarkdownPreviewPath } from '@/components/Viewer/paths'
import { Modal } from '@/components/ui/Modal'
import { clampToViewport } from '@/components/ui/clampToViewport'
import { UndoToast } from '@/components/ui/UndoToast'
import { DiaryPageIcon } from './DiaryPageIcon'
import { NotesTree, type NotesPromptState, type NotesReorder } from './NotesTree'
import { useNotesSettingsStore } from '@/stores/notesSettingsStore'
import { NOTES_SORT_MODES, placeName, sortNotes, type DropPlacement } from '@/lib/notesSort'
import { CheckableMenuButton, SubMenuButton } from '@/components/ui/MenuItems'
import { useCoverNativeViews } from '@/lib/nativeViewCover'
import { panelDropTargetClass } from '@/components/ui/panelDrop'

const SEARCH_DEBOUNCE_MS = 250

const UNDO_TIMEOUT_MS = 10000

type CreateKind = 'note' | 'folder'

interface ContextMenuState {
  x: number
  y: number
  node: FileNode | null
}

function dirname(path: string): string {
  const idx = path.lastIndexOf('/')
  return idx <= 0 ? '/' : path.slice(0, idx)
}

function noteDisplayName(name: string): string {
  return name.endsWith('.md') ? name.slice(0, -3) : name
}

// -1 for the root itself, so a new item created directly in it lands at
// depth 0 (a Book) via depthOf(directory) + 1.
function depthOf(path: string, root: string): number {
  if (path === root) return -1
  return path.slice(root.length + 1).split('/').length - 1
}

function folderLabel(depth: number): string {
  return depth === 0 ? 'Book' : depth === 1 ? 'Chapter' : 'Folder'
}

function ContextMenuButton({ children, danger = false, onClick }: {
  children: ReactNode
  danger?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        'w-full rounded-sm px-2 py-1.5 text-left text-xs transition-colors',
        danger
          ? 'text-red-300 hover:bg-red-500/15 hover:text-red-200'
          : 'text-fg-muted hover:bg-white/5 hover:text-fg',
      ].join(' ')}
    >
      {children}
    </button>
  )
}

function ContextMenuDivider() {
  return <div className="my-1 h-px bg-border" />
}

function SearchIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M11 11L14.5 14.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

function relativeDir(path: string, root: string): string {
  const dir = dirname(path)
  return dir === root ? '' : dir.slice(root.length + 1)
}

function NotesSearchResults({
  results,
  searching,
  query,
  root,
  activeNotePath,
  onOpen,
}: {
  results: NotesSearchResult[]
  searching: boolean
  query: string
  root: string
  activeNotePath: string | null
  onOpen: (result: NotesSearchResult) => void
}) {
  if (results.length === 0) {
    return (
      <p className="px-3 py-2 text-xs text-fg-subtle">
        {searching ? 'Searching…' : `No notes match "${query}"`}
      </p>
    )
  }
  return (
    <ul>
      {results.map((result) => (
        <li key={result.path}>
          <button
            type="button"
            onClick={() => onOpen(result)}
            className={`flex w-full flex-col items-start gap-0.5 rounded-sm px-3 py-1 text-left hover:bg-white/5 ${
              activeNotePath === result.path ? 'bg-accent/20' : ''
            }`}
          >
            <span className="flex w-full min-w-0 items-center gap-1">
              <DiaryPageIcon />
              <span className="truncate text-sm text-fg">{noteDisplayName(result.name)}</span>
            </span>
            {relativeDir(result.path, root) && (
              <span className="truncate pl-4 text-[0.65rem] text-fg-subtle">
                {relativeDir(result.path, root)}
              </span>
            )}
            {result.snippet && (
              <span className="truncate pl-4 text-[0.65rem] text-fg-subtle">{result.snippet}</span>
            )}
          </button>
        </li>
      ))}
    </ul>
  )
}

export function NotesPanel() {
  const root = useNotesStore((s) => s.root)
  const syncVersion = useNotesStore((s) => s.syncVersion)
  const loadRoot = useNotesStore((s) => s.loadRoot)
  const { openTab, activeTabPath } = useEditorStore()

  const [childrenByDir, setChildrenByDir] = useState<Record<string, FileNode[]>>({})
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(new Set())
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const areaRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const revealSearch = useCallback(() => flushSync(() => setSearchOpen(true)), [])
  useTypeToSearch(areaRef, searchInputRef, revealSearch)
  const [searchResults, setSearchResults] = useState<NotesSearchResult[]>([])
  const [searching, setSearching] = useState(false)
  const [menu, setMenu] = useState<ContextMenuState | null>(null)
  useCoverNativeViews(!!menu)
  const menuRef = useRef<HTMLDivElement>(null)
  const [prompt, setPrompt] = useState<NotesPromptState | null>(null)
  const [promptError, setPromptError] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<FileNode | null>(null)
  const [dragOverPath, setDragOverPath] = useState<string | null>(null)
  const [undoMove, setUndoMove] = useState<{ from: string; to: string } | null>(null)
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const expandedPathsRef = useRef(expandedPaths)
  const sort = useNotesSettingsStore((s) => s.sort)
  const setSort = useNotesSettingsStore((s) => s.setSort)
  const manualOrder = useNotesSettingsStore((s) => s.order)
  const [draggingNode, setDraggingNode] = useState<FileNode | null>(null)
  const [dropMarker, setDropMarker] = useState<NotesReorder['dropMarker']>(null)

  // Manual order is keyed by paths relative to the notes root (it syncs, and
  // the root's absolute path differs per machine).
  const relPath = useCallback((path: string) => (!root || path === root ? '' : path.slice(root.length + 1)), [root])

  const sortNodes = useCallback(
    (dirPath: string, nodes: FileNode[]) => sortNotes(nodes, sort, manualOrder[relPath(dirPath)]),
    [sort, manualOrder, relPath],
  )

  useEffect(() => {
    const clear = () => {
      setDragOverPath(null)
      setDraggingNode(null)
      setDropMarker(null)
    }
    window.addEventListener('dragend', clear)
    window.addEventListener('drop', clear)
    return () => {
      window.removeEventListener('dragend', clear)
      window.removeEventListener('drop', clear)
    }
  }, [])

  useEffect(() => () => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current)
  }, [])

  useEffect(() => { expandedPathsRef.current = expandedPaths }, [expandedPaths])

  // Searches note titles and content across the whole library (not just
  // expanded/loaded folders), unlike the tree view — mirrors the Todo
  // board's inline search, but backed by an IPC walk since notes live on
  // disk rather than in a preloaded store.
  useEffect(() => {
    const query = searchQuery.trim()
    if (!query) {
      setSearchResults([])
      setSearching(false)
      return
    }
    setSearching(true)
    let cancelled = false
    const timer = setTimeout(async () => {
      const results = await window.api.notesSearch(query)
      if (!cancelled) {
        setSearchResults(results)
        setSearching(false)
      }
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [searchQuery])

  const refreshDir = useCallback(async (dirPath: string) => {
    const nodes = await window.api.notesReadDir(dirPath)
    setChildrenByDir((current) => ({ ...current, [dirPath]: nodes }))
  }, [])

  useEffect(() => {
    loadRoot()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (root) void refreshDir(root)
  }, [root, refreshDir, syncVersion])

  useEffect(() => {
    if (!root) return
    return window.api.onNotesChanged(() => {
      void refreshDir(root)
      for (const path of expandedPathsRef.current) void refreshDir(path)
    })
  }, [root, refreshDir])

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null)
    }
    window.addEventListener('click', close)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [menu])

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return
    const rect = menuRef.current.getBoundingClientRect()
    const clamped = clampToViewport(menu.x, menu.y, rect.width, rect.height)
    menuRef.current.style.left = `${clamped.x}px`
    menuRef.current.style.top = `${clamped.y}px`
  }, [menu])

  // "/" opens (if needed) and jumps into the search box without needing to
  // click first, matching the convention used by the Todo board's search.
  // Guarded so it doesn't hijack a literal "/" typed into the rename/create
  // inline input.
  function handleContainerKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== '/') return
    const active = document.activeElement
    const isTyping = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement
    if (isTyping) return
    event.preventDefault()
    setSearchOpen(true)
  }

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus()
  }, [searchOpen])

  function toggleSearch() {
    setSearchOpen((open) => {
      if (open) setSearchQuery('')
      return !open
    })
  }

  async function openSearchResult(result: NotesSearchResult) {
    await openNote({ path: result.path, name: result.name, isDirectory: false })
  }

  function openContextMenu(event: MouseEvent, node: FileNode | null) {
    event.preventDefault()
    event.stopPropagation()
    setMenu({ x: event.clientX, y: event.clientY, node })
  }

  async function toggleDir(node: FileNode) {
    if (expandedPaths.has(node.path)) {
      setExpandedPaths((current) => {
        const next = new Set(current)
        next.delete(node.path)
        return next
      })
    } else {
      if (!childrenByDir[node.path]) await refreshDir(node.path)
      setExpandedPaths((current) => new Set(current).add(node.path))
    }
  }

  async function openNote(node: FileNode) {
    setMenu(null)
    const content = await window.api.readFile(node.path)
    const tab = { path: node.path, content, dirty: false }
    openTab(tab)
  }

  function targetDirectory(node: FileNode | null): string | null {
    if (!root) return null
    if (!node) return root
    return node.isDirectory ? node.path : dirname(node.path)
  }

  async function startCreate(kind: CreateKind, node: FileNode | null) {
    const directory = targetDirectory(node)
    if (!directory || !root) return
    if (node?.isDirectory && !expandedPaths.has(node.path)) await toggleDir(node)
    setMenu(null)
    setPromptError(null)
    const label = kind === 'note' ? 'Note' : folderLabel(depthOf(directory, root) + 1)
    setPrompt({ kind, value: '', directory, node: null, label })
  }

  function startRename(node: FileNode) {
    if (!root) return
    setMenu(null)
    setPromptError(null)
    setPrompt({
      kind: 'rename',
      value: node.isDirectory ? node.name : noteDisplayName(node.name),
      directory: dirname(node.path),
      node,
      label: node.isDirectory ? folderLabel(depthOf(node.path, root)) : 'Note',
    })
  }

  function openMarkdownPreview(node: FileNode) {
    setMenu(null)
    openTab({ path: buildMarkdownPreviewPath(node.path), content: '', dirty: false })
  }

  async function commitPrompt() {
    if (!prompt) return
    const name = prompt.value.trim()
    if (!name) {
      setPrompt(null)
      return
    }

    try {
      if (prompt.kind === 'note') {
        const result = await window.api.notesCreateNote(prompt.directory, name)
        await refreshDir(prompt.directory)
        openTab({ path: result.path, content: '', dirty: false })
      } else if (prompt.kind === 'folder') {
        await window.api.notesCreateFolder(prompt.directory, name)
        await refreshDir(prompt.directory)
      } else if (prompt.node) {
        const isNote = !prompt.node.isDirectory
        const result = await window.api.notesRenameEntry(prompt.node.path, name, isNote)
        useNotesSettingsStore.getState().renameInOrder(relPath(prompt.node.path), relPath(result.path))
        await refreshDir(dirname(prompt.node.path))
      }
      setPrompt(null)
      setPromptError(null)
      notifySettingChanged()
    } catch (e) {
      setPromptError(e instanceof Error ? e.message : 'That name is not available')
    }
  }

  function setPromptValue(value: string) {
    setPrompt((current) => (current ? { ...current, value } : current))
    setPromptError(null)
  }

  function cancelPrompt() {
    setPrompt(null)
    setPromptError(null)
  }

  function requestTrashNode(node: FileNode) {
    setMenu(null)
    setDeleteTarget(node)
  }

  async function trashNode(node: FileNode) {
    await window.api.trashPath(node.path)
    useEditorStore.getState().markTabsMissingForDeletedPath(node.path)
    await refreshDir(dirname(node.path))
    setDeleteTarget(null)
    notifySettingChanged()
  }

  // Resolves to whether the move happened.
  async function moveNode(sourcePath: string, targetDir: string): Promise<boolean> {
    if (!root) return false
    if (sourcePath === targetDir || targetDir.startsWith(sourcePath + '/')) return false
    const sourceParent = dirname(sourcePath)
    if (sourceParent === targetDir) return false
    const destPath = `${targetDir}/${sourcePath.split('/').pop()}`
    if (await window.api.pathExists(destPath)) return false
    await window.api.renamePath(sourcePath, destPath)
    useNotesSettingsStore.getState().renameInOrder(relPath(sourcePath), relPath(destPath))
    await refreshDir(sourceParent)
    await refreshDir(targetDir)
    armUndo(sourcePath, destPath)
    notifySettingChanged()
    return true
  }

  // Manual sort: drops `source` before/after `target`, moving it into
  // target's folder first if it came from another one.
  async function placeNode(source: FileNode, target: FileNode, placement: DropPlacement) {
    const targetDir = dirname(target.path)
    const shown = sortNotes(childrenByDir[targetDir] ?? [], 'manual', manualOrder[relPath(targetDir)]).map((n) => n.name)
    if (dirname(source.path) !== targetDir && !(await moveNode(source.path, targetDir))) return
    useNotesSettingsStore.getState().setFolderOrder(relPath(targetDir), placeName(shown, source.name, target.name, placement))
  }

  const reorder: NotesReorder | null =
    sort === 'manual' ? { draggingNode, setDraggingNode, dropMarker, setDropMarker, onPlaceNode: placeNode } : null

  function armUndo(from: string, to: string) {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current)
    setUndoMove({ from, to })
    undoTimerRef.current = setTimeout(() => setUndoMove(null), UNDO_TIMEOUT_MS)
  }

  async function undoMoveNode() {
    if (!undoMove) return
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current)
    const { from, to } = undoMove
    setUndoMove(null)
    await window.api.renamePath(to, from)
    useNotesSettingsStore.getState().renameInOrder(relPath(to), relPath(from))
    await refreshDir(dirname(from))
    await refreshDir(dirname(to))
    notifySettingChanged()
  }

  return (
    <div
      ref={areaRef}
      className="relative h-full flex flex-col bg-sidebar border-r border-border overflow-hidden"
      tabIndex={-1}
      onContextMenu={(e) => openContextMenu(e, null)}
      onKeyDown={handleContainerKeyDown}
    >
      {undoMove && (
        <UndoToast
          message={`Moved "${noteDisplayName(undoMove.from.split('/').pop() ?? '')}"`}
          onUndo={undoMoveNode}
        />
      )}
      <div className="h-9 px-3 border-b border-border shrink-0 flex items-center justify-between">
        <span className="text-xs font-semibold text-fg-muted uppercase tracking-wider">Notes</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-pressed={searchOpen}
            aria-label="Search Notes"
            onClick={toggleSearch}
            className={`w-5 h-5 rounded-sm flex items-center justify-center hover:bg-white/10 ${
              searchOpen ? 'text-fg bg-white/10' : 'text-fg-muted hover:text-fg'
            }`}
          >
            <SearchIcon />
          </button>
          <button
            type="button"
            aria-label="New Note"
            onClick={() => startCreate('note', null)}
            className="w-5 h-5 rounded-sm flex items-center justify-center text-fg-muted hover:text-fg hover:bg-white/10"
          >
            +
          </button>
        </div>
      </div>

      {searchOpen && (
        <div className="px-3 py-2 border-b border-border shrink-0">
          <div className="relative">
            <input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Press / to search"
              aria-label="Search notes"
              className="w-full h-7 rounded-sm border border-border bg-bg pl-2 pr-6 text-xs text-fg placeholder:text-fg-subtle focus:outline-hidden focus:ring-1 focus:ring-accent/70"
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
        </div>
      )}

      <div
        className={`flex-1 overflow-y-auto py-1 ${root && dragOverPath === root ? panelDropTargetClass : ''}`}
        onDragOver={(event) => {
          if (!root) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          if (dragOverPath !== root) setDragOverPath(root)
        }}
        onDrop={(event) => {
          event.preventDefault()
          setDragOverPath(null)
          const sourcePath = event.dataTransfer.getData('text/plain')
          if (sourcePath && root) moveNode(sourcePath, root)
        }}
      >
        {searchQuery.trim() ? (
          root && (
            <NotesSearchResults
              results={searchResults}
              searching={searching}
              query={searchQuery.trim()}
              root={root}
              activeNotePath={activeTabPath}
              onOpen={openSearchResult}
            />
          )
        ) : (
          root && (
            <NotesTree
              nodes={childrenByDir[root] ?? []}
              directoryPath={root}
              expandedPaths={expandedPaths}
              childrenByDir={childrenByDir}
              activeNotePath={activeTabPath}
              onToggle={toggleDir}
              onOpenNote={openNote}
              onContextMenu={openContextMenu}
              prompt={prompt}
              setPromptValue={setPromptValue}
              commitPrompt={commitPrompt}
              cancelPrompt={cancelPrompt}
              dragOverPath={dragOverPath}
              setDragOverPath={setDragOverPath}
              onMoveNode={moveNode}
              sortNodes={sortNodes}
              reorder={reorder}
            />
          )
        )}
        {promptError && <p className="px-3 pt-1 text-xs text-red-400">{promptError}</p>}
      </div>

      {menu && createPortal(
        <div
          ref={menuRef}
          className="fixed z-[200] w-44 rounded-sm border border-border bg-popover p-1 shadow-2xl shadow-black/50"
          style={{ left: menu.x, top: menu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          {menu.node && !menu.node.isDirectory && (
            <ContextMenuButton onClick={() => openNote(menu.node!)}>Open</ContextMenuButton>
          )}
          {menu.node && !menu.node.isDirectory && (
            <ContextMenuButton onClick={() => openMarkdownPreview(menu.node!)}>
              View in Markdown Viewer
            </ContextMenuButton>
          )}
          <ContextMenuButton onClick={() => startCreate('note', menu.node)}>New Note</ContextMenuButton>
          <ContextMenuButton onClick={() => startCreate('folder', menu.node)}>
            New {root ? folderLabel(depthOf(targetDirectory(menu.node) ?? root, root) + 1) : 'Folder'}
          </ContextMenuButton>
          {menu.node && (
            <>
              <ContextMenuDivider />
              <ContextMenuButton onClick={() => startRename(menu.node!)}>Rename</ContextMenuButton>
              <ContextMenuDivider />
              <ContextMenuButton danger onClick={() => requestTrashNode(menu.node!)}>
                Move to Trash
              </ContextMenuButton>
            </>
          )}
          <ContextMenuDivider />
          <SubMenuButton label="Sort by">
            {NOTES_SORT_MODES.map(({ mode, title }) => (
              <CheckableMenuButton
                key={mode}
                checked={sort === mode}
                onClick={() => {
                  setSort(mode)
                  setMenu(null)
                }}
              >
                {title}
              </CheckableMenuButton>
            ))}
          </SubMenuButton>
        </div>,
        document.body
      )}

      {deleteTarget && (
        <Modal onClose={() => setDeleteTarget(null)}>
          <h2 className="text-sm font-semibold text-fg mb-1">Move to Trash</h2>
          <p className="text-sm text-fg-muted mb-5">
            Move the {root ? (deleteTarget.isDirectory ? folderLabel(depthOf(deleteTarget.path, root)) : 'Note').toLowerCase() : ''}{' '}
            <span className="font-mono text-fg break-all">
              {deleteTarget.isDirectory ? deleteTarget.name : noteDisplayName(deleteTarget.name)}
            </span>{' '}
            to the Trash?
          </p>
          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              className="px-4 py-1.5 text-sm rounded-lg border border-border text-fg-muted hover:text-fg hover:border-fg-muted transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => trashNode(deleteTarget)}
              className="px-4 py-1.5 text-sm rounded-lg bg-red-600/80 hover:bg-red-600 text-white font-semibold transition-colors"
            >
              Move to Trash
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
