/// <reference types="@testing-library/jest-dom" />
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { ClaudeSettingsPage } from '../ClaudeSettingsPage'
import { useClaudeSettingsStore } from '@/stores/claudeSettingsStore'
import { useModelSettingsStore } from '@/stores/modelSettingsStore'
import { useUsagePassiveSettingsStore } from '@/stores/usagePassiveSettingsStore'
import { useEditorStore } from '@/stores/editorStore'
import { USAGE_GRAPH_TAB_PATH } from '@/components/Settings/paths'

function baseWindowApi() {
  return {
    usageGetPassiveEnabled: vi.fn().mockResolvedValue(false),
    usageSetPassiveEnabled: vi.fn().mockResolvedValue(undefined),
  }
}

beforeEach(() => {
  ;(global as any).window.api = baseWindowApi()
})

afterEach(() => {
  cleanup()
  useModelSettingsStore.setState({ enabled: { claude: true, bridge: true } })
  useUsagePassiveSettingsStore.setState({ enabled: false, initialized: false })
})

describe('ClaudeSettingsPage general section', () => {
  it('reflects the current enabled state', () => {
    useModelSettingsStore.setState({ enabled: { claude: false, bridge: true } })
    render(<ClaudeSettingsPage />)
    expect(screen.getByRole('switch', { name: 'Claude' })).toHaveAttribute('aria-checked', 'false')
  })

  it('toggles on click', () => {
    render(<ClaudeSettingsPage />)
    fireEvent.click(screen.getByRole('switch', { name: 'Claude' }))
    expect(useModelSettingsStore.getState().enabled.claude).toBe(false)
  })
})

describe('ClaudeSettingsPage chat view', () => {
  it('is off by default, and is remembered once turned on', () => {
    render(<ClaudeSettingsPage />)
    const toggle = screen.getByRole('switch', { name: 'Chat view (Beta)' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(localStorage.getItem('vide:claude:chatView')).toBe('true')
    useClaudeSettingsStore.getState().setChatView(false)
  })
})

describe('ClaudeSettingsPage autocomplete', () => {
  it('has no autocomplete section: autocomplete runs locally, set up in Settings › Editor', () => {
    render(<ClaudeSettingsPage />)
    expect(screen.queryByRole('heading', { name: 'Inline autocomplete' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Inline Autocomplete' })).toBeNull()
  })
})

describe('ClaudeSettingsPage usage monitoring section', () => {
  it('reflects the persisted passive-monitoring setting on load', async () => {
    ;(global as any).window.api = { ...baseWindowApi(), usageGetPassiveEnabled: vi.fn().mockResolvedValue(true) }
    render(<ClaudeSettingsPage />)
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Passive usage monitoring' })).toHaveAttribute('aria-checked', 'true')
    )
  })

  it('toggles passive monitoring on click and persists it via IPC', async () => {
    render(<ClaudeSettingsPage />)
    await waitFor(() => expect(window.api.usageGetPassiveEnabled).toHaveBeenCalled())

    fireEvent.click(screen.getByRole('switch', { name: 'Passive usage monitoring' }))

    expect(useUsagePassiveSettingsStore.getState().enabled).toBe(true)
    expect(window.api.usageSetPassiveEnabled).toHaveBeenCalledWith(true)
  })

  it('opens the Usage Graph tab when "Open Usage Graph" is clicked', async () => {
    render(<ClaudeSettingsPage />)
    await waitFor(() => expect(window.api.usageGetPassiveEnabled).toHaveBeenCalled())

    fireEvent.click(screen.getByRole('button', { name: 'Open Usage Graph' }))

    expect(useEditorStore.getState().tabs.some((t) => t.path === USAGE_GRAPH_TAB_PATH)).toBe(true)
  })
})
