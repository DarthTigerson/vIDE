/// <reference types="@testing-library/jest-dom" />
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { SettingsPanel } from '../SettingsPanel'
import { useEditorStore } from '@/stores/editorStore'
import { useStoreStore } from '@/stores/storeStore'
import { usePeekEventStore } from '@/stores/peekEventStore'
import { useAppContribStore } from '@/apps/appContribStore'
import type { AppInfo, StoreListing } from '@/types/api'
import {
  GENERAL_SETTINGS_TAB_PATH, DISPLAY_TAB_PATH, SOUNDS_SETTINGS_TAB_PATH, EDITOR_SETTINGS_TAB_PATH, GIT_SETTINGS_TAB_PATH,
  BROWSER_SETTINGS_TAB_PATH, MODELS_SETTINGS_TAB_PATH, CLAUDE_SETTINGS_TAB_PATH, CODEX_SETTINGS_TAB_PATH, BRIDGE_SETTINGS_TAB_PATH, GRAPHIFY_SETTINGS_TAB_PATH,
  MOBILE_SETTINGS_TAB_PATH, NOTES_SETTINGS_TAB_PATH,
  TODO_SETTINGS_TAB_PATH, LLAMA_SETTINGS_TAB_PATH, FILE_TREE_SETTINGS_TAB_PATH,
  AGENT_TOOLING_SETTINGS_TAB_PATH, buildStoreAppPath,
} from '../paths'

const ITEMS: { label: string; path: string }[] = [
  { label: 'General', path: GENERAL_SETTINGS_TAB_PATH },
  { label: 'Editor', path: EDITOR_SETTINGS_TAB_PATH },
  { label: 'Display', path: DISPLAY_TAB_PATH },
  { label: 'Sounds', path: SOUNDS_SETTINGS_TAB_PATH },
  { label: 'Site Tree', path: FILE_TREE_SETTINGS_TAB_PATH },
  { label: 'Models', path: MODELS_SETTINGS_TAB_PATH },
  { label: 'Claude', path: CLAUDE_SETTINGS_TAB_PATH },
  { label: 'Codex', path: CODEX_SETTINGS_TAB_PATH },
  { label: 'Bridge', path: BRIDGE_SETTINGS_TAB_PATH },
  { label: 'Llama', path: LLAMA_SETTINGS_TAB_PATH },
  { label: 'Git', path: GIT_SETTINGS_TAB_PATH },
  { label: 'Agent Tooling', path: AGENT_TOOLING_SETTINGS_TAB_PATH },
  { label: 'Browser', path: BROWSER_SETTINGS_TAB_PATH },
  { label: 'Graphify', path: GRAPHIFY_SETTINGS_TAB_PATH },
  { label: 'Mobile', path: MOBILE_SETTINGS_TAB_PATH },
  { label: 'Notes', path: NOTES_SETTINGS_TAB_PATH },
  { label: 'To Do', path: TODO_SETTINGS_TAB_PATH },
]

afterEach(() => {
  cleanup()
  useEditorStore.setState({ tabs: [], activeTabPath: null })
})

describe('SettingsPanel', () => {
  it('renders every settings item grouped under a section label', () => {
    render(<SettingsPanel />)
    for (const { label } of ITEMS) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy()
    }
    // These are both a group label and an item label, so they appear twice.
    for (const label of ['General', 'Models']) expect(screen.getAllByText(label)).toHaveLength(2)
    for (const group of ['Source Control', 'Integrations', 'Productivity']) {
      expect(screen.getByText(group)).toBeTruthy()
    }
  })

  it.each(ITEMS)('opens the correct tab for $label', ({ label, path }) => {
    render(<SettingsPanel />)
    fireEvent.click(screen.getByRole('button', { name: label }))
    expect(useEditorStore.getState().activeTabPath).toBe(path)
  })
})

describe('SettingsPanel store app menu', () => {
  const install = vi.fn()
  const uninstall = vi.fn()

  function setup({ version = '1.0.0', latest = '1.1.0', source = 'store' as AppInfo['source'], listed = true } = {}) {
    const listing = { id: 'docker', name: 'Docker', compatible: true, latest: { version: latest } } as unknown as StoreListing
    useAppContribStore.setState({
      apps: [{ id: 'docker', name: 'Docker', version, source, status: 'loaded' } as AppInfo],
      settingsPages: { docker: { appId: 'docker', title: 'Docker' } } as never,
      panels: {},
    })
    useStoreStore.setState({
      registry: { status: 'ok', apps: listed ? [listing] : [], languageServers: [] } as never,
      busy: {}, errors: {}, install, uninstall,
    })
    render(<SettingsPanel />)
  }
  const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'Docker options' }))
  const items = () => [...screen.getByRole('menu').querySelectorAll('button')].map((b) => b.textContent)

  beforeEach(() => {
    install.mockReset().mockResolvedValue(undefined)
    uninstall.mockReset().mockResolvedValue(undefined)
  })
  afterEach(() => {
    useAppContribStore.setState({ apps: [], settingsPages: {}, panels: {} })
    useStoreStore.setState({ registry: null, busy: {}, errors: {} })
    usePeekEventStore.setState({ events: [] })
  })

  it('opens from the dots without opening the settings tab', () => {
    setup()
    openMenu()
    expect(items()).toEqual(['Open in Store', 'Update', 'Uninstall'])
    expect(useEditorStore.getState().activeTabPath).toBeNull()
  })

  it('opens the same menu on right-click', () => {
    setup()
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Docker' }))
    expect(items()).toEqual(['Open in Store', 'Update', 'Uninstall'])
  })

  it('Open in Store opens the app page', () => {
    setup()
    openMenu()
    fireEvent.click(screen.getByText('Open in Store'))
    expect(useEditorStore.getState().activeTabPath).toBe(buildStoreAppPath('docker'))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('Update installs the new version and peeks a failure', async () => {
    install.mockImplementation(async () => useStoreStore.setState({ errors: { docker: 'No network' } }))
    setup()
    openMenu()
    fireEvent.click(screen.getByText('Update'))
    expect(install).toHaveBeenCalledWith('docker')
    await waitFor(() => expect(usePeekEventStore.getState().events.map((e) => e.text)).toEqual(['No network']))
  })

  it('leaves Update out when the app is current', () => {
    setup({ version: '1.1.0' })
    openMenu()
    expect(items()).toEqual(['Open in Store', 'Uninstall'])
  })

  it('Uninstall asks first', () => {
    setup()
    openMenu()
    fireEvent.click(screen.getByText('Uninstall'))
    expect(uninstall).not.toHaveBeenCalled()
    expect(screen.getByText('Uninstall Docker?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Uninstall' }))
    expect(uninstall).toHaveBeenCalledWith('docker')
  })

  it('shows no dots for a dev app that is not in the Store', () => {
    setup({ source: 'dev', listed: false })
    expect(screen.queryByRole('button', { name: 'Docker options' })).toBeNull()
  })
})
