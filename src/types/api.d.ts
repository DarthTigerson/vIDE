import type { FileNode, GitStatus, GitCommitResult, GitDiffContent, GitAheadBehind, GitCommandAction, GitCommandPayload, GitBranchList, GitCommit, GitBranchDiff, GitFileBlame, SearchMatch } from './index'
import type { ChatAnswer, ChatAttachment, ChatControl, ChatEvent } from '../../electron/claudeChatTypes'
import type { SavedSession } from '../../electron/claudeSessions'
import type { BrowserViewEvent, MeetFrame, MeetInput } from '../../electron/browserViews'
import type { MeetTab, MeetActivity } from '../../electron/browserBridge'
import type { CodexModelInfo, TextModel } from '../../electron/textModelTypes'
import type { InlineEditStartPayload, InlineEditEvent } from '../../electron/inlineEdit'
import type { LatestUsage, UsageSnapshot } from '../../electron/usagePoller'
import type { UpdateInfo, UpdateCheckStatus } from '../../electron/updateChecker'
import type { ChangelogRelease } from '../../electron/changelog'
import type { RegistryState, StoreListing } from '../../electron/store'
import type { AppInfo, AppStatus, AppContributes } from '../../electron/apps/appTypes'
import type { GraphifyGraph } from './graphify'
import type { DefinitionLocation, InstalledServerInfo, LspCompletionItem, LspHoverResult } from '../../electron/lsp/types'
import type { LanguageServerEntry } from '../../electron/lsp/catalog'
import type { LlamaLaunchConfig } from '../../electron/llama'
import type { McpServerId, McpToolInfo } from '../../electron/mcp/mcpTypes'
import type { OnboardingStatus, GitIdentity } from '../../electron/onboarding'
import type { ConfigRepoSettings } from '../../electron/configRepo'
import type { SearchHit, SearchOptions, SearchBatch, SearchDone } from '../../electron/searchTypes'
import type { Script } from '../../electron/scriptsData'
import type { ScriptTags } from '../../electron/scriptTags'

export type { RegistryState, StoreListing }
export type { InstalledServerInfo, LanguageServerEntry }
export type { AppInfo, AppStatus, AppContributes }
export type PickPackageResult = import('../../electron/apps/appHost').PickResult
export type InstallOutcome = import('../../electron/apps/appHost').InstallOutcome
export type FileSummary = import('../../electron/apps/installFromFile').FileSummary
export type { LatestUsage, UsageSnapshot, UpdateInfo }
export type { MeetTab, MeetFrame, MeetActivity, MeetInput }

export type { Script, ScriptTags }
export type ScriptInput = { title: string; description?: string; body?: string; shareOutput?: boolean }
export type ScriptPatch = Partial<Pick<Script, 'title' | 'description' | 'body' | 'shareOutput'>>

export type AssistantKind = 'claude' | 'bridge' | (string & {})

// A sub-agent Claude starts as a session of its own. Mirrors
// OpenAgentRequest in electron/videAgent.ts.
export type { SavedSession }

export interface VideAgentRequest {
  id: string
  parentId: string
  kind: 'codex' | 'rocky-codex' | 'terminal'
  name: string
  command?: string
}

// A subagent inside a Claude session. Mirrors electron/subagents.ts.
export interface SubagentInfo {
  id: string
  type: string
  description: string
  status: 'running' | 'done'
}

// The RAM panel's hover breakdown of everything vIDE runs (system:getMemoryBreakdown).
export interface MemoryBreakdown {
  appBytes: number
  sessions: { instanceId: string; projectRoot: string | null; hue?: string; name?: string; bytes: number }[]
  terminalsBytes: number
  languageServersBytes: number
  autocompleteBytes: number
  // Untracked child processes of the main process (e.g. git spawned via execFile).
  otherBytes: number
}

// Mirrors electron/autocomplete/types.ts: keep the two in step.
export type ManagedModelId = 'qwen-1.5b' | 'qwen-3b' | 'mellum-4b'
export type AutocompleteSource =
  | { kind: 'managed'; modelId: ManagedModelId }
  | { kind: 'gguf'; path: string; extraArgs: string }
  | { kind: 'server'; baseUrl: string; api: 'infill' | 'openai'; apiKey: string }
export type AutocompletePhase = 'idle' | 'installing' | 'downloading' | 'starting' | 'running' | 'stopped' | 'error'
export interface AutocompleteRuntimeState {
  phase: AutocompletePhase
  source: AutocompleteSource | null
  modelOnDisk: boolean
  progress: { received: number; total: number } | null
  ramBytes: number | null
  error: { kind: 'no-fit' | 'failed'; message: string } | null
}

