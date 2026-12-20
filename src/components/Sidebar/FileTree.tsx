import { openFile } from '@/lib/openFile'
import type { MouseEvent } from 'react'
import { useEffect } from 'react'
import type { FileNode } from '@/types/index'
import { useFileStore } from '@/stores/fileStore'
import { useEditorStore } from '@/stores/editorStore'
import { useTabDragStore } from '@/stores/tabDragStore'
import { useEditorSettingsStore } from '@/stores/editorSettingsStore'
import { useRepoGitState } from '@/stores/gitStore'
import { useGitReposStore } from '@/stores/gitReposStore'
import { isGitDiffTab, parseGitDiffPath, isGitCommitDiffTab, parseGitCommitDiffPath } from '@/components/Git/paths'
import {
  buildImagePreviewPath,
  isImagePreviewTab,
  parseImagePreviewPath,
  isMarkdownPreviewTab,
  parseMarkdownPreviewPath,
  isSvgViewerTab,
  parseSvgViewerPath,
  isPdfViewerTab,
  parsePdfViewerPath,
  buildMarkdownPreviewPath,
} from '@/components/Viewer/paths'
import { isImageFile, isMarkdownFile } from '@/lib/fileKinds'
import { isIgnoredPath } from '@/lib/gitIgnore'
import { FileIcon, FolderIcon } from './FileIcon'
import { isExternalFileDrag, readDraggedTreePaths, TREE_PATHS_DRAG_TYPE } from './treeUtils'
import { applySelectionClick, isMultiSelected, selectionModifiers } from '@/lib/multiSelect'
import { useGitTreeDecorations } from './useGitTreeDecorations'
import { lookupGitDecoration } from '@/lib/gitTreeStatus'
import { useGeneralSettingsStore } from '@/stores/generalSettingsStore'
import { treeRowDropTargetClass } from '@/components/ui/panelDrop'
import { isRuleHidden, isTreeVisible, relativePath } from '@/lib/treeHiding'
import { selectRules, useTreeHidingStore } from '@/stores/treeHidingStore'
import { useGraphifySettingsStore } from '@/stores/graphifySettingsStore'

export type TreePromptKind = 'file' | 'directory' | 'rename'

export interface TreePromptState {
  kind: TreePromptKind
  value: string
  directory: string
  node: FileNode | null
}

interface FileTreeProps {
  nodes: FileNode[]
  directoryPath: string
  depth?: number
  onContextMenu: (event: MouseEvent, node: FileNode) => void
  // The row a right-click menu is open for; it keeps its hover look so it's
  // clear which item the menu acts on.
  menuPath?: string | null
  prompt: TreePromptState | null
  setPromptValue: (value: string) => void
  commitPrompt: () => void
  cancelPrompt: () => void
  dragOverPath: string | null
  setDragOverPath: (path: string | null) => void
  onMoveNodes: (sourcePaths: string[], targetDir: string) => void
  onDropExternal: (files: File[], targetDir: string) => void
}

function InlineNameInput({ prompt, depth, setPromptValue, commitPrompt, cancelPrompt }: {
  prompt: TreePromptState
  depth: number
  setPromptValue: (value: string) => void
  commitPrompt: () => void
  cancelPrompt: () => void
}) {
  return (
    <div
      className="flex items-center gap-1 py-0.5"
      style={{ paddingLeft: `${8 + depth * 12}px`, paddingRight: '8px' }}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <span className="shrink-0 text-xs w-3 text-fg-subtle" />
      {prompt.kind === 'directory' || prompt.node?.isDirectory ? (
        <FolderIcon open={false} />
      ) : (
        <FileIcon name={prompt.value || 'file'} />
      )}
      <input
        value={prompt.value}
        onChange={(event) => setPromptValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commitPrompt()
          if (event.key === 'Escape') cancelPrompt()
        }}
        onBlur={cancelPrompt}
        autoFocus
        placeholder={prompt.kind === 'directory' ? 'folder-name' : 'filename.ext'}
        className="min-w-0 flex-1 rounded-sm border border-accent bg-panel px-1 py-0 text-sm text-fg outline-hidden placeholder:text-fg-subtle"
        style={{ userSelect: 'text' }}
      />
    </div>
  )
}

