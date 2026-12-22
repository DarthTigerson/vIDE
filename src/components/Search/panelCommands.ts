import type { Command } from './commands'
import { openTab } from './commands'
import { useClaudeStore } from '@/stores/claudeStore'
import { useModelSettingsStore } from '@/stores/modelSettingsStore'
import { useLlamaModelsStore } from '@/stores/llamaModelsStore'
import { availableAgents, TERMINAL_KIND } from '@/lib/agentKinds'
import { useFileStore } from '@/stores/fileStore'
import { useGitReposStore } from '@/stores/gitReposStore'
import { useGraphifyStore } from '@/stores/graphifyStore'
import { useGraphifySettingsStore } from '@/stores/graphifySettingsStore'
import { usePanelRequestStore } from '@/stores/panelRequestStore'
import { useEditorSettingsStore } from '@/stores/editorSettingsStore'
import { useBottomTerminalStore } from '@/stores/bottomTerminalStore'
import { openNewBrowserTab } from '@/lib/openBrowserTab'
import { isMac } from '@/lib/platform'
import { canvasPageUrl } from '@/lib/canvasUrl'
import { useCanvasStore } from '@/stores/canvasStore'
import { openUrlInBrowserTab } from '@/components/Chat/terminalLinks'
import { useBrowserStore } from '@/stores/browserStore'
import { useEditorStore } from '@/stores/editorStore'
import { useGitPromptStore } from '@/stores/gitPromptStore'
import { formatRelativeTime } from '@/components/Browser/formatRelativeTime'
import type { CanvasListItem } from '@/types/api'
import { buildBrowserPath, buildTerminalPath } from '@/components/Settings/paths'
import { useMeetStore, groupIds, groupOf } from '@/stores/meetStore'
import { showMeet } from '@/lib/meetTabs'
import { meetTitle } from '@/lib/sessionLabel'

const NO_PROJECT = 'Open a project first'
// Picker ids of the Rocky mode rows: this prefix, then the agent's kind.
const ROCKY_PICK_PREFIX = 'rocky|'

function projectRoot(): string | null {
  return useFileStore.getState().projectRoot
}

// Same repo GraphifyPanel builds: the selected repo, or the project root
// when the project has no git repos.
function graphifyCwd(): string | null {
  return useGitReposStore.getState().selectedRepo ?? projectRoot()
}

const ALL_CANVASES = '__all__'

function canvasItems(canvases: CanvasListItem[]) {
  return canvases.map((c) => {
    const folder = c.projectRoot.split('/').filter(Boolean).pop()
    return {
      id: c.id,
      label: c.pinned ? `★ ${c.title}` : c.title,
      description: [folder, formatRelativeTime(c.updated)].filter(Boolean).join(' · '),
    }
  })
}

