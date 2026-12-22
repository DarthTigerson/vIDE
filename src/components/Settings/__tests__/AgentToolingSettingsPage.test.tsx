/// <reference types="@testing-library/jest-dom" />
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react'

const catalog = {
  todos: [{ name: 'start_todo', description: 'Start a ticket.' }, { name: 'get_todo', description: 'Read a ticket.' }],
  browser: [{ name: 'browser_click', description: 'Click.' }],
  notes: [{ name: 'read_note', description: 'Read a note.' }],
  scripts: [{ name: 'run_script', description: 'Run a script.' }],
  docs: [{ name: 'doc_outline', description: 'Outline.' }],
  canvas: [{ name: 'canvas_publish', description: 'Publish a page.' }, { name: 'canvas_list', description: 'List pages.' }],
}
const api = {
  mcpCatalog: vi.fn(async () => catalog),
  todosMcpEnable: vi.fn(async () => {}),
  todosMcpDisable: vi.fn(async () => {}),
  notesMcpEnable: vi.fn(async () => {}),
  notesMcpDisable: vi.fn(async () => {}),
  browserMcpEnable: vi.fn(async () => {}),
  browserMcpDisable: vi.fn(async () => {}),
  canvasMcpEnable: vi.fn(async () => {}),
  canvasMcpDisable: vi.fn(async () => {}),
  scriptsMcpEnable: vi.fn(async () => {}),
  scriptsMcpDisable: vi.fn(async () => {}),
  appsSetEnabled: vi.fn(async () => ({ ok: true })),
}
;(window as unknown as { api: typeof api }).api = api

const { openTab } = vi.hoisted(() => ({ openTab: vi.fn() }))
vi.mock('@/stores/editorStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/stores/editorStore')>()),
  useEditorStore: Object.assign(
    (sel: (s: { openTab: typeof openTab }) => unknown) => sel({ openTab }),
    { getState: () => ({ openTab }) },
  ),
}))

import { AgentToolingSettingsPage } from '../AgentToolingSettingsPage'
import { useAppContribStore } from '@/apps/appContribStore'
import { useStoreStore } from '@/stores/storeStore'
import { useTodoMcpStore } from '@/stores/todoMcpStore'
import { useCanvasMcpStore } from '@/stores/canvasMcpStore'
import type { AppInfo } from '@/types/api'

function app(extra: Partial<AppInfo> = {}): AppInfo {
  return {
    id: 'duckduckgo', name: 'DuckDuckGo', version: '0.1.0', source: 'store', rendererUrl: '', hasMain: true, contributes: {}, status: 'loaded',
    agentTools: [{ name: 'web_search', description: 'Search the web.' }], ...extra,
  }
}