export function FileTree({
  nodes,
  directoryPath,
  depth = 0,
  onContextMenu,
  menuPath,
  prompt,
  setPromptValue,
  commitPrompt,
  cancelPrompt,
  dragOverPath,
  setDragOverPath,
  onMoveNodes,
  onDropExternal,
}: FileTreeProps) {
  const { select, expandDir, collapseDir } = useFileStore()
  const expandedPaths = useFileStore((s) => s.expandedPaths)
  const projectRoot = useFileStore((s) => s.projectRoot)
  const revealedPath = useFileStore((s) => s.revealedPath)
  const treeSelection = useFileStore((s) => s.treeSelection)
  const selectedRepo = useGitReposStore((s) => s.selectedRepo)
  const ignoredPaths = useRepoGitState(selectedRepo).ignoredPaths
  const { files: fileGitDecorations, folders: folderGitAggregates } = useGitTreeDecorations()
  const hideRules = useTreeHidingStore((s) => selectRules(s.byRepo, projectRoot))
  const graphifyEnabled = useGraphifySettingsStore((s) => s.enabled)
  // Settings > General > File Tree: 'letter' keeps names their normal colour.
  const colourGitNames = useGeneralSettingsStore((s) => s.fileTreeGitStatus === 'letterAndColour')
  const { activeTabPath, openTab, openTabInNewSplitPane } = useEditorStore()
  // isGitDiffTab/isGitCommitDiffTab both carry a repo-*relative* path (that's
  // what git status/git show hand back, and what getDiffContent's own
  // HEAD:<path> git refs require) — has to be re-joined to the diff tab's
  // own repoRoot before it can match node.path, which is always absolute.
  const activeFilePath = !activeTabPath
    ? null
    : isGitDiffTab(activeTabPath)
      ? `${parseGitDiffPath(activeTabPath).repoRoot}/${parseGitDiffPath(activeTabPath).path}`
      : isGitCommitDiffTab(activeTabPath)
        ? `${parseGitCommitDiffPath(activeTabPath).repoRoot}/${parseGitCommitDiffPath(activeTabPath).path}`
        : isImagePreviewTab(activeTabPath)
          ? parseImagePreviewPath(activeTabPath)
          : isMarkdownPreviewTab(activeTabPath)
            ? parseMarkdownPreviewPath(activeTabPath)
            : isSvgViewerTab(activeTabPath)
              ? parseSvgViewerPath(activeTabPath)
            : isPdfViewerTab(activeTabPath)
              ? parsePdfViewerPath(activeTabPath)
            : activeTabPath.includes('://')
              ? null
              : activeTabPath
  const createPromptHere = prompt && !prompt.node && prompt.directory === directoryPath

  // Scroll the active file's row into view from the tree level that renders
  // it, so this runs after the row has actually committed — including when
  // Sidebar's auto-expand only just loaded its ancestors. Keyed on the
  // boolean (not `nodes`) so a tree refresh doesn't yank the scroll back.
  // 'nearest' leaves an already-visible row where it is.
  const rendersActiveFile = !!activeFilePath && nodes.some((n) => n.path === activeFilePath)
  useEffect(() => {
    if (!rendersActiveFile || !activeFilePath) return
    document.getElementById(`file-tree-node:${activeFilePath}`)?.scrollIntoView({ block: 'nearest' })
  }, [activeFilePath, rendersActiveFile])

  async function handleClick(event: MouseEvent, node: FileNode) {
    const { clearRevealedPath, setTreeSelection } = useFileStore.getState()
    clearRevealedPath()
    const modifiers = selectionModifiers(event)
    if (modifiers.toggle || modifiers.range) {
      // On-screen order, which already leaves out collapsed and hidden rows.
      // Scoped to the outermost list: the Notes tree reuses the same row ids.
      let root: HTMLElement = event.currentTarget as HTMLElement
      for (let ul = root.closest('ul'); ul; ul = ul.parentElement?.closest('ul') ?? null) root = ul
      const ordered = Array.from(root.querySelectorAll<HTMLElement>('[id^="file-tree-node:"]'))
        .map((el) => el.id.slice('file-tree-node:'.length))
      setTreeSelection(applySelectionClick(useFileStore.getState().treeSelection, node.path, ordered, modifiers))
      return
    }
    setTreeSelection({ paths: [node.path], anchor: node.path })
    if (node.isDirectory) {
      select(node.path)
      if (expandedPaths.has(node.path)) {
        collapseDir(node.path)
      } else {
        await expandDir(node.path)
      }
    } else {
      select(node.path)
      const { markdownOpenMode, svgOpenMode } = useEditorSettingsStore.getState()
      await openFile(node.path, { markdownMode: markdownOpenMode, svgMode: svgOpenMode })
    }
  }

  return (
    <ul>
      {createPromptHere && (
        <li>
          <InlineNameInput
            prompt={prompt}
            depth={depth}
            setPromptValue={setPromptValue}
            commitPrompt={commitPrompt}
            cancelPrompt={cancelPrompt}
          />
        </li>
      )}
      {nodes.map((node) => {
        const ignored = !!selectedRepo && isIgnoredPath(node.path, selectedRepo, ignoredPaths)
        const rel = projectRoot ? relativePath(projectRoot, node.path) : null
        if (rel && !isTreeVisible(rel, node.isDirectory, ignored, hideRules, graphifyEnabled)) return null
        // Only reachable while "Hidden items" is switched on.
        const ruleHidden = !!rel && isRuleHidden(rel, node.isDirectory, hideRules)
        // Folders show the dominant color of whatever's changed inside them
        // (an aggregate, so no single-letter badge); files show their own
        // status's color + letter directly. Both come from the same
        // memoized per-repo lookup — no recompute or tree walk per row.
        const gitDecoration = lookupGitDecoration(node.path, node.isDirectory, fileGitDecorations, folderGitAggregates)
        const multiSelected = isMultiSelected(treeSelection, node.path)
        return (
          <li key={node.path}>
            {prompt?.kind === 'rename' && prompt.node?.path === node.path ? (
              <InlineNameInput
                prompt={prompt}
                depth={depth}
                setPromptValue={setPromptValue}
                commitPrompt={commitPrompt}
                cancelPrompt={cancelPrompt}
              />
            ) : (
              <button
                id={`file-tree-node:${node.path}`}
                draggable
                // A selected row gets no hover tint: it would replace the selection colour.
                className={`flex items-center gap-1 w-full text-left py-0.5 text-sm rounded-sm truncate ${
                  multiSelected ? 'bg-accent/30 text-fg' : `hover:bg-white/5 ${
                    activeFilePath === node.path ? 'bg-accent/20 text-fg' : menuPath === node.path ? 'bg-white/5 text-fg' : 'text-fg'
                  }`
                } ${ignored || ruleHidden ? 'opacity-45' : ''} ${ruleHidden ? 'italic' : ''} ${
                  revealedPath === node.path ? 'ring-1 ring-inset ring-accent/70' : ''
                } ${dragOverPath === node.path ? treeRowDropTargetClass : ''}`}
                style={{ paddingLeft: `${8 + depth * 12}px`, paddingRight: '8px' }}
                onClick={(event) => handleClick(event, node)}
                onContextMenu={(event) => onContextMenu(event, node)}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = 'move'
                  // Dragging any selected row drags the whole selection.
                  if (multiSelected) {
                    event.dataTransfer.setData(TREE_PATHS_DRAG_TYPE, JSON.stringify(treeSelection.paths))
                    event.dataTransfer.setData('text/plain', treeSelection.paths.join('\n'))
                    return
                  }
                  event.dataTransfer.setData('text/plain', node.path)
                  // Files can also be dropped on an editor pane to open or split.
                  if (!node.isDirectory) {
                    event.dataTransfer.setData('application/x-vide-file', node.path)
                    useTabDragStore.getState().startFileDrag(node.path)
                  }
                }}
                onDragEnd={() => useTabDragStore.getState().endDrag()}
                onDragOver={(event) => {
                  if (!node.isDirectory) return
                  event.preventDefault()
                  event.stopPropagation()
                  event.dataTransfer.dropEffect = isExternalFileDrag(event.dataTransfer) ? 'copy' : 'move'
                  if (dragOverPath !== node.path) setDragOverPath(node.path)
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  setDragOverPath(null)
                  // The move below can unmount the dragged row before its dragend fires.
                  useTabDragStore.getState().endDrag()
                  if (!node.isDirectory) return
                  if (isExternalFileDrag(event.dataTransfer)) {
                    const files = Array.from(event.dataTransfer.files)
                    if (files.length > 0) onDropExternal(files, node.path)
                    return
                  }
                  const sourcePaths = readDraggedTreePaths(event.dataTransfer)
                  if (sourcePaths.length > 0) onMoveNodes(sourcePaths, node.path)
                }}
              >
                <span className="shrink-0 text-xs w-3 text-fg-subtle">
                  {node.isDirectory
                    ? expandedPaths.has(node.path)
                      ? '▾'
                      : '▸'
                    : ''}
                </span>
                {node.isDirectory ? (
                  <FolderIcon open={expandedPaths.has(node.path)} />
                ) : (
                  <FileIcon name={node.name} />
                )}
                <span className={`truncate flex-1 min-w-0 ${gitDecoration && colourGitNames ? gitDecoration.textClass : 'text-fg'}`}>
                  {node.name}
                </span>
                {ruleHidden && <span className="shrink-0 text-[0.625rem] not-italic text-fg-subtle">hidden</span>}
                {!node.isDirectory && gitDecoration && (
                  <span className={`shrink-0 text-xs font-semibold ${gitDecoration.textClass}`}>
                    {gitDecoration.letter}
                  </span>
                )}
                {/* Folders have no letter, so a dot marks changes inside (in both Letter modes). */}
                {node.isDirectory && gitDecoration && (
                  <span
                    data-git-folder-dot
                    aria-hidden
                    className={`shrink-0 mr-0.5 h-1.5 w-1.5 rounded-full bg-current ${gitDecoration.textClass}`}
                  />
                )}
              </button>
            )}
            {node.isDirectory && expandedPaths.has(node.path) && node.children && (
              <FileTree
                nodes={node.children}
                directoryPath={node.path}
                depth={depth + 1}
                onContextMenu={onContextMenu}
                menuPath={menuPath}
                prompt={prompt}
                setPromptValue={setPromptValue}
                commitPrompt={commitPrompt}
                cancelPrompt={cancelPrompt}
                dragOverPath={dragOverPath}
                setDragOverPath={setDragOverPath}
                onMoveNodes={onMoveNodes}
                onDropExternal={onDropExternal}
              />
            )}
          </li>
        )
      })}
    </ul>
  )
}