// Each writer saves only its own slice; main merges it into the file on disk
// (see electron/session.ts).
export interface SessionData {
  layout?: unknown
  paneTabs?: Record<string, string | null>
  paneTabLists?: Record<string, string[]>
  activeTabPath?: string | null
  activePaneId?: string
  tabs?: { path: string }[]
  browserUrls?: Record<string, string>
  claudeInstances?: { id: string; hue: string }[]
  // Mixed agent sessions (Claude / Bridge / llama:<id>) in activity-bar
  // order. claudeInstances is the pre-mixed-sessions field, read only as a
  // fallback when this is absent.
  agentSessions?: { id: string; kind: string; hue: string }[]
  windowBounds?: { x: number; y: number; width: number; height: number; maximized: boolean }
  // Whether the side panel and the agent panel were open.
  panels?: { side: boolean; agent: boolean }
  // The bottom terminal (stores/bottomTerminalStore.ts): switch, sides of
  // terminal ids, where each moved terminal came from, and panel height.
  bottomTerminal?: {
    enabled: boolean
    sides: string[][]
    active: (string | null)[]
    origins: Record<string, { paneId: string; index: number }>
    size: number
  }
}

export interface MobileNetworkInterface {
  name: string
  address: string
}

export interface MobileDevice {
  id: string
  label: string
  connectedAt: number
}

export interface MobileState {
  running: boolean
  port: number
  localIp: string
  pin: string
  qrSvg: string
  connectedCount: number
  allowingNewDevice: boolean
  interfaces: MobileNetworkInterface[]
  devices: MobileDevice[]
  tlsFingerprint: string
}

export type BridgeRole = 'system' | 'user' | 'assistant' | 'tool'

export interface BridgeToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface BridgeMessage {
  role: BridgeRole
  content: string | null
  tool_calls?: BridgeToolCall[]
  tool_call_id?: string
}

export interface BridgeSettings {
  endpoint: string
  apiKey: string
  modelId: string
  // X-Bridge-Session-ID header value (the conversation's historyId)
  sessionId?: string
  // Max tool-call rounds per turn; 0 or missing = unlimited
  toolCallLimit?: number
  // vIDE tool groups to expose (the enabled MCP toggles); missing = all
  videTools?: VideToolGroup[]
  // Which agent this is (todo authorship); missing = 'bridge'
  agentKind?: 'bridge' | 'llama'
  // Compact at this many tokens if lower than 80% of the window (llama Auto-optimize)
  compactAtTokens?: number
  // Per-request reasoning_effort; missing = the server's default
  reasoningEffort?: 'none' | 'low' | 'medium' | 'high' | 'xhigh'
  // Chat request timeout in ms (llama model's Request Timeout); 0 = no limit, missing = 10 min
  requestTimeoutMs?: number
  // Started from the "+" menu's Rocky tab: Rocky's voice rules join the system prompt
  rocky?: boolean
}

export type VideToolGroup = 'todos' | 'notes' | 'scripts' | 'browser' | 'docs' | 'canvas'

export interface CanvasListItem {
  id: string
  title: string
  projectRoot: string
  updated: number
  versionCount: number
  pinned: boolean
  // Of the latest version.
  kind: 'page' | 'board' | 'deck'
  latest: number
  frameCount: number
  // Slug of the first frame of a board or deck; null for a page.
  firstFrame: string | null
}

// A canvas shared read-only on the local network.
export interface CanvasShareInfo {
  id: string
  url: string
  qrDataUrl: string
}

export interface CanvasVersionsInfo {
  title: string
  pinned: boolean
  latest: number
  versions: { n: number; created: number; kind: 'page' | 'board' | 'deck'; frameCount: number }[]
}

export interface RecentProject {
  path: string
  lastOpened: number
}

export type TodoStatus = 'backlog' | 'todo' | 'in_progress' | 'done'
export type TodoLabel = 'bug' | 'feature' | 'nice-to-have'
export type TodoAuthor = 'developer' | 'claude' | 'bridge' | 'llama'

export interface TodoProject {
  id: string
  name: string
  key: string
  nextNumber: number
  createdAt: number
  trashedAt?: number | null
}

export interface TodoComment {
  id: string
  body: string
  attachments: string[]
  author: TodoAuthor
  createdAt: number
}

export interface Todo {
  id: string
  projectId: string
  title: string
  description: string
  attachments: string[]
  status: TodoStatus
  archived: boolean
  label: TodoLabel | null
  tags: string[]
  prUrl: string | null
  comments: TodoComment[]
  author: TodoAuthor
  createdAt: number
  updatedAt: number
}

export interface NotesEntryResult {
  path: string
  name: string
}

export interface NotesSearchResult {
  path: string
  name: string
  snippet: string | null
}

export interface TodoUpdatePatch {
  title?: string
  description?: string
  attachments?: string[]
  status?: TodoStatus
  label?: TodoLabel | null
  tags?: string[]
  prUrl?: string | null
}

