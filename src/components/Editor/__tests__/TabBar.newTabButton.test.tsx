/// <reference types="@testing-library/jest-dom" />
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { TabBar } from '../TabBar'
import { useEditorStore } from '@/stores/editorStore'
import { useGeneralSettingsStore } from '@/stores/generalSettingsStore'
import { isBrowserTab } from '@/components/Settings/paths'

afterEach(() => {
  cleanup()
  useGeneralSettingsStore.setState({ newTabButton: 'blank' })
})

let openScratchTab: ReturnType<typeof vi.fn>
let openTabInPane: ReturnType<typeof vi.fn>

beforeEach(() => {
  openScratchTab = vi.fn()
  openTabInPane = vi.fn()
  useEditorStore.setState({
    tabs: [{ path: '/project/a.ts', content: '', dirty: false }],
    activeTabPath: '/project/a.ts',
    layout: { type: 'pane', id: 'pane-1' },
    activePaneId: 'pane-1',
    paneTabs: { 'pane-1': '/project/a.ts' },
    paneTabLists: { 'pane-1': ['/project/a.ts'] },
    closedTabs: [],
    pinnedPaths: new Set(),
    openScratchTab,
    openTabInPane,
  } as any)
})

describe('TabBar — new tab button setting', () => {
  it('opens a browser tab in this pane when set to Browser', () => {
    useGeneralSettingsStore.setState({ newTabButton: 'browser' })
    render(<TabBar paneId="pane-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'New browser tab' }))
    expect(openScratchTab).not.toHaveBeenCalled()
    expect(openTabInPane).toHaveBeenCalledTimes(1)
    const [tab, paneId] = openTabInPane.mock.calls[0]
    expect(isBrowserTab(tab.path)).toBe(true)
    expect(paneId).toBe('pane-1')
  })

  it('shows a menu when set to Choose each time, and opens the picked kind', () => {
    useGeneralSettingsStore.setState({ newTabButton: 'ask' })
    render(<TabBar paneId="pane-1" />)
    const button = screen.getByRole('button', { name: 'New tab' })
    fireEvent.click(button)
    expect(openScratchTab).not.toHaveBeenCalled()
    expect(button).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(screen.getByRole('menuitem', { name: 'Blank file' }))
    expect(openScratchTab).toHaveBeenCalledWith('pane-1')
    expect(screen.queryByRole('menu')).toBeNull()

    fireEvent.click(button)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Browser' }))
    expect(openTabInPane).toHaveBeenCalledTimes(1)
    expect(isBrowserTab(openTabInPane.mock.calls[0][0].path)).toBe(true)
  })

  it('closes the menu on Escape without opening anything', () => {
    useGeneralSettingsStore.setState({ newTabButton: 'ask' })
    render(<TabBar paneId="pane-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'New tab' }))
    expect(screen.getByRole('menu')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(openScratchTab).not.toHaveBeenCalled()
    expect(openTabInPane).not.toHaveBeenCalled()
  })
})
