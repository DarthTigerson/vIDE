import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { FileTree } from '../FileTree'
import { useFileStore } from '@/stores/fileStore'
import { useEditorStore } from '@/stores/editorStore'
import { useGitStore, emptyRepoGitState } from '@/stores/gitStore'
import { useGitReposStore } from '@/stores/gitReposStore'
import { EMPTY_SELECTION } from '@/lib/multiSelect'
import { TREE_PATHS_DRAG_TYPE } from '../treeUtils'
import type { FileNode } from '@/types/index'

const nodes: FileNode[] = [
  { name: 'lib', path: '/proj/lib', isDirectory: true, children: [] },
  { name: 'a.ts', path: '/proj/a.ts', isDirectory: false },
  { name: 'b.ts', path: '/proj/b.ts', isDirectory: false },
  { name: 'c.ts', path: '/proj/c.ts', isDirectory: false },
]

function noop() {}

beforeEach(() => {
  useFileStore.setState({ projectRoot: '/proj', expandedPaths: new Set(), revealedPath: null, treeSelection: EMPTY_SELECTION })
  useGitReposStore.setState({ repos: ['/proj'], selectedRepo: '/proj' })
  useGitStore.setState({ repos: { '/proj': { ...emptyRepoGitState, ignoredPaths: [] } } })
  useEditorStore.setState({ activeTabPath: null } as any)
  ;(global as any).window.api = { readFile: vi.fn().mockResolvedValue('') }
})

afterEach(() => {
  cleanup()
})

function renderTree(onMoveNodes = vi.fn()) {
  const utils = render(
    <FileTree
      nodes={nodes}
      directoryPath="/proj"
      onContextMenu={noop}
      prompt={null}
      setPromptValue={noop}
      commitPrompt={noop}
      cancelPrompt={noop}
      dragOverPath={null}
      setDragOverPath={noop}
      onMoveNodes={onMoveNodes}
      onDropExternal={noop}
    />
  )
  const row = (path: string) => utils.container.querySelector(`[id="file-tree-node:${path}"]`)!
  return { ...utils, row, onMoveNodes }
}

describe('FileTree — multi-select', () => {
  it('Cmd-click adds rows without opening them', () => {
    const openTab = vi.spyOn(useEditorStore.getState(), 'openTab')
    const { row } = renderTree()
    fireEvent.click(row('/proj/a.ts'), { metaKey: true })
    fireEvent.click(row('/proj/c.ts'), { metaKey: true })
    expect(useFileStore.getState().treeSelection.paths).toEqual(['/proj/a.ts', '/proj/c.ts'])
    expect(openTab).not.toHaveBeenCalled()
    expect(row('/proj/a.ts').className).toContain('bg-accent/30')
  })

  it('Shift-click selects the on-screen range', () => {
    const { row } = renderTree()
    fireEvent.click(row('/proj/a.ts'))
    fireEvent.click(row('/proj/c.ts'), { shiftKey: true })
    expect(useFileStore.getState().treeSelection.paths).toEqual(['/proj/a.ts', '/proj/b.ts', '/proj/c.ts'])
  })

  it('dragging a selected row moves the whole selection', () => {
    const { row, onMoveNodes } = renderTree()
    fireEvent.click(row('/proj/a.ts'), { metaKey: true })
    fireEvent.click(row('/proj/b.ts'), { metaKey: true })

    const data: Record<string, string> = {}
    const dataTransfer = {
      types: [] as string[],
      files: [],
      setData: (type: string, value: string) => { data[type] = value; dataTransfer.types.push(type) },
      getData: (type: string) => data[type] ?? '',
    }
    fireEvent.dragStart(row('/proj/b.ts'), { dataTransfer })
    expect(dataTransfer.types).toContain(TREE_PATHS_DRAG_TYPE)
    fireEvent.drop(row('/proj/lib'), { dataTransfer })
    expect(onMoveNodes).toHaveBeenCalledWith(['/proj/a.ts', '/proj/b.ts'], '/proj/lib')
  })
})
