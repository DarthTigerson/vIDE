/// <reference types="@testing-library/jest-dom" />
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { GitPanel } from '../GitPanel'
import { useFileStore } from '@/stores/fileStore'
import { useGitReposStore } from '@/stores/gitReposStore'
import { useGitStore, emptyRepoGitState } from '@/stores/gitStore'
import { useEditorStore } from '@/stores/editorStore'
import type { GitStatus } from '@/types/index'

const status: GitStatus = {
  staged: [{ path: 'staged.ts', status: 'M' }],
  unstaged: [
    { path: 'a.ts', status: 'M' },
    { path: 'b.ts', status: 'M' },
    { path: 'c.ts', status: '?' },
    { path: 'd.ts', status: 'M' },
  ],
}

beforeEach(() => {
  ;(global as any).window.api = {
    gitBranch: vi.fn().mockResolvedValue('main'),
    gitAheadBehind: vi.fn().mockResolvedValue(null),
    gitStatus: vi.fn().mockResolvedValue(status),
    gitListIgnored: vi.fn().mockResolvedValue([]),
    gitStage: vi.fn().mockResolvedValue(undefined),
    gitUnstage: vi.fn().mockResolvedValue(undefined),
    gitDiscard: vi.fn().mockResolvedValue(undefined),
    trashPath: vi.fn().mockResolvedValue(undefined),
  }
  useFileStore.setState({ projectRoot: '/proj' })
  useGitReposStore.setState({ repos: ['/proj'], selectedRepo: '/proj' })
  useGitStore.setState({
    repos: { '/proj': { ...emptyRepoGitState, status, commandStatus: 'idle', commitMessage: '', commitError: null } },
  })
})

afterEach(() => {
  cleanup()
})

const row = (path: string) => screen.getByTitle(path)

describe('GitPanel — multi-select', () => {
  it('Cmd-click selects without opening a diff, and the menu stages every selected file', async () => {
    const openTab = vi.spyOn(useEditorStore.getState(), 'openTab')
    render(<GitPanel />)
    fireEvent.click(row('a.ts'), { metaKey: true })
    fireEvent.click(row('d.ts'), { metaKey: true })
    expect(openTab).not.toHaveBeenCalled()

    fireEvent.contextMenu(row('d.ts'))
    fireEvent.click(screen.getByRole('button', { name: 'Stage 2 Files' }))
    await waitFor(() => expect(window.api.gitStage).toHaveBeenCalledWith('/proj', ['a.ts', 'd.ts']))
  })

  it('Shift-click selects a range, and discard reverts tracked files and trashes new ones', async () => {
    render(<GitPanel />)
    fireEvent.click(row('a.ts'))
    fireEvent.click(row('c.ts'), { shiftKey: true })

    fireEvent.contextMenu(row('b.ts'))
    fireEvent.click(screen.getByRole('button', { name: 'Discard / Trash (3)' }))
    expect(window.api.gitDiscard).not.toHaveBeenCalled()

    fireEvent.click(screen.getAllByRole('button', { name: 'Discard / Trash' }).at(-1)!)
    await waitFor(() => expect(window.api.gitDiscard).toHaveBeenCalledTimes(2))
    expect(window.api.gitDiscard).toHaveBeenCalledWith('/proj', 'a.ts')
    expect(window.api.gitDiscard).toHaveBeenCalledWith('/proj', 'b.ts')
    expect(window.api.trashPath).toHaveBeenCalledWith('/proj/c.ts')
  })

  it('right-clicking an unselected row drops the selection and shows the single-file menu', () => {
    render(<GitPanel />)
    fireEvent.click(row('a.ts'), { metaKey: true })
    fireEvent.click(row('b.ts'), { metaKey: true })
    fireEvent.contextMenu(row('d.ts'))
    // FileRow's own + buttons are also labelled Stage, so match the menu's text.
    expect(screen.getByText('Stage', { selector: 'button' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Stage \d Files/ })).toBeNull()
  })

  it('keeps the selection inside one list', () => {
    render(<GitPanel />)
    fireEvent.click(row('a.ts'), { metaKey: true })
    fireEvent.click(row('b.ts'), { metaKey: true })
    fireEvent.click(row('staged.ts'), { metaKey: true })
    fireEvent.contextMenu(row('a.ts'))
    // FileRow's own + buttons are also labelled Stage, so match the menu's text.
    expect(screen.getByText('Stage', { selector: 'button' })).toBeInTheDocument()
  })
})
