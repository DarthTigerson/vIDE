import { describe, it, expect, beforeEach, vi } from 'vitest'

// Some stores read localStorage at import time, and this suite runs in node.
vi.hoisted(() => {
  const data = new Map<string, string>()
  ;(globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  }
})

vi.mock('@/lib/platform', () => ({ isMac: true }))
vi.mock('@/lib/openBrowserTab', () => ({ openNewBrowserTab: vi.fn() }))
vi.mock('@/components/Chat/terminalLinks', () => ({ openUrlInBrowserTab: vi.fn() }))

import { panelCommands } from '../panelCommands'
import { openNewBrowserTab } from '@/lib/openBrowserTab'
import { useClaudeStore } from '@/stores/claudeStore'
import { useModelSettingsStore } from '@/stores/modelSettingsStore'
import { useLlamaModelsStore, defaultLlamaModelConfig } from '@/stores/llamaModelsStore'
import { useFileStore } from '@/stores/fileStore'
import { useGitReposStore } from '@/stores/gitReposStore'
import { useGraphifyStore } from '@/stores/graphifyStore'
import { useGraphifySettingsStore } from '@/stores/graphifySettingsStore'
import { usePanelRequestStore } from '@/stores/panelRequestStore'
import { useEditorSettingsStore } from '@/stores/editorSettingsStore'
import { openUrlInBrowserTab } from '@/components/Chat/terminalLinks'
import { useBrowserStore } from '@/stores/browserStore'
import { useEditorStore } from '@/stores/editorStore'
import { useGitPromptStore } from '@/stores/gitPromptStore'

const find = (id: string) => {
  const cmd = panelCommands().find((c) => c.id === id)
  if (!cmd) throw new Error(`missing command ${id}`)
  return cmd
}

beforeEach(() => {
  useFileStore.setState({ projectRoot: '/p' })
  useGitReposStore.setState({ selectedRepo: '/p/repo' })
  usePanelRequestStore.setState({ request: null })
})

describe('sessions', () => {
  it('New Agent Session lists enabled agents and starts the picked one', async () => {
    const newSession = vi.fn()
    const setChatVisible = vi.fn()
    useClaudeStore.setState({ newSession, setChatVisible })
    useModelSettingsStore.setState({ enabled: { claude: true, bridge: true } })
    useLlamaModelsStore.setState({ models: [{ ...defaultLlamaModelConfig(), id: 'q1', displayName: 'Qwen', enabled: true }] })

    const step = await find('new-agent-session').pick!()
    expect(step.items.map((i) => i.label)).toEqual([
      'Claude Code', 'Bridge', 'Qwen',
      'Claude Code (Rocky mode)', 'Bridge (Rocky mode)', 'Qwen (Rocky mode)',
      'Terminal',
    ])
    step.onPick('llama:q1')
    expect(newSession).toHaveBeenCalledWith('/p', 'llama:q1', false)
    step.onPick(step.items.find((i) => i.label === 'Qwen (Rocky mode)')!.id)
    expect(newSession).toHaveBeenLastCalledWith('/p', 'llama:q1', true)
    expect(setChatVisible).toHaveBeenCalledWith(true)
  })

  it('is greyed with no project open', () => {
    useFileStore.setState({ projectRoot: null })
    expect(find('new-agent-session').disabledReason?.()).toBe('Open a project first')
  })

  it('the old switch/new-session commands are gone', () => {
    const ids = panelCommands().map((c) => c.id)
    for (const gone of ['switch-to-claude', 'switch-to-bridge', 'claude-new-session', 'bridge-new-session']) {
      expect(ids).not.toContain(gone)
    }
  })
})

describe('Browser: New Tab', () => {
  it('opens a browser tab', () => {
    find('browser-new-tab').action?.()
    expect(openNewBrowserTab).toHaveBeenCalled()
  })
})

describe('Graphify: Rebuild', () => {
  const run = vi.fn()
  beforeEach(() => {
    run.mockClear()
    useGraphifySettingsStore.setState({ enabled: true })
    useGraphifyStore.setState({ available: true, running: false, run })
  })

  it('runs graphify for the selected repo and shows the Graphify panel', () => {
    expect(find('graphify-rebuild').disabledReason?.()).toBeNull()
    find('graphify-rebuild').action?.()
    expect(run).toHaveBeenCalledWith('/p/repo')
    expect(usePanelRequestStore.getState().request?.panel).toBe('graphify')
  })

  it('falls back to the project root when no repo is selected', () => {
    useGitReposStore.setState({ selectedRepo: null })
    find('graphify-rebuild').action?.()
    expect(run).toHaveBeenCalledWith('/p')
  })

  it.each([
    [{ enabled: false }, {}, 'Enable Graphify in Settings'],
    [{}, { available: false }, 'graphify is not installed'],
    [{}, { running: true }, 'A graphify build is already running'],
  ])('is greyed with a reason (%j / %j)', (settings, graphify, reason) => {
    useGraphifySettingsStore.setState(settings as object)
    useGraphifyStore.setState(graphify as object)
    expect(find('graphify-rebuild').disabledReason?.()).toBe(reason)
  })
})

