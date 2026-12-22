import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { CanvasListItem } from '@/types/api'

const openCanvas = vi.hoisted(() => vi.fn(() => 'b1'))
vi.mock('@/lib/canvasTab', () => ({
  openCanvasInCanvasTab: openCanvas,
  activeCanvasId: () => 'aaaaaaaaaaa2',
  closeCanvasTabs: vi.fn(),
}))

import { CanvasPanel } from '../CanvasPanel'
import { useCanvasStore } from '@/stores/canvasStore'
import { useFileStore } from '@/stores/fileStore'
import { useGitPromptStore } from '@/stores/gitPromptStore'
import { usePeekEventStore } from '@/stores/peekEventStore'

function item(id: string, patch: Partial<CanvasListItem> = {}): CanvasListItem {
  return {
    id, title: id, projectRoot: '/work/proj', updated: Date.now() - 2 * 3_600_000, versionCount: 1, pinned: false,
    kind: 'page', latest: 1, frameCount: 0, firstFrame: null, ...patch,
  }
}

const list = [
  item('aaaaaaaaaaa1', { title: 'Pricing page', kind: 'page', latest: 3 }),
  item('aaaaaaaaaaa2', { title: 'Logo options', kind: 'board', frameCount: 4, pinned: true }),
  item('aaaaaaaaaaa3', { title: 'Launch deck', kind: 'deck', frameCount: 8 }),
  item('aaaaaaaaaaa4', { title: 'Elsewhere', projectRoot: '/work/other' }),
]

const api = { canvasList: vi.fn(), canvasPin: vi.fn(), canvasDelete: vi.fn(), canvasThumbnail: vi.fn() }

beforeEach(() => {
  vi.clearAllMocks()
  ;(window as any).api = api
  api.canvasList.mockResolvedValue(list)
  api.canvasPin.mockResolvedValue(undefined)
  api.canvasDelete.mockResolvedValue(undefined)
  api.canvasThumbnail.mockImplementation(async (id: string) => (id === 'aaaaaaaaaaa1' ? 'data:image/png;base64,AAAA' : null))
  useCanvasStore.setState({ items: [], loaded: false, query: '', kind: 'all', view: 'list' })
  useFileStore.setState({ projectRoot: '/work/proj' })
})

describe('CanvasPanel', () => {
  it("lists the project's canvases in Pinned and This project, with meta and footer", async () => {
    render(<CanvasPanel />)
    await screen.findByText('Pricing page')
    expect(screen.queryByText('Elsewhere')).toBeNull()
    expect(screen.getByRole('region', { name: 'Pinned' })).toHaveTextContent('Logo options')
    expect(screen.getByRole('region', { name: 'This project' })).toHaveTextContent('Pricing page')
    expect(screen.getByText('v3 · 2h ago')).toBeInTheDocument()
    expect(screen.getByText('v1 · 4 frames · 2h ago')).toBeInTheDocument()
    expect(screen.getByText('3 canvases in proj')).toBeInTheDocument()
    expect(screen.getByText('Logo options').closest('button')).toHaveAttribute('aria-current', 'true')
  })

  it('shows the empty state when the project has no canvases', async () => {
    api.canvasList.mockResolvedValue([list[3]])
    render(<CanvasPanel />)
    await screen.findByText('No canvases in this project yet.')
    expect(screen.getByText('Ask an agent for a page, a board of options or a deck.')).toBeInTheDocument()
  })

  it('opens a canvas on click', async () => {
    render(<CanvasPanel />)
    fireEvent.click((await screen.findByText('Pricing page')).closest('button')!)
    expect(openCanvas).toHaveBeenCalledWith('aaaaaaaaaaa1')
  })

  it('filters by kind and by search', async () => {
    render(<CanvasPanel />)
    await screen.findByText('Pricing page')
    fireEvent.click(screen.getByRole('button', { name: 'Filter by kind' }))
    expect(screen.getByRole('option', { name: /Pages/ })).toHaveTextContent('Pages1')
    fireEvent.click(screen.getByRole('option', { name: /Decks/ }))
    expect(screen.queryByText('Pricing page')).toBeNull()
    expect(screen.getByText('Launch deck')).toBeInTheDocument()
    // Picked, the dropdown says how much of the project it shows.
    expect(screen.getByRole('button', { name: 'Filter by kind' })).toHaveTextContent('Decks1 of 3')
    fireEvent.click(screen.getByRole('button', { name: 'Filter by kind' }))
    fireEvent.click(screen.getByRole('option', { name: /All canvases/ }))
    expect(screen.getByRole('button', { name: 'Filter by kind' })).toHaveTextContent('All canvases3')
    fireEvent.change(screen.getByLabelText('Search canvases'), { target: { value: 'logo' } })
    expect(screen.queryByText('Launch deck')).toBeNull()
    expect(screen.getByText('Logo options')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Search canvases'), { target: { value: 'zzz' } })
    expect(screen.getByText('No canvases match.')).toBeInTheDocument()
  })

  it("shows each canvas's snapshot, and a stand-in where there is none", async () => {
    const { container } = render(<CanvasPanel />)
    await screen.findByText('Pricing page')
    await waitFor(() => expect(container.querySelector('img[src="data:image/png;base64,AAAA"]')).not.toBeNull())
    expect(container.querySelectorAll('img')).toHaveLength(1)
  })

  it('switches between the three sizes and remembers the choice', async () => {
    const { container } = render(<CanvasPanel />)
    await screen.findByText('Pricing page')
    expect(container.querySelector('[data-view]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Two a row' }))
    expect(container.querySelector('[data-view="grid"]')).not.toBeNull()
    expect(localStorage.getItem('vide:canvas:panelView')).toBe('grid')
    fireEvent.click(screen.getByRole('button', { name: 'One a row' }))
    expect(container.querySelector('[data-view="large"]')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'One a row' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByText('Pricing page').closest('button')!)
    expect(openCanvas).toHaveBeenCalledWith('aaaaaaaaaaa1')
  })

  it('right-click: pin, share and delete with a confirm', async () => {
    const open = vi.spyOn(useGitPromptStore.getState(), 'open').mockImplementation(() => {})
    render(<CanvasPanel />)
    const row = (await screen.findByText('Pricing page')).closest('button')!
    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByRole('button', { name: 'Pin' }))
    await waitFor(() => expect(api.canvasPin).toHaveBeenCalledWith('aaaaaaaaaaa1', true))

    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByRole('button', { name: 'Share (coming soon)' }))
    expect(usePeekEventStore.getState().events.map((e) => e.text)).toContain('Sharing canvases is coming soon')

    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByRole('button', { name: 'Delete…' }))
    const arg = open.mock.calls[0][0] as { kind: string; onConfirm: () => void }
    expect(arg.kind).toBe('confirm')
    arg.onConfirm()
    await waitFor(() => expect(api.canvasDelete).toHaveBeenCalledWith('aaaaaaaaaaa1'))
    open.mockRestore()
  })

  it('offers Unpin on a pinned canvas', async () => {
    render(<CanvasPanel />)
    fireEvent.contextMenu((await screen.findByText('Logo options')).closest('button')!)
    expect(screen.getByRole('button', { name: 'Unpin' })).toBeInTheDocument()
  })
})
