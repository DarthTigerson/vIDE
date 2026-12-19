/// <reference types="@testing-library/jest-dom" />
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { EmptyEditorHome } from '../EmptyEditorHome'
import { useFileStore } from '@/stores/fileStore'
import { useEditorStore } from '@/stores/editorStore'
import { useBrowserStore } from '@/stores/browserStore'
import { useEditorSessionStore } from '@/lib/editorSession'
import { useClosedHistoryStore, type ClosedItem } from '@/stores/closedHistoryStore'

const ROOT = '/Users/me/Code/app'
const MIN = 60_000
const file = (path: string, ago: number): ClosedItem => ({ kind: 'file', path, closedAt: Date.now() - ago })

let api: Record<string, ReturnType<typeof vi.fn>>
beforeEach(() => {
  api = {
    pathExists: vi.fn().mockResolvedValue(true),
    readFile: vi.fn().mockResolvedValue('text'),
    recentProjectsList: vi.fn().mockResolvedValue([]),
    focusProjectIfOpen: vi.fn().mockResolvedValue(false),
  }
  ;(window as any).api = api
  useEditorStore.getState().resetForNewProject()
  useClosedHistoryStore.setState({ byProject: {} })
})
afterEach(cleanup)

function withProject(items: ClosedItem[]) {
  useFileStore.setState({ projectRoot: ROOT, rootResolved: true })
  useEditorSessionStore.setState({ restoredRoot: ROOT })
  useClosedHistoryStore.setState({ byProject: { [ROOT]: items } })
}
function withoutProject() {
  useFileStore.setState({ projectRoot: null, rootResolved: true })
}

describe('EmptyEditorHome with a project', () => {
  it('shows the project name and what was closed, with short ages and folders', async () => {
    withProject([
      file(`${ROOT}/src/ui/Editor.tsx`, 2 * MIN),
      { kind: 'page', url: 'https://electronjs.org/docs', title: 'Electron docs', closedAt: Date.now() - 60 * MIN },
      file(`${ROOT}/package.json`, 25 * 60 * MIN),
      file('/Users/me/notes/todo.md', 4 * 24 * 60 * MIN),
    ])
    render(<EmptyEditorHome onNewBrowser={vi.fn()} />)
    expect(await screen.findByRole('heading', { name: 'app' })).toBeInTheDocument()
    const rows = within(screen.getByRole('list', { name: 'Closed recently' })).getAllByRole('button')
    expect(rows).toHaveLength(4)
    ;[['2m', 'Editor.tsx', 'src/ui'], ['1h', 'Electron docs', 'electronjs.org'], ['1d', 'package.json'], ['4d', 'todo.md', '~/notes']]
      .forEach((texts, i) => texts.forEach((text) => expect(rows[i]).toHaveTextContent(text)))
  })

  it('lists every closed file that still exists, not just the five that fit', async () => {
    withProject(['gone', 'a', 'b', 'c', 'd', 'e', 'f'].map((name, i) => file(`${ROOT}/${name}.ts`, i * MIN)))
    api.pathExists.mockImplementation(async (path: string) => !path.includes('gone'))
    render(<EmptyEditorHome onNewBrowser={vi.fn()} />)
    await screen.findByText('a.ts')
    expect(screen.queryByText('gone.ts')).toBeNull()
    expect(screen.getByText('f.ts')).toBeInTheDocument()
  })

  it('searches names and folders, opens the top match with Enter and clears with Escape', async () => {
    withProject([file(`${ROOT}/src/Editor.tsx`, 0), file(`${ROOT}/electron/git.ts`, MIN), file(`${ROOT}/README.md`, 2 * MIN)])
    render(<EmptyEditorHome onNewBrowser={vi.fn()} />)
    const field = await screen.findByRole('textbox', { name: 'Search closed files and pages' })
    const names = () => within(screen.getByRole('list')).getAllByRole('button').length

    fireEvent.change(field, { target: { value: 'ELECTRON' } })
    expect(names()).toBe(1)
    expect(screen.getByText('git.ts')).toBeInTheDocument()

    fireEvent.change(field, { target: { value: 'nothing here' } })
    expect(screen.getByText('No matches')).toBeInTheDocument()
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(names()).toBe(3)

    fireEvent.keyDown(field, { key: 'Enter' })
    expect(useEditorStore.getState().tabs).toHaveLength(0)
    fireEvent.change(field, { target: { value: 'readme' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(useEditorStore.getState().activeTabPath).toBe(`${ROOT}/README.md`))
  })

  it('shows only files or only sites', async () => {
    withProject([file(`${ROOT}/a.ts`, 0), { kind: 'page', url: 'https://example.com/x', title: 'Example', closedAt: 0 }])
    render(<EmptyEditorHome onNewBrowser={vi.fn()} />)
    await screen.findByText('a.ts')
    expect(screen.getByRole('radio', { name: 'All' })).toBeChecked()
    fireEvent.click(screen.getByRole('radio', { name: 'Sites' }))
    expect(screen.getByText('Example')).toBeInTheDocument()
    expect(screen.queryByText('a.ts')).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'Files' }))
    expect(screen.getByText('a.ts')).toBeInTheDocument()
    expect(screen.queryByText('Example')).toBeNull()
  })

  it('opens the file or page that is clicked', async () => {
    withProject([file(`${ROOT}/a.ts`, 0), { kind: 'page', url: 'https://example.com/x', title: 'Example', closedAt: 0 }])
    render(<EmptyEditorHome onNewBrowser={vi.fn()} />)
    fireEvent.click(await screen.findByText('a.ts'))
    await waitFor(() => expect(useEditorStore.getState().activeTabPath).toBe(`${ROOT}/a.ts`))
    fireEvent.click(screen.getByText('Example'))
    expect(Object.values(useBrowserStore.getState().tabs).map((t) => t.url)).toContain('https://example.com/x')
  })

  it('offers a new file and a new browser tab, and says what the list is for while it is empty', async () => {
    withProject([])
    const onNewBrowser = vi.fn()
    render(<EmptyEditorHome onNewBrowser={onNewBrowser} />)
    expect(await screen.findByText('Files and pages you close show up here')).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'Browser' }))
    expect(onNewBrowser).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'File' }))
    expect(useEditorStore.getState().tabs).toHaveLength(1)
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('stays away until the project has its own tabs back', async () => {
    withProject([file(`${ROOT}/a.ts`, 0)])
    useEditorSessionStore.setState({ restoredRoot: null })
    const { container } = render(<EmptyEditorHome onNewBrowser={vi.fn()} />)
    await waitFor(() => expect(api.pathExists).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })
})