export type BridgeEvent =
  | { type: 'text-delta'; delta: string }
  | { type: 'reasoning-delta'; delta: string }
  | { type: 'content-replace'; content: string }
  | { type: 'tool-call'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'need-approval'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool-result'; id: string; result: string; isError: boolean }
  | { type: 'new-turn' }
  | { type: 'done' }
  | { type: 'error'; message: string }
  | { type: 'compacting' }
  | { type: 'compacted'; summary: string; content: string }
  | { type: 'usage'; usedTokens: number; contextWindow: number | null; tokensPerSecond?: number }

export type BridgeCompactResult = { ok: true; summary: string; content: string } | { ok: false; error: string }

export type BridgeSessionEvent = BridgeEvent & { sessionId?: string }

declare global {
  // package.json version, injected by electron.vite.config.ts's `define`
  // (VIDE-142). Undefined under vitest, so read it with a typeof guard.
  const __APP_VERSION__: string | undefined

  interface Window {
    api: {
      readDir: (path: string) => Promise<FileNode[]>
      readFile: (path: string) => Promise<string>
      readImageDataUrl: (path: string) => Promise<string>
      // PNG data url decoded by the OS (TIFF, HEIC); '' when it can't be decoded.
      readImagePngDataUrl: (path: string) => Promise<string>
      readFileBytes: (path: string) => Promise<Uint8Array>
      pathExists: (path: string) => Promise<boolean>
      getHomeDir: () => Promise<string>
      writeFile: (path: string, content: string) => Promise<void>
      saveFileDialog: (defaultPath?: string) => Promise<string | null>
      setUnsavedState: (state: { dirty: number; neverSaved: number }) => void
      mkdir: (path: string) => Promise<void>
      renamePath: (from: string, to: string) => Promise<void>
      trashPath: (path: string) => Promise<void>
      copyInto: (source: string, destDir: string) => Promise<string>
      moveInto: (source: string, destDir: string) => Promise<string>
      writeClipboardFiles: (paths: string[], mode: 'copy' | 'cut') => Promise<void>
      readClipboardFiles: () => Promise<{ paths: string[]; mode: 'copy' | 'cut' } | null>
      pathForFile: (file: File) => string
      revealInFinder: (path: string) => Promise<void>
      listAllFiles: (root: string) => Promise<string[]>
      searchText: (root: string, query: string, caseSensitive: boolean) => Promise<SearchMatch[]>
      searchStart: (searchId: string, root: string, options: SearchOptions) => void
      searchCancel: (searchId: string) => void
      onSearchResults: (cb: (batch: SearchBatch) => void) => () => void
      onSearchDone: (cb: (done: SearchDone) => void) => () => void
      openFolder: () => Promise<string | null>
      openFile: (opts: { defaultPath?: string; filters?: { name: string; extensions: string[] }[] }) => Promise<string | null>
      getSystemMemoryUsage: () => Promise<{ usedBytes: number; totalBytes: number; appBytes: number; swapUsedBytes: number; compressedBytes: number; pressure: 'normal' | 'warn' | 'critical' }>
      getMemoryBreakdown: () => Promise<MemoryBreakdown>
      // null on a machine without a battery (iMac, desktop PC).
      getBatteryStatus: () => Promise<{ percent: number; charging: boolean; pluggedIn: boolean; minutesLeft: number | null } | null>
      fsWatchRoot: (cwd: string | null) => void
      onFsChanged: (cb: (cwd: string, paths?: string[]) => void) => () => void

      gitBranch: (cwd: string) => Promise<string | null>
      gitAheadBehind: (cwd: string) => Promise<GitAheadBehind | null>
      gitStatus: (cwd: string) => Promise<GitStatus>
      gitListIgnored: (cwd: string) => Promise<string[]>
      gitStage: (cwd: string, paths: string[]) => Promise<void>
      gitUnstage: (cwd: string, paths: string[]) => Promise<void>
      gitStageAll: (cwd: string) => Promise<void>
      gitUnstageAll: (cwd: string) => Promise<void>
      gitDiscard: (cwd: string, path: string) => Promise<void>
      gitDiscardAll: (cwd: string) => Promise<void>
      gitCommit: (cwd: string, message: string, noVerify?: boolean) => Promise<GitCommitResult>
      gitDiff: (cwd: string, path: string, staged: boolean) => Promise<GitDiffContent>
      gitFileAtHead: (cwd: string, path: string) => Promise<string>
      gitCommitDiff: (cwd: string, hash: string, path: string) => Promise<GitDiffContent>
      gitRunCommand: (id: string, cwd: string, action: GitCommandAction, payload?: GitCommandPayload) => Promise<void>
      onGitLogData: (cb: (id: string, data: string) => void) => () => void
      onGitLogExit: (cb: (id: string, code: number) => void) => () => void
      gitLogResize: (cols: number, rows: number) => void
      gitGraph: (cwd: string, offset?: number, limit?: number) => Promise<GitCommit[]>
      gitBranches: (cwd: string) => Promise<string[]>
      gitDefaultBranch: (cwd: string) => Promise<string | null>
      gitBranchList: (cwd: string) => Promise<GitBranchList>
      gitBranchDiff: (cwd: string, source: string, target: string, offset?: number, limit?: number) => Promise<GitBranchDiff>
      gitShowStat: (cwd: string, hash: string) => Promise<string[]>
      gitFetchSilent: (cwd: string) => Promise<boolean>
      gitStagedDiff: (cwd: string) => Promise<string>
      gitDiscoverRepos: (root: string, maxDepth?: number) => Promise<string[]>
      gitWatchRoot: (cwd: string | null) => void
      onGitChanged: (cb: (cwd: string) => void) => () => void
      gitBlame: (cwd: string, path: string) => Promise<GitFileBlame>


      termSpawn: (id: string, cwd?: string) => Promise<void>
      termKill: (id: string) => Promise<void>
      termWrite: (id: string, data: string) => void
      termResize: (id: string, cols: number, rows: number) => void
      onTermData: (cb: (id: string, data: string) => void) => () => void
      onTermExit: (cb: (id: string) => void) => () => void

      // `kind` is the session's AssistantKind; 'rocky' launches Rocky Code, 'codex' OpenAI's CLI,
      // 'rocky-codex' that CLI with Rocky's voice. `codexAgents` lets a Claude
      // session start Codex sub-agents (electron/videAgent.ts).
      claudeSpawn: (cwd: string, instanceId: string, mode?: 'new' | 'continue' | 'resume', kind?: AssistantKind, codexAgents?: boolean) => Promise<void>
      claudeWrite: (instanceId: string, data: string) => void
      claudeResize: (instanceId: string, cols: number, rows: number) => void
      claudeKill: (instanceId: string) => void
      // The chat view of a Claude session (electron/claudeChat.ts). Spawning it
      // again on a running chat sends the conversation again.
      claudeChatSpawn: (cwd: string, instanceId: string, kind?: AssistantKind, codexAgents?: boolean) => Promise<void>
      // Moves the chat to that conversation, or else the project's last one that isn't open. False if it can't.
      claudeChatContinue: (cwd: string, instanceId: string, kind?: AssistantKind, codexAgents?: boolean, sessionId?: string) => Promise<boolean>
      claudeChatSessions: (cwd: string) => Promise<SavedSession[]>
      claudeChatSend: (instanceId: string, text: string, attachments: ChatAttachment[]) => void
      claudeChatAnswer: (instanceId: string, askId: string, answer: ChatAnswer) => void
      claudeChatControl: (instanceId: string, control: ChatControl) => void
      onClaudeChat: (cb: (instanceId: string, event: ChatEvent) => void) => () => void
      onClaudeData: (cb: (instanceId: string, data: string) => void) => () => void
      onClaudeSubagents: (cb: (instanceId: string, agents: SubagentInfo[]) => void) => () => void
      onClaudeBusy: (cb: (instanceId: string, busy: boolean) => void) => () => void
      // Claude finished its turn, or is waiting on a permission prompt.
      // Claude or Codex finished a turn.
      onClaudeDone: (cb: (instanceId: string) => void) => () => void
      // Claude or Codex waits for the user's permission.
      onClaudeApproval: (cb: (instanceId: string) => void) => () => void
      onBrowserOpenExternalUrl: (cb: (url: string) => void) => () => void
      onOpenClaudeBrowserTab: (cb: (url: string, tabId?: string, label?: string) => void) => () => void

      // The Meet (VIDE-179). Agent browser tabs (`agent:*`) are offscreen
      // 1280x800 pages, view-only for the user; they never appear as browser
      // panel tabs.
      // Agent tabs of this window that have a page, optionally one main
      // session's ('' is the ungrouped bucket).
      meetList: (mainSessionId?: string) => Promise<MeetTab[]>
      // Which tabs' frames to send and at what rate (10 grid, 30 focused);
      // every other agent tab drops to 1 fps and sends nothing.
      meetWatch: (tabIds: string[], fps: number) => Promise<void>
      // Opens the tab's current page as an ordinary tab in the browser panel.
      // false when there was nothing to open (no page yet).
      meetOpenCopy: (tabId: string) => Promise<boolean>
      // Take control (true) / Give back (false). false when the tab is gone.
      meetSetHeld: (tabId: string, held: boolean) => Promise<boolean>
      // The user's mouse/keys on a tile they took control of, in page pixels.
      meetInput: (tabId: string, input: MeetInput) => void
      // The window's full tab list, pushed on open/close/navigate/title change.
      onMeetTabs: (cb: (tabs: MeetTab[]) => void) => () => void
      // Only for watched tabs, at most the watched fps per tab.
      onMeetFrame: (cb: (frame: MeetFrame) => void) => () => void
      onMeetActivity: (cb: (activity: MeetActivity) => void) => () => void

      onMenuOpenProject: (cb: () => void) => () => void
      getInitialProject: () => Promise<string | null>
      onMenuCloseActiveTab: (cb: () => void) => () => void
      onMenuZoomIn: (cb: () => void) => () => void
      onMenuZoomOut: (cb: () => void) => () => void
      onMenuResetZoom: (cb: () => void) => () => void
      onMenuOpenSettings: (cb: () => void) => () => void
      onMenuNewFile: (cb: () => void) => () => void
      onMenuNewFolder: (cb: () => void) => () => void
      onMenuNewBrowserTab: (cb: () => void) => () => void
      onMenuNewTerminal: (cb: () => void) => () => void
      onMenuReloadActive: (cb: () => void) => () => void
      onMenuReopenClosedTab: (cb: () => void) => () => void
      onMenuSave: (cb: () => void) => () => void
      onMenuFind: (cb: () => void) => () => void
      onMenuFindInFiles: (cb: () => void) => () => void
      onMenuToggleSidebar: (cb: () => void) => () => void
      onMenuCommandPalette: (cb: () => void) => () => void
      onMenuActionPalette: (cb: () => void) => () => void
      onMenuToggleClaudeChat: (cb: () => void) => () => void
      onMenuRecentProjectsPalette: (cb: () => void) => () => void
      openProjectInNewWindow: (path: string) => Promise<void>
      focusProjectIfOpen: (path: string) => Promise<boolean>

      mobileStart: () => Promise<void>
      mobileStop: () => Promise<void>
      mobileGetState: () => Promise<MobileState>
      mobileAddDevice: () => Promise<void>
      mobileSelectInterface: (address: string) => Promise<void>
      mobileDisconnectDevice: (id: string) => Promise<void>
      mobileDisconnectAll: () => Promise<void>
      mobileSetDisplay: (theme: string, font: string) => void
      mobileSetDefaultMode: (mode: 'graph' | 'vide' | null) => void
      onMobileState: (cb: (state: MobileState) => void) => () => void

      usageAcquire: () => Promise<void>
      usageRelease: () => Promise<void>
      usageGetLatest: () => Promise<LatestUsage | null>
      usageGetRange: (fromTs: number, toTs: number, maxPoints?: number) => Promise<UsageSnapshot[]>
      usageGetPassiveEnabled: () => Promise<boolean>
      usageSetPassiveEnabled: (enabled: boolean) => Promise<void>
      onUsageUpdate: (cb: (latest: LatestUsage | null) => void) => () => void

      updateGetLatest: () => Promise<UpdateInfo | null>
      // Settings > About (VIDE-143): last check outcome, and check now.
      updateGetStatus: () => Promise<UpdateCheckStatus>
      updateCheck: () => Promise<UpdateCheckStatus>
      // vSuite Store catalog (electron/store.ts). refresh=false may return the session cache.
      storeGetRegistry: (refresh?: boolean) => Promise<RegistryState>
      // Fired (no args) when a periodic catalog refresh changed the result.
      onStoreChanged: (cb: () => void) => () => void
      // Store apps (electron/apps/appHost.ts)
      storeGetReadme: (id: string) => Promise<{ ok: true; text: string } | { ok: false }>
      // vide://store/<id> link waiting for this window (id null = just open the Store).
      storeTakePendingOpen: () => Promise<{ kind: 'store'; id: string | null } | null>
      onStoreOpen: (cb: () => void) => () => void
      // Install from file: pick + inspect a .zip, then install it by token.
      appsPickPackage: () => Promise<PickPackageResult>
      appsInstallPackage: (token: string) => Promise<InstallOutcome>
      appsDiscardPackage: (token: string) => Promise<void>
      appsList: () => Promise<AppInfo[]>
      appsInstall: (id: string) => Promise<InstallOutcome>
      appsUninstall: (id: string) => Promise<{ ok: true } | { ok: false; error: string }>
      appsSetEnabled: (id: string, enabled: boolean) => Promise<{ ok: true } | { ok: false; error: string }>
      appsCall: (appId: string, method: string, payload?: unknown) => Promise<unknown>
      appsIsDev: () => Promise<boolean>
      appsLoadDevFolder: () => Promise<{ ok: true; id: string } | { ok: false; error: string }>
      appsUnloadDev: (id: string) => Promise<void>
      appsRestart: () => Promise<void>
      onAppsEvent: (cb: (appId: string, event: string, payload: unknown) => void) => () => void
      onAppsChanged: (cb: () => void) => () => void
      updateRestart: () => void
      // Relaunches every window (palette "App: Restart vIDE", Cmd+Alt+R).
      restartApp: () => void
      // Runs install.sh in the background (VIDE-142); output/exit stream back.
      updateRun: () => Promise<void>
      updateGetRemoteChangelog: (version: string) => Promise<string | null>
      onUpdateOutput: (cb: (out: { line: string; stream: 'stdout' | 'stderr' }) => void) => () => void
      onUpdateExit: (cb: (code: number) => void) => () => void
      onUpdateAvailable: (cb: (info: UpdateInfo | null) => void) => () => void
      onUpdateUpToDate: (cb: (version: string) => void) => () => void
      getChangelogForVersion: (version: string) => Promise<string | null>
      getChangelogReleases: () => Promise<ChangelogRelease[]>

      bridgeSend: (cwd: string, messages: BridgeMessage[], agentMode: boolean, settings: BridgeSettings, sessionId: string) => void
      bridgeApprove: (toolCallId: string, sessionId: string) => void
      bridgeReject: (toolCallId: string, sessionId: string) => void
      bridgeCancel: (sessionId: string) => void
      bridgeSetReasoningEffort: (effort: 'none' | 'low' | 'medium' | 'high' | 'xhigh', sessionId: string) => void
      bridgeTestConnection: (settings: BridgeSettings) => Promise<{ ok: boolean; error?: string }>
      bridgeGetSettings: () => Promise<BridgeSettings | null>
      bridgeSetSettings: (settings: BridgeSettings) => Promise<void>
      bridgeCompact: (payload: { messages: BridgeMessage[]; settings: BridgeSettings; focus?: string }) => Promise<BridgeCompactResult>
      onBridgeEvent: (cb: (event: BridgeSessionEvent) => void) => () => void

      devtoolsAttach: (targetId: number, hostId: number) => Promise<void>
      devtoolsDetach: (targetId: number) => Promise<void>

      browserViewCreate: (id: string, url: string) => Promise<number | null>
      browserViewSetBounds: (id: string, bounds: { x: number; y: number; width: number; height: number }) => Promise<void>
      browserViewSetVisible: (id: string, visible: boolean) => Promise<void>
      browserViewCapture: (id: string) => Promise<string | null>
      browserViewSaveScreenshot: (id: string) => Promise<string | null>
      browserViewPageInfo: (id: string) => Promise<import('@/lib/screenshotDetails').BrowserPageInfo | null>
      browserViewNavigate: (id: string, url: string) => Promise<void>
      browserViewGoBack: (id: string) => Promise<void>
      browserViewGoForward: (id: string) => Promise<void>
      browserViewReload: (id: string) => Promise<void>
      browserViewZoomIn: (id: string) => Promise<void>
      browserViewZoomOut: (id: string) => Promise<void>
      browserViewZoomReset: (id: string) => Promise<void>
      // A canvas board's zoom (null when the tab is not a board).
      browserViewCanvasBoard: (id: string, command: 'zoomIn' | 'zoomOut' | 'reset' | 'fit' | 'state' | 'embed') => Promise<{ pct: number; fitted: boolean } | null>
      browserViewSetMobileMode: (
        id: string,
        enabled: boolean,
        device?: { width: number; height: number; pixelRatio: number }
      ) => Promise<void>
      browserViewClearCache: (id: string) => Promise<void>
      browserViewClearCookies: (id: string) => Promise<void>
      browserViewFind: (id: string, text: string, options?: { forward?: boolean; findNext?: boolean }) => Promise<void>
      browserViewStopFind: (id: string, refocus?: boolean) => Promise<void>
      browserViewDestroy: (id: string) => Promise<void>
      onBrowserViewEvent: (cb: (id: string, event: BrowserViewEvent) => void) => () => void

      sessionLoad: (projectRoot: string) => Promise<SessionData | null>
      sessionSave: (projectRoot: string, data: SessionData) => Promise<void>

      recentProjectsList: () => Promise<RecentProject[]>
      recentProjectsAdd: (path: string) => Promise<void>
      recentProjectsClear: () => Promise<void>

      todosListProjects: () => Promise<TodoProject[]>
      todosCreateProject: (name: string, key: string) => Promise<TodoProject>
      todosRenameProject: (id: string, name: string, key: string) => Promise<TodoProject>
      todosTrashProject: (id: string) => Promise<TodoProject>
      todosRestoreProject: (id: string) => Promise<TodoProject>
      todosListTodos: (projectId: string) => Promise<Todo[]>
      todosCreateTodo: (projectId: string, title: string) => Promise<Todo>
      todosUpdateTodo: (id: string, patch: TodoUpdatePatch) => Promise<Todo>
      todosReorderTodo: (id: string, status: TodoStatus, beforeId: string | null) => Promise<Todo>
      todosArchiveTodo: (id: string, archived: boolean) => Promise<Todo>
      todosArchiveTodos: (ids: string[], archived: boolean) => Promise<Todo[]>
      todosDeleteTodo: (id: string) => Promise<void>
      todosAddComment: (todoId: string, body: string, attachments?: string[]) => Promise<Todo>
      todosSaveAttachment: (dataUrl: string) => Promise<string>
      todosReadAttachmentDataUrl: (id: string) => Promise<string>
      todosMcpEnable: () => Promise<void>
      todosMcpDisable: () => Promise<void>
      onTodosChanged: (cb: () => void) => () => void
      onNotesChanged: (cb: () => void) => () => void

      notesGetRoot: () => Promise<string>
      notesCreateNote: (dirPath: string, name: string) => Promise<NotesEntryResult>
      notesCreateFolder: (dirPath: string, name: string) => Promise<NotesEntryResult>
      notesRenameEntry: (oldPath: string, newName: string, isNote: boolean) => Promise<NotesEntryResult>
      notesSearch: (query: string) => Promise<NotesSearchResult[]>
      // readDir plus each entry's createdMs/updatedMs, for the Notes sorts.
      notesReadDir: (dirPath: string) => Promise<FileNode[]>
      notesMcpEnable: () => Promise<void>
      notesMcpDisable: () => Promise<void>
      canvasMcpEnable: () => Promise<void>
      canvasMcpDisable: () => Promise<void>
      // vIDE Canvas, newest first.
      canvasList: () => Promise<CanvasListItem[]>
      // A data URL of the version's snapshot (first frame for a board or deck).
      canvasThumbnail: (id: string, version: number) => Promise<string | null>
      canvasDelete: (id: string) => Promise<void>
      canvasResetPermissions: (id?: string) => Promise<void>
      // Fire-and-forget: vIDE's theme colours for built-in canvas UI.
      canvasSetTheme: (theme: Record<string, string | boolean>) => void
      // Versions newest first (null: no such canvas); restore publishes a copy of one as the new latest.
      canvasVersions: (id: string) => Promise<CanvasVersionsInfo | null>
      canvasRestore: (id: string, n: number) => Promise<number>
      // Renders a board/deck (version null: latest), asks where to save; the path, or null when cancelled.
      canvasExport: (id: string, version: number | null, format: 'pdf' | 'pptx') => Promise<string | null>
      canvasPin: (id: string, pinned: boolean) => Promise<void>
      // Read-only LAN link with a QR code; shares live until stopped or the app quits.
      canvasShare: (id: string) => Promise<CanvasShareInfo>
      canvasUnshare: (id: string) => Promise<void>
      canvasShares: () => Promise<CanvasShareInfo[]>
      scriptsList: () => Promise<Script[]>
      scriptsCreate: (input: ScriptInput) => Promise<Script>
      scriptsUpdate: (id: string, patch: ScriptPatch) => Promise<Script>
      scriptsDelete: (id: string) => Promise<void>
      scriptsTags: () => Promise<ScriptTags>
      scriptsTagAdd: (id: string, projectRoot: string) => Promise<ScriptTags>
      scriptsTagRemove: (id: string, projectRoot: string) => Promise<ScriptTags>
      onScriptsChanged: (cb: () => void) => () => void
      scriptsMcpEnable: () => Promise<void>
      scriptsMcpDisable: () => Promise<void>
      // Claude's run_script: open a terminal with this id and type `command`.
      // Claude started (or closed) a sub-agent that is a session of its own.
      onVideAgentOpen: (cb: (request: VideAgentRequest) => void) => () => void
      onVideAgentClose: (cb: (id: string) => void) => () => void
      onScriptRunRequest: (cb: (req: { terminalId: string; scriptId: string; command: string }) => void) => () => void
      browserMcpEnable: () => Promise<void>
      browserMcpDisable: () => Promise<void>
      // Tool names and descriptions of every vIDE MCP server, for the MCP panel.
      mcpCatalog: () => Promise<Record<McpServerId, McpToolInfo[]>>

      setWindowTitle: (root: string) => void

      autocompleteComplete: (req: { prefix: string; suffix: string; filePath?: string; extra?: { filename: string; text: string }[] }) => Promise<string | null>
      autocompleteConfigure: (source: AutocompleteSource | null) => Promise<AutocompleteRuntimeState>
      autocompleteStart: (force?: boolean) => Promise<void>
      autocompleteStop: () => Promise<void>
      autocompleteGetState: () => Promise<AutocompleteRuntimeState>
      onAutocompleteState: (cb: (state: AutocompleteRuntimeState) => void) => () => void

      commitMessageGenerate: (
        diff: string,
        model: TextModel,
        customPrompt: string,
        rocky: boolean
      ) => Promise<{ message: string } | { error: 'auth' | 'failed'; reason?: string }>
      codexModels: () => Promise<CodexModelInfo[]>

      inlineEditStart: (payload: InlineEditStartPayload) => void
      inlineEditCancel: () => void
      onInlineEditEvent: (cb: (event: InlineEditEvent) => void) => () => void

      onboardingGetStatus: () => Promise<OnboardingStatus>
      onboardingMarkComplete: () => Promise<void>
      onboardingReset: () => Promise<void>
      onboardingDetectCli: (bin: string) => Promise<boolean>
      onboardingGetGitIdentity: () => Promise<GitIdentity>
      onboardingSetGitIdentity: (name: string, email: string) => Promise<void>
      onboardingPrimeAutomationPermission: () => Promise<boolean>
      onboardingOpenAutomationSettings: () => Promise<void>

      graphifyIsAvailable: () => Promise<boolean>
      graphifyRun: (id: string, cwd: string) => Promise<void>
      graphifyReadGraph: (cwd: string) => Promise<GraphifyGraph>
      graphifyInstallClaudeSkill: (cwd: string) => Promise<{ ok: boolean; output: string }>
      graphifyRepairHooksIfNeeded: (cwd: string) => Promise<{ repaired: boolean; ok: boolean; output: string }>
      graphifyNeedsClaudeSkill: (cwd: string) => Promise<boolean>
      graphifyNeedsGitignore: (cwd: string) => Promise<boolean>
      graphifyAddToGitignore: (cwd: string) => Promise<{ ok: boolean; output: string }>
      onGraphifyData: (cb: (id: string, data: string) => void) => () => void
      onGraphifyExit: (cb: (id: string, code: number) => void) => () => void

      graphifyGetInstall: () => Promise<{ path: string | null; source: 'system' | null; downloadBytes: number | null }>
      graphifyInstall: () => Promise<{ ok: true; path: string } | { ok: false; error: string }>
      onGraphifyInstallProgress: (cb: (received: number, total: number) => void) => () => void

      llamaIsAvailable: () => Promise<boolean>
      llamaStart: (id: string, cfg: LlamaLaunchConfig) => Promise<void>
      llamaStop: (id: string) => Promise<void>
      llamaGetMemoryUsage: () => Promise<number | null>
      // Output kept by the main process for a server vIDE started (null: none this launch)
      llamaGetLog: (id: string) => Promise<{ running: boolean; output: string } | null>
      llamaGetInstall: () => Promise<{ path: string | null; source: 'system' | 'vide' | null; downloadBytes: number | null }>
      llamaInstall: () => Promise<{ ok: true; path: string } | { ok: false; error: string }>
      onLlamaInstallProgress: (cb: (received: number, total: number) => void) => () => void
      onLlamaData: (cb: (id: string, data: string) => void) => () => void
      onLlamaExit: (cb: (id: string, code: number) => void) => () => void

      lspListInstalled: () => Promise<InstalledServerInfo[]>
      lspInstall: (id: string) => Promise<boolean>
      lspUninstall: (id: string) => Promise<boolean>
      lspAdopt: (id: string) => Promise<boolean>
      onLspChanged: (cb: () => void) => () => void
      lspSetEnabled: (id: string, enabled: boolean) => void
      lspGetDefinition: (params: {
        language: string
        projectRoot: string
        filePath: string
        content: string
        line: number
        column: number
      }) => Promise<DefinitionLocation[]>
      lspGetCompletion: (params: {
        language: string
        projectRoot: string
        filePath: string
        content: string
        line: number
        column: number
      }) => Promise<LspCompletionItem[]>
      lspGetHover: (params: {
        language: string
        projectRoot: string
        filePath: string
        content: string
        line: number
        column: number
      }) => Promise<LspHoverResult | null>
      onLspInstallData: (cb: (id: string, chunk: string) => void) => () => void
      onLspInstallExit: (cb: (id: string, code: number) => void) => () => void

      configRepoGetSettings: () => Promise<ConfigRepoSettings>
      configRepoSetSettings: (patch: Partial<ConfigRepoSettings>) => Promise<void>
      configRepoConnect: (repoUrl: string, token: string) => Promise<void>
      configRepoPull: (categories: Record<string, boolean>) => Promise<Record<string, Record<string, string>>>
      configRepoPush: (data: Record<string, Record<string, string>>, lastSyncAt: number) => Promise<void>
      configRepoCheckRemote: (lastSyncAt: number) => Promise<void>
      configRepoGetSchemaVersion: () => Promise<number>
      configRepoGetRemoteSchemaVersion: () => Promise<number>
      configRepoSetGated: (value: boolean) => Promise<void>
      onRemoteSettingsApplied: (cb: (kvMap: Record<string, string>) => void) => () => void
    }
  }
}

export {}