describe('inline diff highlight', () => {
  it('offers Hide while on and Show while off, each flipping the setting', () => {
    useEditorSettingsStore.setState({ inlineDiffEnabled: true })
    expect(find('inline-diff-hide').condition?.()).toBe(true)
    expect(find('inline-diff-show').condition?.()).toBe(false)
    find('inline-diff-hide').action?.()
    expect(useEditorSettingsStore.getState().inlineDiffEnabled).toBe(false)
    expect(find('inline-diff-show').condition?.()).toBe(true)
    find('inline-diff-show').action?.()
    expect(useEditorSettingsStore.getState().inlineDiffEnabled).toBe(true)
  })
})

describe('canvas', () => {
  const canvases = [
    { id: 'aaaaaaaaaaaa', title: 'Sales report', projectRoot: '/work/shop', updated: Date.now() - 5 * 60_000, versionCount: 2 },
    { id: 'bbbbbbbbbbbb', title: 'Scratch', projectRoot: '', updated: Date.now() - 3 * 86_400_000, versionCount: 1 },
  ]
  const api = { canvasList: vi.fn(), canvasDelete: vi.fn(), canvasPin: vi.fn() }
  beforeEach(() => {
    api.canvasList.mockReset().mockResolvedValue(canvases)
    api.canvasDelete.mockReset().mockResolvedValue(undefined)
    api.canvasPin.mockReset().mockResolvedValue(undefined)
    ;(globalThis as { window?: unknown }).window = { api }
    useGitPromptStore.setState({ prompt: null })
  })

  it('Open Canvas lists title and project folder, and opens the picked one in a browser tab', async () => {
    const step = await find('canvas-open').pick!()
    expect(step.emptyText).toBe('No canvases yet')
    expect(step.items).toEqual([
      { id: 'aaaaaaaaaaaa', label: 'Sales report', description: 'shop · 5m' },
      { id: 'bbbbbbbbbbbb', label: 'Scratch', description: '3d' },
    ])
    step.onPick('aaaaaaaaaaaa')
    expect(openUrlInBrowserTab).toHaveBeenCalledWith('vide-canvas://aaaaaaaaaaaa/')
  })

  it('Open Canvas marks pinned canvases with a star', async () => {
    api.canvasList.mockResolvedValue([{ ...canvases[0], pinned: true }, canvases[1]])
    const step = await find('canvas-open').pick!()
    expect(step.items[0].label).toBe('★ Sales report')
    expect(step.items[1].label).toBe('Scratch')
  })

  it('Pin Canvas offers the unpinned ones and Unpin Canvas the pinned ones', async () => {
    api.canvasList.mockResolvedValue([{ ...canvases[0], pinned: true }, { ...canvases[1], pinned: false }])
    const pin = await find('canvas-pin').pick!()
    expect(pin.items.map((i: { id: string }) => i.id)).toEqual(['bbbbbbbbbbbb'])
    pin.onPick('bbbbbbbbbbbb')
    expect(api.canvasPin).toHaveBeenCalledWith('bbbbbbbbbbbb', true)
    const unpin = await find('canvas-unpin').pick!()
    expect(unpin.items.map((i: { id: string }) => i.id)).toEqual(['aaaaaaaaaaaa'])
    unpin.onPick('aaaaaaaaaaaa')
    expect(api.canvasPin).toHaveBeenCalledWith('aaaaaaaaaaaa', false)
  })

  it('Canvas Gallery opens the gallery, preselecting the open project', () => {
    useFileStore.setState({ projectRoot: '/work/shop' } as never)
    find('canvas-gallery').action!()
    expect(openUrlInBrowserTab).toHaveBeenCalledWith('vide-canvas://gallery/?repo=%2Fwork%2Fshop')
    useFileStore.setState({ projectRoot: null } as never)
    find('canvas-gallery').action!()
    expect(openUrlInBrowserTab).toHaveBeenLastCalledWith('vide-canvas://gallery/')
  })

  it('Open Canvas has an empty list when there are none', async () => {
    api.canvasList.mockResolvedValue([])
    expect((await find('canvas-open').pick!()).items).toEqual([])
  })

  it('Delete Canvas is danger, confirms first, then deletes and closes the canvas tabs', async () => {
    const cmd = find('canvas-delete')
    expect(cmd.danger).toBe(true)
    const step = await cmd.pick!()
    step.onPick('aaaaaaaaaaaa')
    expect(api.canvasDelete).not.toHaveBeenCalled()
    const prompt = useGitPromptStore.getState().prompt
    expect(prompt).toMatchObject({ kind: 'confirm', title: 'Delete Canvas' })

    useBrowserStore.setState({ tabs: { t1: { url: 'vide-canvas://aaaaaaaaaaaa/v2/' }, t2: { url: 'https://example.com/' } } as never })
    const closeTabEverywhere = vi.fn()
    useEditorStore.setState({ closeTabEverywhere } as never)
    if (prompt?.kind === 'confirm') prompt.onConfirm()
    await vi.waitFor(() => expect(closeTabEverywhere).toHaveBeenCalledTimes(1))
    expect(api.canvasDelete).toHaveBeenCalledWith('aaaaaaaaaaaa')
    expect(closeTabEverywhere.mock.calls[0][0]).toContain('t1')
  })
})
