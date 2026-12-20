import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { Sidebar } from '../Sidebar'
import { useFileStore } from '@/stores/fileStore'
import { useEditorStore } from '@/stores/editorStore'
import { useGitStore, emptyRepoGitState } from '@/stores/gitStore'
import { useFileClipboardStore } from '@/stores/fileClipboardStore'
import { EMPTY_SELECTION } from '@/lib/multiSelect'
import type { FileNode } from '@/types/index'

const srcChildren: FileNode[] = [{ name: 'App.tsx', path: '/proj/src/App.tsx', isDirectory: false }]
const rootTree: FileNode[] = [
  { name: 'src', path: '/proj/src', isDirectory: true, children: srcChildren },
  { name: 'README.md', path: '/proj/README.md', isDirectory: false },
]

let copyInto: ReturnType<typeof vi.fn>

beforeEach(() => {
  copyInto = vi.fn((source: string, dir: string) => Promise.resolve(`${dir}/${source.split('/').pop()}`))
  ;(global as any).window.api = {
    readDir: vi.fn((dir: string) => Promise.resolve(dir === '/proj/src' ? srcChildren : rootTree)),
    readFile: vi.fn().mockResolvedValue(''),
    readClipboardFiles: vi.fn().mockResolvedValue({ paths: ['/Users/me/Desktop/photo.png'], mode: 'copy' }),
    copyInto,
    gitWatchRoot: vi.fn(),
    fsWatchRoot: vi.fn(),
  }
  useFileClipboardStore.setState({ paths: [], mode: null })
  useFileStore.setState({
    projectRoot: '/proj',
    tree: rootTree,
    expandedPaths: new Set(['/proj/src']),
    selectedPath: '/proj/src/App.tsx',
    revealedPath: null,
    treeSelection: EMPTY_SELECTION,
  })
  useEditorStore.setState({ activeTabPath: null } as any)
  useGitStore.setState({ repos: { '/proj': { ...emptyRepoGitState, ignoredPaths: [] } } })
})

afterEach(() => {
  cleanup()
})

describe('Sidebar — Cmd+V', () => {
  it('pastes into the project root after a click on empty tree space', async () => {
    const { container } = render(<Sidebar />)
    const treeArea = container.querySelector('[tabindex="-1"]') as HTMLElement
    fireEvent.mouseDown(treeArea)
    expect(document.activeElement).toBe(treeArea)

    fireEvent.keyDown(treeArea, { key: 'v', metaKey: true })
    await waitFor(() => expect(copyInto).toHaveBeenCalledWith('/Users/me/Desktop/photo.png', '/proj'))
  })

  it('pastes into a folder after clicking that folder', async () => {
    const { container } = render(<Sidebar />)
    const folder = container.querySelector('#file-tree-node\\:\\/proj\\/src') as HTMLElement
    fireEvent.click(folder)
    fireEvent.keyDown(folder, { key: 'v', metaKey: true })
    await waitFor(() => expect(copyInto).toHaveBeenCalledWith('/Users/me/Desktop/photo.png', '/proj/src'))
  })
})
