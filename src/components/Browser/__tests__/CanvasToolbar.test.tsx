/// <reference types="@testing-library/jest-dom" />
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, waitFor, screen } from '@testing-library/react'
import { CanvasToolbar } from '../CanvasToolbar'

const ID = 'abcdefghij12'
const now = Date.now()
const info = {
  title: 'My page',
  latest: 3,
  versions: [
    { n: 3, created: now, kind: 'page', frameCount: 0 },
    { n: 2, created: now - 2 * 3600_000, kind: 'page', frameCount: 0 },
    { n: 1, created: now - 5 * 3600_000, kind: 'page', frameCount: 0 },
  ],
}
const api = { canvasVersions: vi.fn(), canvasRestore: vi.fn() }

beforeEach(() => {
  api.canvasVersions.mockReset().mockResolvedValue(info)
  api.canvasRestore.mockReset().mockResolvedValue(4)
  ;(window as any).api = api
})
afterEach(cleanup)

describe('CanvasToolbar', () => {
  it('shows the title and versions, no Restore on the latest', async () => {
    const { findByText, getByLabelText, queryByText } = render(
      <CanvasToolbar browserId="b" url={`vide-canvas://${ID}/`} onNavigate={() => {}} />
    )
    await findByText('My page')
    expect(getByLabelText('Canvas version').textContent).toContain('v3 · latest')
    fireEvent.click(getByLabelText('Canvas version'))
    expect(screen.getByRole('menuitemradio', { name: /v2.*2h ago/ })).toBeTruthy()
    expect(queryByText('Restore this version')).toBeNull()
  })

  it('navigates when a version is picked', async () => {
    const onNavigate = vi.fn()
    const { findByText, getByLabelText } = render(<CanvasToolbar browserId="b" url={`vide-canvas://${ID}/`} onNavigate={onNavigate} />)
    await findByText('My page')
    fireEvent.click(getByLabelText('Canvas version'))
    fireEvent.click(screen.getByRole('menuitemradio', { name: /v2.*2h ago/ }))
    expect(onNavigate).toHaveBeenCalledWith(`vide-canvas://${ID}/v2/`)
  })

  it('offers Restore on an old version, then goes to latest', async () => {
    const onNavigate = vi.fn()
    const { findByText } = render(<CanvasToolbar browserId="b" url={`vide-canvas://${ID}/v2/`} onNavigate={onNavigate} />)
    fireEvent.click(await findByText('Restore this version'))
    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith(`vide-canvas://${ID}/`))
    expect(api.canvasRestore).toHaveBeenCalledWith(ID, 2)
  })
})

describe('CanvasToolbar toggles', () => {
  it('shows Pin as pressed on a pinned canvas', async () => {
    api.canvasVersions.mockResolvedValue({ ...info, pinned: true })
    const { findByLabelText } = render(<CanvasToolbar browserId="b" url={`vide-canvas://${ID}/`} onNavigate={() => {}} />)
    expect((await findByLabelText('Unpin canvas')).getAttribute('aria-pressed')).toBe('true')
  })

  it('shows Comments as pressed while comment mode is on', async () => {
    const { findByLabelText } = render(<CanvasToolbar browserId="b" url={`vide-canvas://${ID}/#vide-comments`} onNavigate={() => {}} />)
    expect((await findByLabelText('Comments')).getAttribute('aria-pressed')).toBe('true')
  })
})

describe('CanvasToolbar last update and board zoom', () => {
  it('says when the shown version was made', async () => {
    const { findByText } = render(<CanvasToolbar browserId="b" url={`vide-canvas://${ID}/v2/`} onNavigate={() => {}} />)
    expect(await findByText('Updated 2h ago')).toBeTruthy()
  })

  it('drives a board from the toolbar and hides its own bar', async () => {
    const board = vi.fn().mockResolvedValue({ pct: 62, fitted: true })
    ;(window as any).api.browserViewCanvasBoard = board
    api.canvasVersions.mockResolvedValue({ ...info, versions: [{ n: 3, created: Date.now(), kind: 'board', frameCount: 4 }] })
    const { findByText } = render(<CanvasToolbar browserId="b" url={`vide-canvas://${ID}/`} onNavigate={() => {}} />)
    expect(await findByText('62%')).toBeTruthy()
    expect(board).toHaveBeenCalledWith('b', 'embed')
    fireEvent.click(await findByText('Fit all'))
    expect(board).toHaveBeenCalledWith('b', 'fit')
  })

  it('zooms a page like the tab does, with no Fit all', async () => {
    const zoomIn = vi.fn().mockResolvedValue(undefined)
    ;(window as any).api.browserViewZoomIn = zoomIn
    const { findByText, queryByText, getByLabelText } = render(<CanvasToolbar browserId="b" url={`vide-canvas://${ID}/`} zoomPercent={110} onNavigate={() => {}} />)
    expect(await findByText('110%')).toBeTruthy()
    expect(queryByText('Fit all')).toBeNull()
    fireEvent.click(getByLabelText('Zoom in'))
    expect(zoomIn).toHaveBeenCalledWith('b')
  })
})
