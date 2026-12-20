import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent, ReactNode } from 'react'
import type { FileNode } from '@/types/index'
import { useFileStore } from '@/stores/fileStore'
import { useEditorStore } from '@/stores/editorStore'
import { useSidebarUiStore } from '@/stores/sidebarUiStore'
import { isGitDiffTab, parseGitDiffPath, isGitCommitDiffTab, parseGitCommitDiffPath } from '@/components/Git/paths'
import { buildMarkdownPreviewPath } from '@/components/Viewer/paths'
import { openFile } from '@/lib/openFile'
import { isImageFile, isMarkdownFile, isSvgFile } from '@/lib/fileKinds'
import { FileTree, type TreePromptState } from './FileTree'
import { ConfirmTrashModal } from '@/components/ui/ConfirmTrashModal'
import { clampToViewport } from '@/components/ui/clampToViewport'
import { buildTerminalPath } from '@/components/Settings/paths'
import { pendingTerminalCommands } from '@/lib/pendingTerminalCommands'
import { UndoToast } from '@/components/ui/UndoToast'
import { copyToClipboard, pasteInto, dropExternalFiles } from '@/lib/fileClipboardActions'
import { findNodeByPath, isExternalFileDrag, readDraggedTreePaths } from './treeUtils'
import { EMPTY_SELECTION, isMultiSelected, pruneNested } from '@/lib/multiSelect'
import { useCoverNativeViews } from '@/lib/nativeViewCover'
import { panelDropTargetClass } from '@/components/ui/panelDrop'
import { HideSubmenu } from './HideSubmenu'
import { selectRules, useTreeHidingStore } from '@/stores/treeHidingStore'
import { ruleCount } from '@/lib/treeHiding'

const UNDO_TIMEOUT_MS = 10000

type CreateKind = 'file' | 'directory'

interface ContextMenuState {
  x: number
  y: number
  node: FileNode | null
  // Set when the right-clicked row is part of a 2+ multi-selection: the menu
  // then acts on all of these paths.
  paths?: string[]
}

function dirname(path: string): string {
  const idx = path.lastIndexOf('/')
  return idx <= 0 ? '/' : path.slice(0, idx)
}

function joinPath(dir: string, name: string): string {
  return `${dir.replace(/\/$/, '')}/${name}`
}