beforeEach(() => {
  useTodoMcpStore.setState({ enabled: true, pending: false, error: null })
  useCanvasMcpStore.setState({ enabled: true, pending: false, error: null })
  useAppContribStore.setState({ apps: [] })
  useStoreStore.setState({ registry: null, busy: {}, presetCategory: null })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

const listing = (version = '0.1.0') => ({
  status: 'ok', languageServers: [],
  apps: [{ id: 'duckduckgo', name: 'DuckDuckGo', description: 'Web search for every agent.', compatible: true, latest: { version } }],
}) as never

const card = (name: string) => screen.getByRole('listitem', { name })
const menuItems = () => [...screen.getByRole('menu').querySelectorAll('button')].map((b) => b.textContent)

describe('AgentToolingSettingsPage', () => {
  it('lists the built-in servers with tool counts and the total that is on', async () => {
    useTodoMcpStore.setState({ enabled: false })
    render(<AgentToolingSettingsPage />)
    expect(await within(card('vide-todos')).findByText('2 tools')).toBeInTheDocument()
    expect(within(card('vide-todos')).getByText('Disabled')).toBeInTheDocument()
    expect(screen.getByText(/of 8 tools on/)).toBeInTheDocument()
  })

  it('lists vide-canvas with its tool count, and its switch turns it off', async () => {
    render(<AgentToolingSettingsPage />)
    expect(await within(card('vide-canvas (Beta)')).findByText('2 tools')).toBeInTheDocument()
    fireEvent.contextMenu(card('vide-canvas (Beta)'))
    expect(menuItems()).toEqual(['Disable'])
    fireEvent.click(screen.getByText('Disable'))
    await vi.waitFor(() => expect(api.canvasMcpDisable).toHaveBeenCalled())
    expect(useCanvasMcpStore.getState().enabled).toBe(false)
  })

  it('docs is always on and has no menu', () => {
    render(<AgentToolingSettingsPage />)
    expect(within(card('vide-docs')).getByText('Always on')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'vide-docs options' })).toBeNull()
    fireEvent.contextMenu(card('vide-docs'))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('right-click disables a built-in server, and offers Enable once it is off', async () => {
    render(<AgentToolingSettingsPage />)
    fireEvent.contextMenu(card('vide-todos'))
    expect(menuItems()).toEqual(['Disable'])
    fireEvent.click(screen.getByText('Disable'))
    expect(await within(card('vide-todos')).findByText('Disabled')).toBeInTheDocument()
    expect(api.todosMcpDisable).toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: 'vide-todos options' }))
    expect(menuItems()).toEqual(['Enable'])
  })

  it('shows one empty line when no installed app adds tools', () => {
    useAppContribStore.setState({ apps: [app({ agentTools: [] }), app({ id: 'x', agentTools: undefined })] })
    render(<AgentToolingSettingsPage />)
    expect(screen.getByText('No installed Store app adds agent tools yet.')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'From the Store' })).toBeNull()
  })

  it('clicking a card lists its tools in a modal, closed by Esc or the X', () => {
    useAppContribStore.setState({ apps: [app()] })
    render(<AgentToolingSettingsPage />)
    expect(within(card('DuckDuckGo')).getByText('v0.1.0')).toBeInTheDocument()
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'Show DuckDuckGo tools' }))
    open()
    expect(screen.getByRole('dialog', { name: 'DuckDuckGo tools' })).toHaveTextContent('Search the web.')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a right-click inside the modal does not open the card menu', () => {
    useAppContribStore.setState({ apps: [app()] })
    render(<AgentToolingSettingsPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Show DuckDuckGo tools' }))
    fireEvent.contextMenu(screen.getByRole('dialog'))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('the ⋯ and Update buttons do not open the tool list', () => {
    const install = vi.fn(async () => {})
    useAppContribStore.setState({ apps: [app()] })
    useStoreStore.setState({ registry: listing('0.2.0'), install })
    render(<AgentToolingSettingsPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Update to v0.2.0' }))
    fireEvent.click(screen.getByRole('button', { name: 'DuckDuckGo options' }))
    expect(install).toHaveBeenCalledWith('duckduckgo')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('an app menu has Store, update, disable and uninstall', () => {
    useAppContribStore.setState({ apps: [app()] })
    useStoreStore.setState({ registry: listing('0.2.0') })
    render(<AgentToolingSettingsPage />)
    expect(screen.getByRole('button', { name: 'Update to v0.2.0' })).toBeInTheDocument()
    fireEvent.contextMenu(card('DuckDuckGo'))
    expect(menuItems()).toEqual(['Open in Store', 'Update', 'Disable', 'Uninstall'])
    fireEvent.click(screen.getByText('Open in Store'))
    expect(openTab).toHaveBeenCalledWith({ path: 'store://app/duckduckgo', content: '', dirty: false })
  })

  it('enables a disabled app from its menu', () => {
    useAppContribStore.setState({ apps: [app({ status: 'disabled' })] })
    render(<AgentToolingSettingsPage />)
    expect(within(card('DuckDuckGo')).getByText('Disabled')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'DuckDuckGo options' }))
    fireEvent.click(screen.getByText('Enable'))
    expect(api.appsSetEnabled).toHaveBeenCalledWith('duckduckgo', true)
  })

  it('Uninstall asks first', () => {
    useAppContribStore.setState({ apps: [app()] })
    render(<AgentToolingSettingsPage />)
    fireEvent.contextMenu(card('DuckDuckGo'))
    fireEvent.click(screen.getByText('Uninstall'))
    expect(screen.getByText('Uninstall DuckDuckGo?')).toBeInTheDocument()
  })

  it('a dev app cannot be switched off or uninstalled here', () => {
    useAppContribStore.setState({ apps: [app({ source: 'dev' })] })
    render(<AgentToolingSettingsPage />)
    expect(screen.queryByRole('button', { name: 'DuckDuckGo options' })).toBeNull()
  })

  it('search keeps matching cards, and the modal shows the matches until Show all', async () => {
    render(<AgentToolingSettingsPage />)
    await within(card('vide-todos')).findByText('2 tools')
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search tools' }), { target: { value: 'start_todo' } })
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(within(card('vide-todos')).getByText('1 of 2 tools matches')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show vide-todos tools' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('start_todo')
    expect(dialog).not.toHaveTextContent('get_todo')
    fireEvent.click(screen.getByRole('button', { name: 'Show all 2' }))
    expect(dialog).toHaveTextContent('get_todo')
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search tools' }), { target: { value: 'zzz' } })
    expect(screen.getByText('No tool matches that search.')).toBeInTheDocument()
  })

  it('"Get more tools in the Store" opens the Store on the Agent tools category', () => {
    render(<AgentToolingSettingsPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Get more tools in the Store' }))
    expect(useStoreStore.getState().presetCategory).toBe('agent-tools')
    expect(openTab).toHaveBeenCalledWith({ path: 'store://Store', content: '', dirty: false })
  })
})