describe('EmptyEditorHome without a project', () => {
  beforeEach(() => {
    api.recentProjectsList.mockResolvedValue([{ path: '/Users/me/Code/one', lastOpened: 2 }, { path: '/Users/me/Code/two', lastOpened: 1 }])
  })

  it('lists recent projects and opens the one clicked', async () => {
    withoutProject()
    const openRecentProject = vi.fn()
    useFileStore.setState({ openRecentProject })
    render(<EmptyEditorHome onNewBrowser={vi.fn()} />)
    expect(await screen.findByRole('heading', { name: 'No project open' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open project' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'File' })).toBeNull()
    expect(screen.queryByRole('radiogroup')).toBeNull()
    fireEvent.click(screen.getByText('two'))
    await waitFor(() => expect(openRecentProject).toHaveBeenCalledWith('/Users/me/Code/two'))
  })

  it('focuses the window that already has the project', async () => {
    withoutProject()
    api.focusProjectIfOpen.mockResolvedValue(true)
    const openRecentProject = vi.fn()
    useFileStore.setState({ openRecentProject })
    render(<EmptyEditorHome onNewBrowser={vi.fn()} />)
    fireEvent.click(await screen.findByText('one'))
    await waitFor(() => expect(api.focusProjectIfOpen).toHaveBeenCalledWith('/Users/me/Code/one'))
    expect(openRecentProject).not.toHaveBeenCalled()
  })

  it('shows nothing while launch is still finding the last project', async () => {
    useFileStore.setState({ projectRoot: null, rootResolved: false })
    const { container } = render(<EmptyEditorHome onNewBrowser={vi.fn()} />)
    await waitFor(() => expect(api.recentProjectsList).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })
})