function shellQuote(path: string): string {
  return `'${path.replace(/'/g, `'\\''`)}'`
}

// Collects a path's ancestor directories (shallowest first, stopping at
// projectRoot) and expands each in turn — a directory's children aren't
// fetched until expandDir runs for it, so a deep target needs every level
// expanded in order before its own tree node exists to expand further.
async function expandAncestors(
  path: string,
  projectRoot: string,
  expandDir: (dir: string) => Promise<void>
): Promise<void> {
  const ancestors: string[] = []
  let dir = path
  while (true) {
    const lastSlash = dir.lastIndexOf('/')
    if (lastSlash < 0) break
    dir = dir.slice(0, lastSlash)
    if (dir.length <= projectRoot.length) break
    ancestors.unshift(dir)
  }
  for (const ancestor of ancestors) {
    await expandDir(ancestor)
  }
}

function copyText(text: string): void {
  navigator.clipboard?.writeText(text).catch(() => {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    document.execCommand('copy')
    textarea.remove()
  })
}

export function Sidebar() {
  const { projectRoot, tree, refreshTree, expandDir, collapseAll, selectedPath } = useFileStore()
  const treeSelection = useFileStore((s) => s.treeSelection)
  const setTreeSelection = useFileStore((s) => s.setTreeSelection)
  const { openTab, activeTabPath } = useEditorStore()
  const [menu, setMenu] = useState<ContextMenuState | null>(null)
  useCoverNativeViews(!!menu)
  const [canPaste, setCanPaste] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const [prompt, setPrompt] = useState<TreePromptState | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<FileNode | null>(null)
  const [multiDeletePaths, setMultiDeletePaths] = useState<string[] | null>(null)
  const [dragOverPath, setDragOverPath] = useState<string | null>(null)
  const [undoMove, setUndoMove] = useState<{ from: string; to: string } | null>(null)
  const hideRules = useTreeHidingStore((s) => selectRules(s.byRepo, projectRoot))
  const hiddenRuleCount = ruleCount(hideRules)
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const clear = () => setDragOverPath(null)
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

  useEffect(() => {
    if (!projectRoot || !activeTabPath) return

    // isGitDiffTab/isGitCommitDiffTab both carry a repo-*relative* path
    // (what git status/git show hand back) — needs the diff tab's own
    // repoRoot re-joined before it's a real absolute path this tree deals in.
    const realPath = isGitDiffTab(activeTabPath)
      ? `${parseGitDiffPath(activeTabPath).repoRoot}/${parseGitDiffPath(activeTabPath).path}`
      : isGitCommitDiffTab(activeTabPath)
        ? `${parseGitCommitDiffPath(activeTabPath).repoRoot}/${parseGitCommitDiffPath(activeTabPath).path}`
        : activeTabPath.includes('://')
          ? null
          : activeTabPath

    if (!realPath || !realPath.startsWith(projectRoot + '/')) return

    let cancelled = false
    ;(async () => {
      await expandAncestors(realPath, projectRoot, (dir) => {
        if (cancelled) return Promise.resolve()
        return expandDir(dir)
      })
    })()

    return () => { cancelled = true }
  }, [activeTabPath, projectRoot])

  const pendingCreate = useSidebarUiStore((s) => s.pendingCreate)

  useEffect(() => {
    if (!pendingCreate || !projectRoot) return
    useSidebarUiStore.getState().clearPendingCreate()
    startCreate(pendingCreate, null)
  }, [pendingCreate, projectRoot])

  const revealRequest = useSidebarUiStore((s) => s.revealRequest)

  useEffect(() => {
    if (!revealRequest || !projectRoot) return
    if (!revealRequest.path.startsWith(projectRoot + '/')) return

    let cancelled = false
    ;(async () => {
      await expandAncestors(revealRequest.path, projectRoot, (dir) => {
        if (cancelled) return Promise.resolve()
        return expandDir(dir)
      })
      if (cancelled) return
      if (revealRequest.expandTarget) await expandDir(revealRequest.path)
      if (cancelled) return
      useFileStore.getState().setRevealedPath(revealRequest.path)
      useSidebarUiStore.getState().clearRevealRequest()
      // Wait a frame so the newly-expanded nodes have actually committed to
      // the DOM before we try to scroll to one of them.
      requestAnimationFrame(() => {
        document
          .getElementById(`file-tree-node:${revealRequest.path}`)
          ?.scrollIntoView({ block: 'center' })
      })
    })()

    return () => { cancelled = true }
  }, [revealRequest, projectRoot])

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

  // The menu's real height depends on which items it shows (file vs
  // directory, has-parent vs root), so a hardcoded size estimate at the
  // click site can under-guess it and let the menu overhang the window.
  // Measure the actual rendered element and clamp for real, before paint.
  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return
    const rect = menuRef.current.getBoundingClientRect()
    const clamped = clampToViewport(menu.x, menu.y, rect.width, rect.height)
    menuRef.current.style.left = `${clamped.x}px`
    menuRef.current.style.top = `${clamped.y}px`
  }, [menu])

  function targetDirectory(node: FileNode | null): string | null {
    if (!projectRoot) return null
    if (!node) return projectRoot
    return node.isDirectory ? node.path : dirname(node.path)
  }

  function openContextMenu(event: MouseEvent, node: FileNode | null) {
    event.preventDefault()
    event.stopPropagation()
    const multi = !!node && isMultiSelected(treeSelection, node.path)
    if (!multi) setTreeSelection(EMPTY_SELECTION)
    setMenu({ x: event.clientX, y: event.clientY, node, paths: multi ? treeSelection.paths : undefined })
    setCanPaste(false)
    window.api.readClipboardFiles().then((clip) => setCanPaste(!!clip && clip.paths.length > 0))
  }

  async function startCreate(kind: CreateKind, node: FileNode | null) {
    const directory = targetDirectory(node)
    if (!directory) return
    if (node?.isDirectory) await expandDir(node.path)
    setMenu(null)
    setPrompt({
      kind,
      value: '',
      directory,
      node: null,
    })
  }

  function startRename(node: FileNode) {
    setMenu(null)
    setPrompt({
      kind: 'rename',
      value: node.name,
      directory: dirname(node.path),
      node,
    })
  }

  // `source`: Open / Edit asks for the editable text (an SVG's XML); a raster
  // image has none, so it still lands in the image viewer either way.
  async function openFromMenu(node: FileNode, source: boolean) {
    if (node.isDirectory) return
    setMenu(null)
    await openFile(node.path, { source })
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

    const path = joinPath(prompt.directory, name)
    if (prompt.kind === 'file') {
      await window.api.writeFile(path, '')
      await refreshTree()
      const content = await window.api.readFile(path)
      openTab({ path, content, dirty: false })
    } else if (prompt.kind === 'directory') {
      await window.api.mkdir(path)
      await refreshTree()
    } else if (prompt.node && path !== prompt.node.path) {
      await window.api.renamePath(prompt.node.path, path)
      await refreshTree()
    }

    setPrompt(null)
  }

  function setPromptValue(value: string) {
    setPrompt((current) => current ? { ...current, value } : current)
  }

  function cancelPrompt() {
    setPrompt(null)
  }

  function requestTrashNode(node: FileNode) {
    setMenu(null)
    setDeleteTarget(node)
  }

  function runScript(node: FileNode) {
    setMenu(null)
    const id = Date.now().toString(36)
    pendingTerminalCommands.set(id, `bash ${shellQuote(node.path)}\n`)
    openTab({ path: buildTerminalPath(id), content: '', dirty: false })
  }

  async function trashNode(node: FileNode) {
    await window.api.trashPath(node.path)
    useEditorStore.getState().markTabsMissingForDeletedPath(node.path)
    await refreshTree()
    setDeleteTarget(null)
  }

  async function trashPaths(paths: string[]) {
    setMultiDeletePaths(null)
    for (const path of pruneNested(paths)) {
      try {
        await window.api.trashPath(path)
        useEditorStore.getState().markTabsMissingForDeletedPath(path)
      } catch (error) {
        console.error('Move to Trash failed', path, error)
      }
    }
    setTreeSelection(EMPTY_SELECTION)
    await refreshTree()
  }

  async function moveNodes(sourcePaths: string[], targetDir: string) {
    if (!projectRoot) return
    const moved: { from: string; to: string }[] = []
    for (const sourcePath of pruneNested(sourcePaths)) {
      if (sourcePath === targetDir || targetDir.startsWith(sourcePath + '/')) continue
      if (dirname(sourcePath) === targetDir) continue
      const destPath = joinPath(targetDir, sourcePath.split('/').pop()!)
      if (await window.api.pathExists(destPath)) continue
      await window.api.renamePath(sourcePath, destPath)
      moved.push({ from: sourcePath, to: destPath })
    }
    if (moved.length === 0) return
    if (sourcePaths.length > 1) setTreeSelection(EMPTY_SELECTION)
    await refreshTree()
    // The undo toast only knows how to reverse a single move.
    if (moved.length === 1) armUndo(moved[0].from, moved[0].to)
  }

  async function copyNode(node: FileNode | string[], mode: 'copy' | 'cut') {
    setMenu(null)
    try {
      await copyToClipboard(Array.isArray(node) ? node : node.path, mode)
    } catch (error) {
      console.error('Copy to clipboard failed', error)
    }
  }

  async function finishPaste(targetDir: string, moved: { from: string; to: string }[]) {
    await refreshTree()
    if (targetDir !== projectRoot) await expandDir(targetDir)
    if (moved.length === 1) armUndo(moved[0].from, moved[0].to)
  }

  async function pasteNode(node: FileNode | null) {
    setMenu(null)
    const targetDir = targetDirectory(node)
    if (!targetDir) return
    try {
      const result = await pasteInto(targetDir)
      if (result) await finishPaste(targetDir, result.moved)
    } catch (error) {
      console.error('Paste failed', error)
      await refreshTree()
    }
  }

  async function dropExternal(files: File[], targetDir: string) {
    try {
      await dropExternalFiles(files, targetDir)
    } catch (error) {
      console.error('Drop failed', error)
    }
    await finishPaste(targetDir, [])
  }

  function handleTreeKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLInputElement) return
    if (event.key === 'Escape' && treeSelection.paths.length > 1) {
      setTreeSelection(EMPTY_SELECTION)
      return
    }
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
    const selected = selectedPath ? findNodeByPath(tree, selectedPath) : null
    const multi = treeSelection.paths.length > 1 ? treeSelection.paths : null
    const key = event.key.toLowerCase()
    if ((key === 'c' || key === 'x') && (multi || selected)) {
      event.preventDefault()
      void copyNode(multi ?? selected!, key === 'c' ? 'copy' : 'cut')
    } else if (key === 'v') {
      event.preventDefault()
      void pasteNode(selected)
    }
  }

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
    await refreshTree()
  }

  return (
    <div
      className="relative h-full flex flex-col bg-sidebar border-r border-border overflow-hidden"
      onContextMenu={(event) => openContextMenu(event, null)}
    >
      {undoMove && (
        <UndoToast
          message={`Moved "${undoMove.from.split('/').pop()}"`}
          onUndo={undoMoveNode}
        />
      )}
      {projectRoot ? (
        <>
          <div className="h-9 px-3 flex items-center justify-between border-b border-border shrink-0">
            <span className="text-xs font-semibold text-fg-muted uppercase tracking-wider truncate">
              Site Tree
            </span>
            {hiddenRuleCount > 0 && (
              <button
                type="button"
                title={hideRules.showHidden ? 'Hide hidden items' : 'Show hidden items'}
                aria-label={hideRules.showHidden ? 'Hide hidden items' : 'Show hidden items'}
                aria-pressed={hideRules.showHidden}
                onClick={() => useTreeHidingStore.getState().setToggle(projectRoot, 'showHidden', !hideRules.showHidden)}
                className={[
                  'flex items-center rounded-sm px-1.5 h-5 transition-colors',
                  hideRules.showHidden ? 'bg-accent/15 text-accent' : 'text-fg-subtle hover:text-fg hover:bg-white/5',
                ].join(' ')}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  {hideRules.showHidden
                    ? <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>
                    : <path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.1 6.1C3.6 7.8 2 12 2 12s4 7 10 7a9.6 9.6 0 0 0 4.3-1" />}
                </svg>
              </button>
            )}
          </div>

          <div
            className={`flex-1 overflow-y-auto py-1 outline-hidden ${dragOverPath === projectRoot ? panelDropTargetClass : ''}`}
            // Focusable so a click on empty space still routes Cmd+V here;
            // with no row selected the paste lands in the project root.
            tabIndex={-1}
            onMouseDown={(event) => {
              if ((event.target as HTMLElement).closest('button, input')) return
              useFileStore.setState({ selectedPath: null, treeSelection: EMPTY_SELECTION })
              event.currentTarget.focus()
            }}
            onKeyDown={handleTreeKeyDown}
            onDragOver={(event) => {
              event.preventDefault()
              event.dataTransfer.dropEffect = isExternalFileDrag(event.dataTransfer) ? 'copy' : 'move'
              if (dragOverPath !== projectRoot) setDragOverPath(projectRoot)
            }}
            onDrop={(event) => {
              event.preventDefault()
              setDragOverPath(null)
              if (isExternalFileDrag(event.dataTransfer)) {
                const files = Array.from(event.dataTransfer.files)
                if (files.length > 0) void dropExternal(files, projectRoot)
                return
              }
              const sourcePaths = readDraggedTreePaths(event.dataTransfer)
              if (sourcePaths.length > 0) void moveNodes(sourcePaths, projectRoot)
            }}
          >
            <FileTree
              nodes={tree}
              directoryPath={projectRoot}
              onContextMenu={openContextMenu}
              menuPath={menu?.node?.path ?? null}
              prompt={prompt}
              setPromptValue={setPromptValue}
              commitPrompt={commitPrompt}
              cancelPrompt={cancelPrompt}
              dragOverPath={dragOverPath}
              setDragOverPath={setDragOverPath}
              onMoveNodes={moveNodes}
              onDropExternal={dropExternal}
            />
          </div>

          {menu && createPortal(
            <div
              ref={menuRef}
              className="fixed z-[200] w-44 rounded-sm border border-border bg-popover p-1 shadow-2xl shadow-black/50"
              style={{ left: menu.x, top: menu.y }}
              onClick={(event) => event.stopPropagation()}
            >
              {menu.paths ? (
                <>
                  <ContextMenuButton onClick={() => copyNode(menu.paths!, 'cut')}>
                    Cut
                  </ContextMenuButton>
                  <ContextMenuButton onClick={() => copyNode(menu.paths!, 'copy')}>
                    Copy
                  </ContextMenuButton>
                  <ContextMenuButton onClick={() => {
                    copyText(menu.paths!.join('\n'))
                    setMenu(null)
                  }}>
                    Copy Paths
                  </ContextMenuButton>
                  <ContextMenuDivider />
                  <ContextMenuButton danger onClick={() => {
                    setMultiDeletePaths(menu.paths!)
                    setMenu(null)
                  }}>
                    Move {menu.paths.length} Items to Trash
                  </ContextMenuButton>
                </>
              ) : (
                <>
                  {menu.node && !menu.node.isDirectory && isImageFile(menu.node.name) && (
                    <ContextMenuButton onClick={() => void openFromMenu(menu.node!, false)}>
                      {isSvgFile(menu.node.name) ? 'View in SVG Viewer' : 'View in Image Viewer'}
                    </ContextMenuButton>
                  )}
                  {menu.node && !menu.node.isDirectory && (
                    <ContextMenuButton onClick={() => void openFromMenu(menu.node!, true)}>
                      Open / Edit
                    </ContextMenuButton>
                  )}
                  {menu.node && !menu.node.isDirectory && isMarkdownFile(menu.node.name) && (
                    <ContextMenuButton onClick={() => openMarkdownPreview(menu.node!)}>
                      View in Markdown Viewer
                    </ContextMenuButton>
                  )}
                  {menu.node && !menu.node.isDirectory && menu.node.name.endsWith('.sh') && (
                    <ContextMenuButton onClick={() => runScript(menu.node!)}>
                      Run
                    </ContextMenuButton>
                  )}
                  <ContextMenuButton onClick={() => startCreate('file', menu.node)}>
                    Create File
                  </ContextMenuButton>
                  <ContextMenuButton onClick={() => startCreate('directory', menu.node)}>
                    Create Directory
                  </ContextMenuButton>
                  <ContextMenuDivider />
                  {menu.node && (
                    <>
                      <ContextMenuButton onClick={() => copyNode(menu.node!, 'cut')}>
                        Cut
                      </ContextMenuButton>
                      <ContextMenuButton onClick={() => copyNode(menu.node!, 'copy')}>
                        Copy
                      </ContextMenuButton>
                    </>
                  )}
                  <ContextMenuButton disabled={!canPaste} onClick={() => pasteNode(menu.node)}>
                    Paste
                  </ContextMenuButton>
                  <ContextMenuDivider />
                  <ContextMenuButton onClick={() => {
                    collapseAll()
                    setMenu(null)
                  }}>
                    Collapse All
                  </ContextMenuButton>
                  {!menu.node && (
                    <>
                      <ContextMenuDivider />
                      <HideSubmenu root={projectRoot} node={null} onDone={() => setMenu(null)} />
                    </>
                  )}
                  {menu.node && (
                    <>
                      <ContextMenuDivider />
                      <ContextMenuButton onClick={() => startRename(menu.node!)}>
                        Rename
                      </ContextMenuButton>
                      <ContextMenuButton onClick={() => {
                        copyText(menu.node!.path)
                        setMenu(null)
                      }}>
                        Copy Path
                      </ContextMenuButton>
                      <ContextMenuButton onClick={() => {
                        window.api.revealInFinder(menu.node!.path)
                        setMenu(null)
                      }}>
                        Reveal in Finder
                      </ContextMenuButton>
                      <ContextMenuDivider />
                      <HideSubmenu root={projectRoot} node={menu.node} onDone={() => setMenu(null)} />
                      <ContextMenuDivider />
                      <ContextMenuButton danger onClick={() => requestTrashNode(menu.node!)}>
                        Move to Trash
                      </ContextMenuButton>
                    </>
                  )}
                </>
              )}
            </div>,
            document.body
          )}

          {deleteTarget && (
            <ConfirmTrashModal
              name={deleteTarget.name}
              onCancel={() => setDeleteTarget(null)}
              onConfirm={() => trashNode(deleteTarget)}
            />
          )}

          {multiDeletePaths && (
            <ConfirmTrashModal
              name={`${multiDeletePaths.length} items`}
              onCancel={() => setMultiDeletePaths(null)}
              onConfirm={() => void trashPaths(multiDeletePaths)}
            />
          )}
        </>
      ) : null}
    </div>
  )
}

function ContextMenuButton({ children, danger = false, disabled = false, onClick }: {
  children: ReactNode
  danger?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={[
        'w-full rounded-sm px-2 py-1.5 text-left text-xs transition-colors',
        disabled
          ? 'text-fg-subtle cursor-default'
          : danger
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