export function panelCommands(): Command[] {
  return [
    {
      id: 'new-terminal',
      label: 'New Terminal',
      description: 'Open a terminal tab in the active pane, or the bottom terminal when it is on',
      keywords: ['shell', 'bash', 'zsh', 'console'],
      shortcut: isMac ? '⌘T' : 'Ctrl+T',
      action: () => {
        const id = Date.now().toString(36)
        openTab(buildTerminalPath(id))
      },
    },
    {
      id: 'bottom-terminal-on',
      label: 'Show Bottom Terminal',
      description: 'Lock every terminal into a panel under the editor',
      keywords: ['terminal', 'panel', 'bottom', 'toggle', 'shell', 'split'],
      condition: () => !useBottomTerminalStore.getState().enabled,
      action: () => useBottomTerminalStore.getState().setEnabled(true),
    },
    {
      id: 'bottom-terminal-off',
      label: 'Hide Bottom Terminal',
      description: 'Move its terminals back into the editor as tabs',
      keywords: ['terminal', 'panel', 'bottom', 'toggle', 'shell'],
      condition: () => useBottomTerminalStore.getState().enabled,
      action: () => useBottomTerminalStore.getState().setEnabled(false),
    },
    {
      id: 'inline-diff-show',
      label: 'Show Inline Diff Highlight',
      description: 'Tint changed lines and highlight changed words in the editor',
      keywords: ['git', 'changes', 'toggle', 'gutter', 'word'],
      condition: () => !useEditorSettingsStore.getState().inlineDiffEnabled,
      action: () => useEditorSettingsStore.getState().setInlineDiffEnabled(true),
    },
    {
      id: 'inline-diff-hide',
      label: 'Hide Inline Diff Highlight',
      description: 'Keep only the gutter markers for changed lines',
      keywords: ['git', 'changes', 'toggle', 'gutter', 'word'],
      condition: () => useEditorSettingsStore.getState().inlineDiffEnabled,
      action: () => useEditorSettingsStore.getState().setInlineDiffEnabled(false),
    },
    {
      id: 'new-agent-session',
      label: 'New Agent Session…',
      description: 'Start a Claude, Codex, Bridge, local model or terminal session',
      keywords: ['new', 'session', 'chat', 'assistant', 'agent', 'claude', 'codex', 'bridge', 'llama', 'model', 'terminal', 'shell'],
      disabledReason: () => (projectRoot() ? null : NO_PROJECT),
      pick: () => ({
        placeholder: 'Start which agent?',
        emptyText: 'No agents enabled — turn one on in Settings',
        items: (() => {
          const agents = availableAgents(useModelSettingsStore.getState().enabled, useLlamaModelsStore.getState().models)
          return [
            ...agents.map((o) => ({ id: o.kind, label: o.label })),
            // The "+" menu's Rocky tab, one row per agent.
            ...agents.map((o) => ({ id: `${ROCKY_PICK_PREFIX}${o.kind}`, label: `${o.label} (Rocky mode)` })),
            // Same as the "+" menu: a plain shell is always on offer.
            { id: TERMINAL_KIND, label: 'Terminal' },
          ]
        })(),
        onPick: (id) => {
          const root = projectRoot()
          if (!root) return
          const rocky = id.startsWith(ROCKY_PICK_PREFIX)
          useClaudeStore.getState().newSession(root, rocky ? id.slice(ROCKY_PICK_PREFIX.length) : id, rocky)
          useClaudeStore.getState().setChatVisible(true)
        },
      }),
    },
    {
      id: 'meet-show',
      label: 'Show Agent Meet',
      description: 'Watch the pages sub-agents have open, side by side',
      keywords: ['meet', 'agent', 'sub-agent', 'subagent', 'browser', 'pages', 'tiles', 'grid'],
      condition: () => groupIds(useMeetStore.getState().tabs).length <= 1,
      disabledReason: () => (groupIds(useMeetStore.getState().tabs).length > 0 ? null : 'No sub-agent has a page open'),
      action: () => {
        const [id] = groupIds(useMeetStore.getState().tabs)
        if (id) showMeet(id)
      },
    },
    {
      // Same command once several sessions have a Meet: pick the session.
      id: 'meet-pick',
      label: 'Show Agent Meet…',
      description: 'Watch the pages a session\'s sub-agents have open, side by side',
      keywords: ['meet', 'agent', 'sub-agent', 'subagent', 'browser', 'pages', 'tiles', 'grid'],
      condition: () => groupIds(useMeetStore.getState().tabs).length > 1,
      pick: () => ({
        placeholder: 'Show the Meet of which session?',
        emptyText: 'No sub-agent has a page open',
        items: groupIds(useMeetStore.getState().tabs).map((id) => ({
          id,
          label: meetTitle(id).replace(/ · Meet$/, ''),
          description: `${useMeetStore.getState().tabs.filter((t) => groupOf(t) === id).length} pages`,
        })),
        onPick: showMeet,
      }),
    },
    {
      id: 'canvas-open',
      label: 'Open Canvas…',
      description: 'Show a page an agent made in a browser tab',
      keywords: ['canvas', 'page', 'report', 'artifact', 'html'],
      pick: async () => ({
        placeholder: 'Open which canvas?',
        emptyText: 'No canvases yet',
        items: canvasItems(await window.api.canvasList()),
        onPick: (id) => openUrlInBrowserTab(canvasPageUrl(id)),
      }),
    },
    {
      id: 'canvas-pin',
      label: 'Pin Canvas…',
      description: 'Keep a canvas at the top of the list and the Canvas panel',
      keywords: ['canvas', 'pin', 'favorite', 'star'],
      pick: async () => ({
        placeholder: 'Pin which canvas?',
        emptyText: 'No canvases to pin',
        items: canvasItems((await window.api.canvasList()).filter((c) => !c.pinned)),
        onPick: (id) => { void useCanvasStore.getState().pin(id, true) },
      }),
    },
    {
      id: 'canvas-unpin',
      label: 'Unpin Canvas…',
      description: 'Remove a canvas from the pinned list',
      keywords: ['canvas', 'unpin', 'favorite', 'star'],
      pick: async () => ({
        placeholder: 'Unpin which canvas?',
        emptyText: 'No pinned canvases',
        items: canvasItems((await window.api.canvasList()).filter((c) => c.pinned)),
        onPick: (id) => { void useCanvasStore.getState().pin(id, false) },
      }),
    },
    {
      id: 'canvas-delete',
      label: 'Delete Canvas…',
      description: 'Remove a canvas and all its versions',
      keywords: ['canvas', 'remove', 'page', 'report'],
      danger: true,
      pick: async () => {
        const canvases = await window.api.canvasList()
        return {
          placeholder: 'Delete which canvas?',
          emptyText: 'No canvases yet',
          items: canvasItems(canvases),
          onPick: (id) => {
            const title = canvases.find((c) => c.id === id)?.title ?? id
            useGitPromptStore.getState().open({
              kind: 'confirm',
              cwd: '',
              title: 'Delete Canvas',
              message: `Delete the canvas "${title}" and all its versions? This can't be undone.`,
              confirmLabel: 'Delete',
              onConfirm: () => {
                void useCanvasStore.getState().remove(id)
              },
            })
          },
        }
      },
    },
    {
      id: 'canvas-reset-permissions',
      label: 'Reset Canvas Permissions…',
      description: 'Forget what a canvas was allowed: asking Claude, camera, location and more',
      keywords: ['canvas', 'permission', 'camera', 'microphone', 'location', 'allow', 'ask'],
      pick: async () => {
        const canvases = await window.api.canvasList()
        return {
          placeholder: 'Reset permissions for which canvas?',
          emptyText: 'No canvases yet',
          items: [{ id: ALL_CANVASES, label: 'All canvases' }, ...canvasItems(canvases)],
          onPick: (id) => {
            const all = id === ALL_CANVASES
            const title = canvases.find((c) => c.id === id)?.title ?? id
            useGitPromptStore.getState().open({
              kind: 'confirm',
              cwd: '',
              title: 'Reset Canvas Permissions',
              message: all
                ? 'Forget every permission given to canvases? They will ask again.'
                : `Forget the permissions given to "${title}"? It will ask again.`,
              confirmLabel: 'Reset',
              onConfirm: () => {
                void window.api.canvasResetPermissions(all ? undefined : id).catch(() => {})
              },
            })
          },
        }
      },
    },
    {
      id: 'browser-new-tab',
      label: 'Browser: New Tab',
      description: 'Open a new browser tab',
      keywords: ['web', 'url', 'new'],
      action: () => openNewBrowserTab(),
    },
    {
      id: 'graphify-rebuild',
      label: 'Graphify: Rebuild',
      description: 'Update the knowledge graph for this repo',
      keywords: ['graph', 'update', 'index'],
      disabledReason: () => {
        if (!useGraphifySettingsStore.getState().enabled) return 'Enable Graphify in Settings'
        const graphify = useGraphifyStore.getState()
        if (graphify.available === false) return 'graphify is not installed'
        if (graphify.running) return 'A graphify build is already running'
        return graphifyCwd() ? null : NO_PROJECT
      },
      action: () => {
        const cwd = graphifyCwd()
        if (!cwd) return
        void useGraphifyStore.getState().run(cwd)
        // GraphifyPanel is where progress and errors are shown.
        usePanelRequestStore.getState().requestPanel('graphify')
      },
    },
  ]
}
