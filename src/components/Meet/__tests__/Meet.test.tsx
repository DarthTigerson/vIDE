/// <reference types="@testing-library/jest-dom" />
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, screen } from '@testing-library/react'
import type { MeetTab } from '@/types/api'
import { Meet } from '../Meet'
import { useMeetStore } from '@/stores/meetStore'
import { useClaudeStore } from '@/stores/claudeStore'

function tab(tabId: string, label: string, ownerInstanceId = ''): MeetTab {
  return { tabId, mainSessionId: 'main', ownerInstanceId, label, url: `localhost:5173/${tabId}`, title: label, held: false }
}

const meetOpenCopy = vi.fn().mockResolvedValue(true)
const meetSetHeld = vi.fn().mockResolvedValue(true)
const meetInput = vi.fn()

beforeEach(() => {
  meetOpenCopy.mockClear()
  meetSetHeld.mockClear()
  meetInput.mockClear()
  ;(window as unknown as { api: unknown }).api = { meetOpenCopy, meetSetHeld, meetInput }
  // jsdom has no layout: report a stage big enough for every tile.
  vi.stubGlobal('ResizeObserver', class {
    constructor(private cb: (e: unknown[]) => void) {}
    observe() { this.cb([{ contentRect: { width: 1200, height: 800 } }]) }
    disconnect() {}
  })
  useClaudeStore.setState({
    instances: [
      { id: 'main', kind: 'claude', hue: '#D97757', name: 'Main work' },
      { id: 'sub1', kind: 'claude', hue: '#5B9BD5', parentId: 'main', name: 'Login flow' },
    ],
    titleByInstance: {},
    busyByInstance: { sub1: true },
    subagentsByInstance: {},
  })
  useMeetStore.setState({
    tabs: [tab('agent:1', 'Sub-agent', 'sub1'), tab('agent:2', 'Shop catalog'), tab('agent:3', 'Docs')],
    frames: { 'agent:1': 'blob:frame1' },
    activity: { 'agent:1': { action: 'Clicking', detail: '"Continue"', point: { x: 640, y: 400 }, at: 1 } },
    lastActive: { main: 'agent:1' },
    views: {},
    visibleId: null,
    expandedId: null,
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const tiles = () => [...document.querySelectorAll<HTMLElement>('[data-meet-tile]')]

describe('Meet', () => {
  it('shows a tile per page with name, URL, view-only tag, frame and caption', () => {
    render(<Meet sessionId="main" />)
    fireEvent.click(screen.getByRole('button', { name: 'Grid' }))
    expect(tiles()).toHaveLength(3)
    expect(screen.getByText('3 pages')).toBeTruthy()
    // the sub-agent session's own title names its default tab
    expect(screen.getByLabelText('Login flow page, view only')).toBeTruthy()
    expect(screen.getByLabelText('Shop catalog page, view only')).toBeTruthy()
    expect(screen.getAllByText('View only')).toHaveLength(3)
    expect(screen.getByText('localhost:5173/agent:1')).toBeTruthy()
    expect(document.querySelector('img[src="blob:frame1"]')).toBeTruthy()
    expect(screen.getAllByText('Waiting for the page…')).toHaveLength(2)
    expect(screen.getByText('Clicking')).toBeTruthy()
  })

  it('outlines the tile that acted last', () => {
    render(<Meet sessionId="main" />)
    const [first, second] = tiles()
    expect(first.className).toContain('border-[var(--hue)]')
    expect(second.className).not.toContain('border-[var(--hue)]')
  })

  it('shows several pages in Grid and a lone page as Pin, until the user picks a view', () => {
    render(<Meet sessionId="main" />)
    expect(screen.getByRole('button', { name: 'Grid' })).toHaveAttribute('aria-pressed', 'true')
    cleanup()
    useMeetStore.setState({ tabs: [tab('agent:2', 'Shop catalog')] })
    render(<Meet sessionId="main" />)
    expect(screen.getByRole('button', { name: 'Pin' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('switches views: clicking a tile in Grid shows it alone, Grid brings the rest back', () => {
    render(<Meet sessionId="main" />)
    fireEvent.click(screen.getByRole('button', { name: 'Grid' }))
    fireEvent.click(tiles()[1])
    expect(screen.getByRole('button', { name: 'One page' })).toHaveAttribute('aria-pressed', 'true')
    expect(tiles().filter((t) => !t.hidden).map((t) => t.dataset.meetTile)).toEqual(['agent:2'])
    expect(screen.getByRole('group', { name: 'Jump to page' })).toBeTruthy()

    fireEvent.keyDown(document.querySelector('[data-meet]')!, { key: 'ArrowRight' })
    expect(tiles().filter((t) => !t.hidden).map((t) => t.dataset.meetTile)).toEqual(['agent:3'])
    fireEvent.keyDown(document.querySelector('[data-meet]')!, { key: '1' })
    expect(tiles().filter((t) => !t.hidden).map((t) => t.dataset.meetTile)).toEqual(['agent:1'])

    fireEvent.click(screen.getByRole('button', { name: 'Grid' }))
    expect(tiles().filter((t) => !t.hidden)).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: 'Pin' }))
    expect(tiles().filter((t) => !t.hidden)).toHaveLength(3)
    expect(screen.queryByRole('group', { name: 'Jump to page' })).toBeNull()
  })

  it('Take control asks main to hold the page and makes it the big one', () => {
    render(<Meet sessionId="main" />)
    fireEvent.click(screen.getByRole('button', { name: 'Grid' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Take control' })[1])
    expect(meetSetHeld).toHaveBeenCalledWith('agent:2', true)
    expect(useMeetStore.getState().views.main).toEqual({ mode: 'pin', current: 'agent:2', chosen: true })
  })

  it('a held page takes the user\'s mouse and keys, in page pixels, and Give back returns it', () => {
    useMeetStore.setState({ tabs: [{ ...tab('agent:2', 'Shop catalog'), held: true }] })
    render(<Meet sessionId="main" />)
    expect(screen.getByText("You're in control")).toBeTruthy()
    const page = tiles()[0].querySelector('[tabindex]') as HTMLElement
    fireEvent.mouseDown(page, { clientX: 0, clientY: 0, button: 0, detail: 1 })
    expect(meetInput).toHaveBeenCalledWith('agent:2', expect.objectContaining({ type: 'mouseDown', x: 0, y: 0, button: 'left', clickCount: 1 }))
    fireEvent.keyDown(page, { key: 'k' })
    expect(meetInput).toHaveBeenCalledWith('agent:2', { type: 'char', keyCode: 'k', modifiers: [] })
    fireEvent.click(screen.getByRole('button', { name: 'Give back' }))
    expect(meetSetHeld).toHaveBeenCalledWith('agent:2', false)
  })

  it('a page nobody took control of sends nothing', () => {
    render(<Meet sessionId="main" />)
    fireEvent.keyDown(tiles()[1], { key: 'k' })
    fireEvent.mouseDown(tiles()[1].lastElementChild!)
    expect(meetInput).not.toHaveBeenCalled()
  })

  it('opens a copy through the arrow button without changing the view', () => {
    render(<Meet sessionId="main" />)
    fireEvent.click(screen.getAllByLabelText('Open a copy in vIDE browser')[1])
    expect(meetOpenCopy).toHaveBeenCalledWith('agent:2')
    expect(screen.getByRole('button', { name: 'Grid' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('Expand asks for the window and Esc gives it back', () => {
    const { rerender } = render(<Meet sessionId="main" />)
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }))
    expect(useMeetStore.getState().expandedId).toBe('main')
    rerender(<Meet sessionId="main" expanded />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(useMeetStore.getState().expandedId).toBeNull()
  })
})
