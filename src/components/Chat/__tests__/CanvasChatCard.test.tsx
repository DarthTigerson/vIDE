import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const openCanvas = vi.hoisted(() => vi.fn())
vi.mock('@/lib/canvasTab', () => ({ openCanvasInCanvasTab: openCanvas }))

import { CanvasChatCard } from '../CanvasChatCard'
import { canvasOfStep, isKeptStep } from '../claudeToolView'

const ID = 'abcdefghij12'
const api = { canvasThumbnail: vi.fn(), canvasVersions: vi.fn() }

beforeEach(() => {
  vi.clearAllMocks()
  ;(window as any).api = api
  api.canvasThumbnail.mockResolvedValue('data:image/png;base64,AAAA')
  api.canvasVersions.mockResolvedValue({
    title: 'Logo options', pinned: false, latest: 3,
    versions: [{ n: 3, created: 0, kind: 'board', frameCount: 4 }, { n: 2, created: 0, kind: 'page', frameCount: 0 }],
  })
})

const step = (patch: object = {}) => ({
  kind: 'tool' as const, id: 't1', name: 'mcp__vide-canvas__canvas_publish', input: {}, status: 'done' as const,
  result: `Created canvas ${ID}, version 3.\nURL: vide-canvas://${ID}/\nOpened it.`, ...patch,
})

describe('canvasOfStep', () => {
  it('reads the canvas and version a publish, template or restore made, and keeps the step in view', () => {
    expect(canvasOfStep(step())).toEqual({ id: ID, version: 3 })
    expect(canvasOfStep(step({ name: 'mcp__vide-canvas__canvas_restore', result: `Restored v1 of canvas ${ID} as version 4. Opened.\nvide-canvas://${ID}/` }))).toEqual({ id: ID, version: 4 })
    expect(isKeptStep(step())).toBe(true)
  })

  it('ignores running, failed and other tools', () => {
    expect(canvasOfStep(step({ status: 'running' }))).toBeNull()
    expect(canvasOfStep(step({ status: 'error' }))).toBeNull()
    expect(canvasOfStep(step({ name: 'mcp__vide-canvas__canvas_list' }))).toBeNull()
  })
})

describe('CanvasChatCard', () => {
  it('shows the preview, title and kind, and opens the latest version in one click', async () => {
    const { container } = render(<CanvasChatCard id={ID} version={3} />)
    expect(await screen.findByText('Logo options')).toBeInTheDocument()
    expect(screen.getByText('Board')).toBeInTheDocument()
    expect(screen.getByText('v3 · 4 frames')).toBeInTheDocument()
    await waitFor(() => expect(container.querySelector('img')).not.toBeNull())
    fireEvent.click(screen.getByRole('button'))
    expect(openCanvas).toHaveBeenCalledWith(ID, undefined)
  })

  it('opens an older version at its own address', async () => {
    render(<CanvasChatCard id={ID} version={2} />)
    expect(await screen.findByText('v2 · older version')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button'))
    expect(openCanvas).toHaveBeenCalledWith(ID, 2)
  })
})
