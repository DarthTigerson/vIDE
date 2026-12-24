import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { LlamaLaunchConfig, LlamaInstallInfo } from './llama'
import type { AutocompleteRuntimeState, AutocompleteSource } from './autocomplete/types'

contextBridge.exposeInMainWorld('api', {
  readDir: (path: string) => ipcRenderer.invoke('fs:readDir', path),
  readFile: (path: string) => ipcRenderer.invoke('fs:readFile', path),
  readImageDataUrl: (path: string) => ipcRenderer.invoke('fs:readImageDataUrl', path),
  readImagePngDataUrl: (path: string) => ipcRenderer.invoke('fs:readImagePngDataUrl', path),
  readFileBytes: (path: string) => ipcRenderer.invoke('fs:readFileBytes', path),
  pathExists: (path: string) => ipcRenderer.invoke('fs:exists', path),
  getHomeDir: () => ipcRenderer.invoke('fs:homeDir'),
  writeFile: (path: string, content: string) =>
    ipcRenderer.invoke('fs:writeFile', path, content),
  saveFileDialog: (defaultPath?: string): Promise<string | null> =>
    ipcRenderer.invoke('dialog:saveFile', { defaultPath }),
  setUnsavedState: (state: { dirty: number; neverSaved: number }) =>
    ipcRenderer.send('window:setUnsavedState', state),
  mkdir: (path: string) => ipcRenderer.invoke('fs:mkdir', path),
  renamePath: (from: string, to: string) => ipcRenderer.invoke('fs:rename', from, to),
  trashPath: (path: string) => ipcRenderer.invoke('fs:trash', path),
  copyInto: (source: string, destDir: string) => ipcRenderer.invoke('fs:copyInto', source, destDir),
  moveInto: (source: string, destDir: string) => ipcRenderer.invoke('fs:moveInto', source, destDir),
  writeClipboardFiles: (paths: string[], mode: 'copy' | 'cut') =>
    ipcRenderer.invoke('clipboard:writeFiles', paths, mode),
  readClipboardFiles: () => ipcRenderer.invoke('clipboard:readFiles'),
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  revealInFinder: (path: string) => ipcRenderer.invoke('fs:revealInFinder', path),
  listAllFiles: (root: string) => ipcRenderer.invoke('fs:listAllFiles', root),
  searchText: (root: string, query: string, caseSensitive: boolean) =>
    ipcRenderer.invoke('fs:searchText', root, query, caseSensitive),
  searchStart: (searchId: string, root: string, options: unknown) =>
    ipcRenderer.send('search:start', searchId, root, options),
  searchCancel: (searchId: string) => ipcRenderer.send('search:cancel', searchId),
  onSearchResults: (cb: (batch: unknown) => void) => {
    const handler = (_e: unknown, batch: unknown) => cb(batch)
    ipcRenderer.on('search:results', handler)
    return () => ipcRenderer.removeListener('search:results', handler)
  },
  onSearchDone: (cb: (done: unknown) => void) => {
    const handler = (_e: unknown, done: unknown) => cb(done)
    ipcRenderer.on('search:done', handler)
    return () => ipcRenderer.removeListener('search:done', handler)
  },
  openFolder: () => ipcRenderer.invoke('dialog:openFolder'),
  openFile: (opts: { defaultPath?: string; filters?: { name: string; extensions: string[] }[] }) => ipcRenderer.invoke('dialog:openFile', opts),
  getSystemMemoryUsage: () => ipcRenderer.invoke('system:getMemoryUsage'),
  getMemoryBreakdown: () => ipcRenderer.invoke('system:getMemoryBreakdown'),
  getBatteryStatus: () => ipcRenderer.invoke('system:getBattery'),
  fsWatchRoot: (cwd: string | null) => ipcRenderer.send('fs:watchRoot', cwd),
  onFsChanged: (cb: (cwd: string, paths?: string[]) => void) => {
    const handler = (_: Electron.IpcRendererEvent, cwd: string, paths?: string[]) => cb(cwd, paths)
    ipcRenderer.on('fs:changed', handler)
    return () => ipcRenderer.removeListener('fs:changed', handler)
  },

  gitBranch: (cwd: string) => ipcRenderer.invoke('git:branch', cwd),
  gitAheadBehind: (cwd: string) => ipcRenderer.invoke('git:aheadBehind', cwd),
  gitStatus: (cwd: string) => ipcRenderer.invoke('git:status', cwd),
  gitListIgnored: (cwd: string) => ipcRenderer.invoke('git:listIgnored', cwd),
  gitStage: (cwd: string, paths: string[]) => ipcRenderer.invoke('git:stage', cwd, paths),
  gitUnstage: (cwd: string, paths: string[]) => ipcRenderer.invoke('git:unstage', cwd, paths),
  gitStageAll: (cwd: string) => ipcRenderer.invoke('git:stageAll', cwd),
  gitUnstageAll: (cwd: string) => ipcRenderer.invoke('git:unstageAll', cwd),
  gitDiscard: (cwd: string, path: string) => ipcRenderer.invoke('git:discard', cwd, path),
  gitDiscardAll: (cwd: string) => ipcRenderer.invoke('git:discardAll', cwd),
  gitCommit: (cwd: string, message: string, noVerify?: boolean) =>
    ipcRenderer.invoke('git:commit', cwd, message, noVerify),
  gitDiff: (cwd: string, path: string, staged: boolean) =>
    ipcRenderer.invoke('git:diff', cwd, path, staged),
  gitFileAtHead: (cwd: string, path: string) => ipcRenderer.invoke('git:fileAtHead', cwd, path),
  gitCommitDiff: (cwd: string, hash: string, path: string) =>
    ipcRenderer.invoke('git:commitDiff', cwd, hash, path),
  gitRunCommand: (id: string, cwd: string, action: string, payload?: unknown) =>
    ipcRenderer.invoke('git:runCommand', id, cwd, action, payload),
  onGitLogData: (cb: (id: string, data: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string, data: string) => cb(id, data)
    ipcRenderer.on('git:log:data', handler)
    return () => ipcRenderer.removeListener('git:log:data', handler)
  },
  onGitLogExit: (cb: (id: string, code: number) => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string, code: number) => cb(id, code)
    ipcRenderer.on('git:log:exit', handler)
    return () => ipcRenderer.removeListener('git:log:exit', handler)
  },
  gitLogResize: (cols: number, rows: number) => ipcRenderer.send('git:log:resize', cols, rows),
  gitGraph: (cwd: string, offset?: number, limit?: number) => ipcRenderer.invoke('git:graph', cwd, offset, limit),
  gitBranches: (cwd: string) => ipcRenderer.invoke('git:branches', cwd),
  gitDefaultBranch: (cwd: string) => ipcRenderer.invoke('git:defaultBranch', cwd),
  gitBranchList: (cwd: string) => ipcRenderer.invoke('git:branchList', cwd),
  gitBranchDiff: (cwd: string, source: string, target: string, offset?: number, limit?: number) =>
    ipcRenderer.invoke('git:branchDiff', cwd, source, target, offset, limit),
  gitShowStat: (cwd: string, hash: string) => ipcRenderer.invoke('git:showStat', cwd, hash),
  gitFetchSilent: (cwd: string) => ipcRenderer.invoke('git:fetchSilent', cwd),
  gitStagedDiff: (cwd: string) => ipcRenderer.invoke('git:stagedDiff', cwd) as Promise<string>,
  gitDiscoverRepos: (root: string, maxDepth?: number) =>
    ipcRenderer.invoke('git:discoverRepos', root, maxDepth) as Promise<string[]>,
  gitWatchRoot: (cwd: string | null) => ipcRenderer.send('git:watchRoot', cwd),
  onGitChanged: (cb: (cwd: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, cwd: string) => cb(cwd)
    ipcRenderer.on('git:changed', handler)
    return () => ipcRenderer.removeListener('git:changed', handler)
  },
  gitBlame: (cwd: string, path: string) => ipcRenderer.invoke('git:blame', cwd, path),

  termSpawn: (id: string, cwd?: string) => ipcRenderer.invoke('term:spawn', id, cwd),
  termKill: (id: string) => ipcRenderer.invoke('term:kill', id),
  termWrite: (id: string, data: string) => ipcRenderer.send('term:write', id, data),
  termResize: (id: string, cols: number, rows: number) =>
    ipcRenderer.send('term:resize', id, cols, rows),
  onTermData: (cb: (id: string, data: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string, data: string) => cb(id, data)
    ipcRenderer.on('term:data', handler)
    return () => ipcRenderer.removeListener('term:data', handler)
  },
  onTermExit: (cb: (id: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string) => cb(id)
    ipcRenderer.on('term:exit', handler)
    return () => ipcRenderer.removeListener('term:exit', handler)
  },

  claudeSpawn: (cwd: string, instanceId: string, mode?: 'new' | 'continue' | 'resume', kind?: string, codexAgents?: boolean) =>
    ipcRenderer.invoke('claude:spawn', cwd, instanceId, mode, kind, codexAgents),
  claudeWrite: (instanceId: string, data: string) =>
    ipcRenderer.send('claude:write', instanceId, data),
  claudeResize: (instanceId: string, cols: number, rows: number) =>
    ipcRenderer.send('claude:resize', instanceId, cols, rows),
  claudeChatSpawn: (cwd: string, instanceId: string, kind?: string, codexAgents?: boolean) =>
    ipcRenderer.invoke('claude:chat-spawn', cwd, instanceId, kind, codexAgents),
  claudeChatContinue: (cwd: string, instanceId: string, kind?: string, codexAgents?: boolean, sessionId?: string) =>
    ipcRenderer.invoke('claude:chat-continue', cwd, instanceId, kind, codexAgents, sessionId),
  claudeChatSessions: (cwd: string) => ipcRenderer.invoke('claude:chat-sessions', cwd),
  claudeChatSend: (instanceId: string, text: string, attachments: unknown[]) =>
    ipcRenderer.send('claude:chat-send', instanceId, text, attachments),
  claudeChatAnswer: (instanceId: string, askId: string, answer: unknown) =>
    ipcRenderer.send('claude:chat-answer', instanceId, askId, answer),
  claudeChatControl: (instanceId: string, control: unknown) =>
    ipcRenderer.send('claude:chat-control', instanceId, control),
  onClaudeChat: (cb: (instanceId: string, event: unknown) => void) => {
    const handler = (_: unknown, instanceId: string, event: unknown) => cb(instanceId, event)
    ipcRenderer.on('claude:chat', handler)
    return () => ipcRenderer.removeListener('claude:chat', handler)
  },
  claudeKill: (instanceId: string) =>
    ipcRenderer.send('claude:kill', instanceId),
  onClaudeData: (cb: (instanceId: string, data: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, instanceId: string, data: string) => cb(instanceId, data)
    ipcRenderer.on('claude:data', handler)
    return () => ipcRenderer.removeListener('claude:data', handler)
  },
  onClaudeSubagents: (cb: (instanceId: string, agents: unknown[]) => void) => {
    const handler = (_: unknown, instanceId: string, agents: unknown[]) => cb(instanceId, agents)
    ipcRenderer.on('claude:subagents', handler)
    return () => ipcRenderer.removeListener('claude:subagents', handler)
  },
  onClaudeBusy: (cb: (instanceId: string, busy: boolean) => void) => {
    const handler = (_: unknown, instanceId: string, busy: boolean) => cb(instanceId, busy)
    ipcRenderer.on('claude:busy', handler)
    return () => ipcRenderer.removeListener('claude:busy', handler)
  },
  onClaudeDone: (cb: (instanceId: string) => void) => {
    const handler = (_: unknown, instanceId: string) => cb(instanceId)
    ipcRenderer.on('claude:done', handler)
    return () => ipcRenderer.removeListener('claude:done', handler)
  },
  onClaudeApproval: (cb: (instanceId: string) => void) => {
    const handler = (_: unknown, instanceId: string) => cb(instanceId)
    ipcRenderer.on('claude:approval', handler)
    return () => ipcRenderer.removeListener('claude:approval', handler)
  },
  onBrowserOpenExternalUrl: (cb: (url: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, url: string) => cb(url)
    ipcRenderer.on('browser:open-external-url', handler)
    return () => ipcRenderer.removeListener('browser:open-external-url', handler)
  },
  onOpenClaudeBrowserTab: (cb: (url: string, tabId?: string, label?: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, url: string, tabId?: string, label?: string) => cb(url, tabId, label)
    ipcRenderer.on('browser:open-claude-tab', handler)
    return () => ipcRenderer.removeListener('browser:open-claude-tab', handler)
  },

  // The Meet (VIDE-179): agent browser tabs are offscreen pages shown as tiles.
  meetList: (mainSessionId?: string) => ipcRenderer.invoke('meet:list', mainSessionId),
  meetWatch: (tabIds: string[], fps: number) => ipcRenderer.invoke('meet:watch', tabIds, fps),
  meetOpenCopy: (tabId: string) => ipcRenderer.invoke('meet:open-copy', tabId),
  meetSetHeld: (tabId: string, held: boolean) => ipcRenderer.invoke('meet:set-held', tabId, held),
  meetInput: (tabId: string, input: unknown) => ipcRenderer.send('meet:input', tabId, input),
  onMeetTabs: (cb: (tabs: unknown[]) => void) => {
    const handler = (_: Electron.IpcRendererEvent, tabs: unknown[]) => cb(tabs)
    ipcRenderer.on('meet:tabs', handler)
    return () => ipcRenderer.removeListener('meet:tabs', handler)
  },
  onMeetFrame: (cb: (frame: unknown) => void) => {
    const handler = (_: Electron.IpcRendererEvent, frame: unknown) => cb(frame)
    ipcRenderer.on('meet:frame', handler)
    return () => ipcRenderer.removeListener('meet:frame', handler)
  },
  onMeetActivity: (cb: (activity: unknown) => void) => {
    const handler = (_: Electron.IpcRendererEvent, activity: unknown) => cb(activity)
    ipcRenderer.on('meet:activity', handler)
    return () => ipcRenderer.removeListener('meet:activity', handler)
  },

  mobileStart: () => ipcRenderer.invoke('mobile:start'),
  mobileStop: () => ipcRenderer.invoke('mobile:stop'),
  mobileGetState: () => ipcRenderer.invoke('mobile:getState'),
  mobileAddDevice: () => ipcRenderer.invoke('mobile:addDevice'),
  mobileSelectInterface: (address: string) => ipcRenderer.invoke('mobile:selectInterface', address),
  mobileDisconnectDevice: (id: string) => ipcRenderer.invoke('mobile:disconnectDevice', id),
  mobileDisconnectAll: () => ipcRenderer.invoke('mobile:disconnectAll'),
  mobileSetDisplay: (theme: string, font: string) => ipcRenderer.send('mobile:setDisplay', theme, font),
  mobileSetDefaultMode: (mode: 'graph' | 'vide' | null) => ipcRenderer.send('mobile:setDefaultMode', mode),
  onMobileState: (cb: (state: import('./mobile').MobileState) => void) => {
    const handler = (_: Electron.IpcRendererEvent, state: import('./mobile').MobileState) => cb(state)
    ipcRenderer.on('mobile:state', handler)
    return () => ipcRenderer.removeListener('mobile:state', handler)
  },

  usageAcquire: () => ipcRenderer.invoke('usage:acquire'),
  usageRelease: () => ipcRenderer.invoke('usage:release'),
  usageGetLatest: () => ipcRenderer.invoke('usage:getLatest'),
  usageGetRange: (fromTs: number, toTs: number, maxPoints?: number) =>
    ipcRenderer.invoke('usage:getRange', fromTs, toTs, maxPoints) as Promise<import('./usagePoller').UsageSnapshot[]>,
  usageGetPassiveEnabled: () => ipcRenderer.invoke('usage:getPassiveEnabled'),
  usageSetPassiveEnabled: (enabled: boolean) => ipcRenderer.invoke('usage:setPassiveEnabled', enabled),
  onUsageUpdate: (cb: (latest: import('./usagePoller').LatestUsage | null) => void) => {
    const handler = (_: Electron.IpcRendererEvent, latest: import('./usagePoller').LatestUsage | null) => cb(latest)
    ipcRenderer.on('usage:update', handler)
    return () => ipcRenderer.removeListener('usage:update', handler)
  },

  updateGetLatest: () => ipcRenderer.invoke('update:getLatest'),
  updateGetStatus: () => ipcRenderer.invoke('update:getStatus'),
  updateCheck: () => ipcRenderer.invoke('update:check'),
  storeGetRegistry: (refresh = false) =>
    ipcRenderer.invoke('store:getRegistry', refresh) as Promise<import('./store').RegistryState>,
  onStoreChanged: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('store:changed', handler)
    return () => ipcRenderer.removeListener('store:changed', handler)
  },
  storeGetReadme: (id: string) => ipcRenderer.invoke('store:getReadme', id) as Promise<import('./store').ReadmeResult>,
  storeTakePendingOpen: () =>
    ipcRenderer.invoke('store:takePendingOpen') as Promise<{ kind: 'store'; id: string | null } | null>,
  onStoreOpen: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('store:open', handler)
    return () => ipcRenderer.removeListener('store:open', handler)
  },
  appsPickPackage: () =>
    ipcRenderer.invoke('apps:pickPackage') as Promise<import('./apps/appHost').PickResult>,
  appsInstallPackage: (token: string) =>
    ipcRenderer.invoke('apps:installPackage', token) as Promise<import('./apps/appHost').InstallOutcome>,
  appsDiscardPackage: (token: string) => ipcRenderer.invoke('apps:discardPackage', token) as Promise<void>,
  appsList: () => ipcRenderer.invoke('apps:list') as Promise<import('./apps/appTypes').AppInfo[]>,
  appsInstall: (id: string) => ipcRenderer.invoke('apps:install', id) as Promise<import('./apps/appHost').InstallOutcome>,
  appsUninstall: (id: string) => ipcRenderer.invoke('apps:uninstall', id) as Promise<{ ok: true } | { ok: false; error: string }>,
  appsSetEnabled: (id: string, enabled: boolean) => ipcRenderer.invoke('apps:setEnabled', id, enabled) as Promise<{ ok: true } | { ok: false; error: string }>,
  appsCall: (appId: string, method: string, payload?: unknown) => ipcRenderer.invoke('apps:call', appId, method, payload) as Promise<unknown>,
  appsIsDev: () => ipcRenderer.invoke('apps:isDev') as Promise<boolean>,
  appsLoadDevFolder: () => ipcRenderer.invoke('apps:loadDevFolder') as Promise<{ ok: true; id: string } | { ok: false; error: string }>,
  appsUnloadDev: (id: string) => ipcRenderer.invoke('apps:unloadDev', id) as Promise<void>,
  appsRestart: () => ipcRenderer.invoke('apps:restart') as Promise<void>,
  onAppsEvent: (cb: (appId: string, event: string, payload: unknown) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, appId: string, event: string, payload: unknown) => cb(appId, event, payload)
    ipcRenderer.on('apps:event', handler)
    return () => ipcRenderer.removeListener('apps:event', handler)
  },
  onAppsChanged: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('apps:changed', handler)
    return () => ipcRenderer.removeListener('apps:changed', handler)
  },
  updateRestart: () => ipcRenderer.send('update:restart'),
  restartApp: () => ipcRenderer.send('app:restart'),
  updateRun: () => ipcRenderer.invoke('update:run'),
  updateGetRemoteChangelog: (version: string) => ipcRenderer.invoke('update:getRemoteChangelog', version),
  onUpdateOutput: (cb: (out: import('./updateRunner').UpdateOutputLine) => void) => {
    const handler = (_: Electron.IpcRendererEvent, out: import('./updateRunner').UpdateOutputLine) => cb(out)
    ipcRenderer.on('update:output', handler)
    return () => ipcRenderer.removeListener('update:output', handler)
  },
  onUpdateExit: (cb: (code: number) => void) => {
    const handler = (_: Electron.IpcRendererEvent, code: number) => cb(code)
    ipcRenderer.on('update:exit', handler)
    return () => ipcRenderer.removeListener('update:exit', handler)
  },
  getChangelogForVersion: (version: string) => ipcRenderer.invoke('changelog:getForVersion', version),
  getChangelogReleases: () => ipcRenderer.invoke('changelog:getReleases'),
  onUpdateAvailable: (cb: (info: import('./updateChecker').UpdateInfo | null) => void) => {
    const handler = (_: Electron.IpcRendererEvent, info: import('./updateChecker').UpdateInfo | null) => cb(info)
    ipcRenderer.on('update:available', handler)
    return () => ipcRenderer.removeListener('update:available', handler)
  },
  onUpdateUpToDate: (cb: (version: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, version: string) => cb(version)
    ipcRenderer.on('update:upToDate', handler)
    return () => ipcRenderer.removeListener('update:upToDate', handler)
  },

  bridgeSend: (cwd: string, messages: unknown[], agentMode: boolean, settings: unknown, sessionId: string) =>
    ipcRenderer.send('bridge:send', { cwd, messages, agentMode, settings, sessionId }),
  bridgeApprove: (toolCallId: string, sessionId: string) => ipcRenderer.send('bridge:approve', toolCallId, sessionId),
  bridgeReject: (toolCallId: string, sessionId: string) => ipcRenderer.send('bridge:reject', toolCallId, sessionId),
  bridgeCancel: (sessionId: string) => ipcRenderer.send('bridge:cancel', sessionId),
  bridgeSetReasoningEffort: (effort: string, sessionId: string) => ipcRenderer.send('bridge:setReasoningEffort', effort, sessionId),
  bridgeTestConnection: (settings: unknown) => ipcRenderer.invoke('bridge:testConnection', settings),
  bridgeCompact: (payload: unknown) => ipcRenderer.invoke('bridge:compact', payload),
  bridgeGetSettings: () => ipcRenderer.invoke('bridge:getSettings'),
  bridgeSetSettings: (settings: unknown) => ipcRenderer.invoke('bridge:setSettings', settings),
  onBridgeEvent: (cb: (event: import('./bridge').BridgeSessionEvent) => void) => {
    const handler = (_: Electron.IpcRendererEvent, event: import('./bridge').BridgeSessionEvent) => cb(event)
    ipcRenderer.on('bridge:event', handler)
    return () => ipcRenderer.removeListener('bridge:event', handler)
  },

  onMenuOpenProject: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:openProject', handler)
    return () => ipcRenderer.removeListener('menu:openProject', handler)
  },
  getInitialProject: () => ipcRenderer.invoke('window:getInitialProject'),
  onMenuCloseActiveTab: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:closeActiveTab', handler)
    return () => ipcRenderer.removeListener('menu:closeActiveTab', handler)
  },
  onMenuZoomIn: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:zoomIn', handler)
    return () => ipcRenderer.removeListener('menu:zoomIn', handler)
  },
  onMenuZoomOut: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:zoomOut', handler)
    return () => ipcRenderer.removeListener('menu:zoomOut', handler)
  },
  onMenuResetZoom: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:resetZoom', handler)
    return () => ipcRenderer.removeListener('menu:resetZoom', handler)
  },
  onMenuOpenSettings: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:openSettings', handler)
    return () => ipcRenderer.removeListener('menu:openSettings', handler)
  },
  onMenuNewFile: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:newFile', handler)
    return () => ipcRenderer.removeListener('menu:newFile', handler)
  },
  onMenuNewFolder: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:newFolder', handler)
    return () => ipcRenderer.removeListener('menu:newFolder', handler)
  },
  onMenuNewBrowserTab: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:newBrowserTab', handler)
    return () => ipcRenderer.removeListener('menu:newBrowserTab', handler)
  },
  onMenuNewTerminal: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:newTerminal', handler)
    return () => ipcRenderer.removeListener('menu:newTerminal', handler)
  },
  onMenuReloadActive: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:reloadActive', handler)
    return () => ipcRenderer.removeListener('menu:reloadActive', handler)
  },
  onMenuReopenClosedTab: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:reopenClosedTab', handler)
    return () => ipcRenderer.removeListener('menu:reopenClosedTab', handler)
  },
  onMenuSave: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:save', handler)
    return () => ipcRenderer.removeListener('menu:save', handler)
  },
  onMenuFind: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:find', handler)
    return () => ipcRenderer.removeListener('menu:find', handler)
  },
  onMenuFindInFiles: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:findInFiles', handler)
    return () => ipcRenderer.removeListener('menu:findInFiles', handler)
  },
  onMenuToggleSidebar: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:toggleSidebar', handler)
    return () => ipcRenderer.removeListener('menu:toggleSidebar', handler)
  },
  onMenuCommandPalette: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:commandPalette', handler)
    return () => ipcRenderer.removeListener('menu:commandPalette', handler)
  },
  onMenuActionPalette: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:actionPalette', handler)
    return () => ipcRenderer.removeListener('menu:actionPalette', handler)
  },
  onMenuToggleClaudeChat: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:toggleClaudeChat', handler)
    return () => ipcRenderer.removeListener('menu:toggleClaudeChat', handler)
  },
  onMenuRecentProjectsPalette: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('menu:recentProjectsPalette', handler)
    return () => ipcRenderer.removeListener('menu:recentProjectsPalette', handler)
  },

  openProjectInNewWindow: (path: string) => ipcRenderer.invoke('window:openInNewWindow', path),
  focusProjectIfOpen: (path: string) => ipcRenderer.invoke('window:focusProjectIfOpen', path),

  devtoolsAttach: (targetId: number, hostId: number) =>
    ipcRenderer.invoke('devtools:attach', targetId, hostId),
  devtoolsDetach: (targetId: number) => ipcRenderer.invoke('devtools:detach', targetId),

  browserViewCreate: (id: string, url: string) => ipcRenderer.invoke('browserView:create', id, url),
  browserViewSetBounds: (id: string, bounds: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.invoke('browserView:setBounds', id, bounds),
  browserViewSetVisible: (id: string, visible: boolean) =>
    ipcRenderer.invoke('browserView:setVisible', id, visible),
  browserViewCapture: (id: string) => ipcRenderer.invoke('browserView:capture', id),
  browserViewSaveScreenshot: (id: string) => ipcRenderer.invoke('browserView:saveScreenshot', id),
  browserViewPageInfo: (id: string) => ipcRenderer.invoke('browserView:pageInfo', id),
  browserViewNavigate: (id: string, url: string) => ipcRenderer.invoke('browserView:navigate', id, url),
  browserViewGoBack: (id: string) => ipcRenderer.invoke('browserView:goBack', id),
  browserViewGoForward: (id: string) => ipcRenderer.invoke('browserView:goForward', id),
  browserViewReload: (id: string) => ipcRenderer.invoke('browserView:reload', id),
  browserViewZoomIn: (id: string) => ipcRenderer.invoke('browserView:zoomIn', id),
  browserViewZoomOut: (id: string) => ipcRenderer.invoke('browserView:zoomOut', id),
  browserViewZoomReset: (id: string) => ipcRenderer.invoke('browserView:zoomReset', id),
  browserViewCanvasBoard: (id: string, command: 'zoomIn' | 'zoomOut' | 'reset' | 'fit' | 'state' | 'embed') =>
    ipcRenderer.invoke('browserView:canvasBoard', id, command),
  browserViewSetMobileMode: (
    id: string,
    enabled: boolean,
    device?: { width: number; height: number; pixelRatio: number }
  ) => ipcRenderer.invoke('browserView:setMobileMode', id, enabled, device),
  browserViewClearCache: (id: string) => ipcRenderer.invoke('browserView:clearCache', id),
  browserViewClearCookies: (id: string) => ipcRenderer.invoke('browserView:clearCookies', id),
  browserViewFind: (id: string, text: string, options?: { forward?: boolean; findNext?: boolean }) =>
    ipcRenderer.invoke('browserView:find', id, text, options),
  browserViewStopFind: (id: string, refocus?: boolean) => ipcRenderer.invoke('browserView:stopFind', id, refocus),
  browserViewDestroy: (id: string) => ipcRenderer.invoke('browserView:destroy', id),
  onBrowserViewEvent: (cb: (id: string, event: import('./browserViews').BrowserViewEvent) => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string, event: import('./browserViews').BrowserViewEvent) =>
      cb(id, event)
    ipcRenderer.on('browserView:event', handler)
    return () => ipcRenderer.removeListener('browserView:event', handler)
  },

  sessionLoad: (projectRoot: string) => ipcRenderer.invoke('session:load', projectRoot),
  sessionSave: (projectRoot: string, data: unknown) =>
    ipcRenderer.invoke('session:save', projectRoot, data),

  recentProjectsList: () => ipcRenderer.invoke('recentProjects:list'),
  recentProjectsAdd: (path: string) => ipcRenderer.invoke('recentProjects:add', path),
  recentProjectsClear: () => ipcRenderer.invoke('recentProjects:clear'),

  todosListProjects: () => ipcRenderer.invoke('todos:listProjects'),
  todosCreateProject: (name: string, key: string) => ipcRenderer.invoke('todos:createProject', name, key),
  todosRenameProject: (id: string, name: string, key: string) =>
    ipcRenderer.invoke('todos:renameProject', id, name, key),
  todosTrashProject: (id: string) => ipcRenderer.invoke('todos:trashProject', id),
  todosRestoreProject: (id: string) => ipcRenderer.invoke('todos:restoreProject', id),
  todosListTodos: (projectId: string) => ipcRenderer.invoke('todos:listTodos', projectId),
  todosCreateTodo: (projectId: string, title: string) => ipcRenderer.invoke('todos:createTodo', projectId, title),
  todosUpdateTodo: (id: string, patch: unknown) => ipcRenderer.invoke('todos:updateTodo', id, patch),
  todosReorderTodo: (id: string, status: string, beforeId: string | null) =>
    ipcRenderer.invoke('todos:reorderTodo', id, status, beforeId),
  todosArchiveTodo: (id: string, archived: boolean) => ipcRenderer.invoke('todos:archiveTodo', id, archived),
  todosArchiveTodos: (ids: string[], archived: boolean) =>
    ipcRenderer.invoke('todos:archiveTodos', ids, archived),
  todosDeleteTodo: (id: string) => ipcRenderer.invoke('todos:deleteTodo', id),
  todosAddComment: (todoId: string, body: string, attachments?: string[]) =>
    ipcRenderer.invoke('todos:addComment', todoId, body, attachments),
  todosSaveAttachment: (dataUrl: string) => ipcRenderer.invoke('todos:saveAttachment', dataUrl),
  todosReadAttachmentDataUrl: (id: string) => ipcRenderer.invoke('todos:readAttachmentDataUrl', id),
  todosMcpEnable: () => ipcRenderer.invoke('todos:mcp:enable'),
  todosMcpDisable: () => ipcRenderer.invoke('todos:mcp:disable'),
  onTodosChanged: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('todos:changed', handler)
    return () => ipcRenderer.removeListener('todos:changed', handler)
  },

  onNotesChanged: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('notes:changed', handler)
    return () => ipcRenderer.removeListener('notes:changed', handler)
  },

  notesGetRoot: () => ipcRenderer.invoke('notes:getRoot'),
  notesCreateNote: (dirPath: string, name: string) => ipcRenderer.invoke('notes:createNote', dirPath, name),
  notesCreateFolder: (dirPath: string, name: string) => ipcRenderer.invoke('notes:createFolder', dirPath, name),
  notesRenameEntry: (oldPath: string, newName: string, isNote: boolean) =>
    ipcRenderer.invoke('notes:renameEntry', oldPath, newName, isNote),
  notesSearch: (query: string) => ipcRenderer.invoke('notes:search', query),
  notesReadDir: (dirPath: string) => ipcRenderer.invoke('notes:readDir', dirPath),
  notesMcpEnable: () => ipcRenderer.invoke('notes:mcp:enable'),
  notesMcpDisable: () => ipcRenderer.invoke('notes:mcp:disable'),
  canvasMcpEnable: () => ipcRenderer.invoke('canvas:mcp:enable'),
  canvasMcpDisable: () => ipcRenderer.invoke('canvas:mcp:disable'),
  canvasList: () => ipcRenderer.invoke('canvas:list'),
  canvasThumbnail: (id: string, version: number) => ipcRenderer.invoke('canvas:thumbnail', id, version),
  canvasDelete: (id: string) => ipcRenderer.invoke('canvas:delete', id),
  canvasResetPermissions: (id?: string) => ipcRenderer.invoke('canvas:resetPermissions', id),
  canvasSetTheme: (theme: Record<string, string | boolean>) => ipcRenderer.send('canvas:theme', theme),
  canvasVersions: (id: string) => ipcRenderer.invoke('canvas:versions', id),
  canvasRestore: (id: string, n: number) => ipcRenderer.invoke('canvas:restore', id, n),
  canvasExport: (id: string, version: number | null, format: 'pdf' | 'pptx') => ipcRenderer.invoke('canvas:export', id, version, format),
  canvasPin: (id: string, pinned: boolean) => ipcRenderer.invoke('canvas:pin', id, pinned),
  canvasShare: (id: string) => ipcRenderer.invoke('canvas:share', id),
  canvasUnshare: (id: string) => ipcRenderer.invoke('canvas:unshare', id),
  canvasShares: () => ipcRenderer.invoke('canvas:shares'),
  scriptsList: () => ipcRenderer.invoke('scripts:list'),
  scriptsCreate: (input: unknown) => ipcRenderer.invoke('scripts:create', input),
  scriptsUpdate: (id: string, patch: unknown) => ipcRenderer.invoke('scripts:update', id, patch),
  scriptsDelete: (id: string) => ipcRenderer.invoke('scripts:delete', id),
  scriptsTags: () => ipcRenderer.invoke('scripts:tags'),
  scriptsTagAdd: (id: string, projectRoot: string) => ipcRenderer.invoke('scripts:tagAdd', id, projectRoot),
  scriptsTagRemove: (id: string, projectRoot: string) => ipcRenderer.invoke('scripts:tagRemove', id, projectRoot),
  scriptsMcpEnable: () => ipcRenderer.invoke('scripts:mcp:enable'),
  scriptsMcpDisable: () => ipcRenderer.invoke('scripts:mcp:disable'),
  onScriptRunRequest: (cb: (req: { terminalId: string; scriptId: string; command: string }) => void) => {
    const handler = (_e: unknown, req: { terminalId: string; scriptId: string; command: string }) => cb(req)
    ipcRenderer.on('scripts:run-request', handler)
    return () => ipcRenderer.removeListener('scripts:run-request', handler)
  },
  onVideAgentOpen: (cb: (request: unknown) => void) => {
    const handler = (_e: unknown, request: unknown) => cb(request)
    ipcRenderer.on('vide-agent:open', handler)
    return () => ipcRenderer.removeListener('vide-agent:open', handler)
  },
  onVideAgentClose: (cb: (id: string) => void) => {
    const handler = (_e: unknown, id: string) => cb(id)
    ipcRenderer.on('vide-agent:close', handler)
    return () => ipcRenderer.removeListener('vide-agent:close', handler)
  },
  onScriptsChanged: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('scripts:changed', handler)
    return () => ipcRenderer.removeListener('scripts:changed', handler)
  },
  browserMcpEnable: () => ipcRenderer.invoke('browser:mcp:enable'),
  browserMcpDisable: () => ipcRenderer.invoke('browser:mcp:disable'),
  mcpCatalog: () => ipcRenderer.invoke('mcp:catalog'),

  setWindowTitle: (root: string) => ipcRenderer.send('window:setTitle', root),

  autocompleteComplete: (req: { prefix: string; suffix: string; filePath?: string; extra?: { filename: string; text: string }[] }) =>
    ipcRenderer.invoke('autocomplete:complete', req) as Promise<string | null>,
  autocompleteConfigure: (source: AutocompleteSource | null) =>
    ipcRenderer.invoke('autocomplete:configure', source) as Promise<AutocompleteRuntimeState>,
  autocompleteStart: (force?: boolean) => ipcRenderer.invoke('autocomplete:start', force) as Promise<void>,
  autocompleteStop: () => ipcRenderer.invoke('autocomplete:stop') as Promise<void>,
  autocompleteGetState: () => ipcRenderer.invoke('autocomplete:getState') as Promise<AutocompleteRuntimeState>,
  onAutocompleteState: (cb: (state: AutocompleteRuntimeState) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, state: AutocompleteRuntimeState) => cb(state)
    ipcRenderer.on('autocomplete:state', handler)
    return () => ipcRenderer.removeListener('autocomplete:state', handler)
  },

  commitMessageGenerate: (diff: string, model: import('./textModelTypes').TextModel, customPrompt: string, rocky: boolean) =>
    ipcRenderer.invoke('commitMessage:generate', diff, model, customPrompt, rocky) as Promise<
      { message: string } | { error: 'auth' | 'failed'; reason?: string }
    >,
  codexModels: () => ipcRenderer.invoke('codex:models') as Promise<import('./textModelTypes').CodexModelInfo[]>,

  inlineEditStart: (payload: import('./inlineEdit').InlineEditStartPayload) =>
    ipcRenderer.send('inlineEdit:start', payload),
  inlineEditCancel: () => ipcRenderer.send('inlineEdit:cancel'),
  onInlineEditEvent: (cb: (event: import('./inlineEdit').InlineEditEvent) => void) => {
    const handler = (_: Electron.IpcRendererEvent, event: import('./inlineEdit').InlineEditEvent) => cb(event)
    ipcRenderer.on('inlineEdit:event', handler)
    return () => ipcRenderer.removeListener('inlineEdit:event', handler)
  },

  lspListInstalled: () => ipcRenderer.invoke('lsp:listInstalled'),
  lspInstall: (id: string) => ipcRenderer.invoke('lsp:install', id),
  lspUninstall: (id: string) => ipcRenderer.invoke('lsp:uninstall', id),
  lspAdopt: (id: string) => ipcRenderer.invoke('lsp:adopt', id),
  onLspChanged: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('lsp:changed', handler)
    return () => ipcRenderer.removeListener('lsp:changed', handler)
  },
  lspSetEnabled: (id: string, enabled: boolean) => ipcRenderer.send('lsp:setEnabled', id, enabled),
  lspGetDefinition: (params: {
    language: string
    projectRoot: string
    filePath: string
    content: string
    line: number
    column: number
  }) => ipcRenderer.invoke('lsp:getDefinition', params),
  lspGetCompletion: (params: {
    language: string
    projectRoot: string
    filePath: string
    content: string
    line: number
    column: number
  }) => ipcRenderer.invoke('lsp:getCompletion', params),
  lspGetHover: (params: {
    language: string
    projectRoot: string
    filePath: string
    content: string
    line: number
    column: number
  }) => ipcRenderer.invoke('lsp:getHover', params),
  onLspInstallData: (cb: (id: string, chunk: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string, chunk: string) => cb(id, chunk)
    ipcRenderer.on('lsp:install:data', handler)
    return () => ipcRenderer.removeListener('lsp:install:data', handler)
  },
  onLspInstallExit: (cb: (id: string, code: number) => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string, code: number) => cb(id, code)
    ipcRenderer.on('lsp:install:exit', handler)
    return () => ipcRenderer.removeListener('lsp:install:exit', handler)
  },

  onboardingGetStatus: () => ipcRenderer.invoke('onboarding:getStatus'),
  onboardingMarkComplete: () => ipcRenderer.invoke('onboarding:markComplete'),
  onboardingReset: () => ipcRenderer.invoke('onboarding:reset'),
  onboardingDetectCli: (bin: string) => ipcRenderer.invoke('onboarding:detectCli', bin),
  onboardingGetGitIdentity: () => ipcRenderer.invoke('onboarding:getGitIdentity'),
  onboardingSetGitIdentity: (name: string, email: string) =>
    ipcRenderer.invoke('onboarding:setGitIdentity', name, email),
  onboardingPrimeAutomationPermission: () => ipcRenderer.invoke('onboarding:primeAutomationPermission'),
  onboardingOpenAutomationSettings: () => ipcRenderer.invoke('onboarding:openAutomationSettings'),

  graphifyIsAvailable: () => ipcRenderer.invoke('graphify:isAvailable'),
  graphifyRun: (id: string, cwd: string) => ipcRenderer.invoke('graphify:run', id, cwd),
  graphifyReadGraph: (cwd: string) => ipcRenderer.invoke('graphify:readGraph', cwd),
  graphifyInstallClaudeSkill: (cwd: string) => ipcRenderer.invoke('graphify:installClaudeSkill', cwd),
  graphifyRepairHooksIfNeeded: (cwd: string) => ipcRenderer.invoke('graphify:repairHooksIfNeeded', cwd),
  graphifyNeedsClaudeSkill: (cwd: string) => ipcRenderer.invoke('graphify:needsClaudeSkill', cwd),
  graphifyNeedsGitignore: (cwd: string) => ipcRenderer.invoke('graphify:needsGitignore', cwd),
  graphifyAddToGitignore: (cwd: string) => ipcRenderer.invoke('graphify:addToGitignore', cwd),
  onGraphifyData: (cb: (id: string, data: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string, data: string) => cb(id, data)
    ipcRenderer.on('graphify:data', handler)
    return () => ipcRenderer.removeListener('graphify:data', handler)
  },
  onGraphifyExit: (cb: (id: string, code: number) => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string, code: number) => cb(id, code)
    ipcRenderer.on('graphify:exit', handler)
    return () => ipcRenderer.removeListener('graphify:exit', handler)
  },

  configRepoGetSettings: () => ipcRenderer.invoke('configRepo:getSettings'),
  configRepoSetSettings: (patch: unknown) => ipcRenderer.invoke('configRepo:setSettings', patch),
  configRepoConnect: (repoUrl: string, token: string) =>
    ipcRenderer.invoke('configRepo:connect', repoUrl, token),
  configRepoPull: (categories: unknown) => ipcRenderer.invoke('configRepo:pull', categories),
  configRepoPush: (data: unknown, lastSyncAt: number) => ipcRenderer.invoke('configRepo:push', data, lastSyncAt),
  configRepoCheckRemote: (lastSyncAt: number) => ipcRenderer.invoke('configRepo:checkRemote', lastSyncAt),
  configRepoGetSchemaVersion: () => ipcRenderer.invoke('configRepo:getSchemaVersion'),
  configRepoGetRemoteSchemaVersion: () => ipcRenderer.invoke('configRepo:getRemoteSchemaVersion'),
  configRepoSetGated: (value: boolean) => ipcRenderer.invoke('configRepo:setGated', value),
  onRemoteSettingsApplied: (cb: (kvMap: Record<string, string>) => void) => {
    const handler = (_e: unknown, kvMap: Record<string, string>) => cb(kvMap)
    ipcRenderer.on('configRepo:remoteSettings', handler)
    return () => ipcRenderer.removeListener('configRepo:remoteSettings', handler)
  },

  graphifyGetInstall: () => ipcRenderer.invoke('graphify:getInstall') as Promise<{ path: string | null; source: 'system' | null; downloadBytes: number | null }>,
  graphifyInstall: () => ipcRenderer.invoke('graphify:install') as Promise<{ ok: true; path: string } | { ok: false; error: string }>,
  onGraphifyInstallProgress: (cb: (received: number, total: number) => void) => {
    const handler = (_: Electron.IpcRendererEvent, received: number, total: number) => cb(received, total)
    ipcRenderer.on('graphify:installProgress', handler)
    return () => ipcRenderer.removeListener('graphify:installProgress', handler)
  },

  llamaIsAvailable: () => ipcRenderer.invoke('llama:isAvailable'),
  llamaStart: (id: string, cfg: LlamaLaunchConfig) => ipcRenderer.invoke('llama:start', id, cfg),
  llamaStop: (id: string) => ipcRenderer.invoke('llama:stop', id),
  llamaGetMemoryUsage: () => ipcRenderer.invoke('llama:getMemoryUsage') as Promise<number | null>,
  llamaGetLog: (id: string) => ipcRenderer.invoke('llama:getLog', id) as Promise<{ running: boolean; output: string } | null>,
  llamaGetInstall: () => ipcRenderer.invoke('llama:getInstall') as Promise<LlamaInstallInfo>,
  llamaInstall: () => ipcRenderer.invoke('llama:install') as Promise<{ ok: true; path: string } | { ok: false; error: string }>,
  onLlamaInstallProgress: (cb: (received: number, total: number) => void) => {
    const handler = (_: Electron.IpcRendererEvent, received: number, total: number) => cb(received, total)
    ipcRenderer.on('llama:installProgress', handler)
    return () => ipcRenderer.removeListener('llama:installProgress', handler)
  },
  onLlamaData: (cb: (id: string, data: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string, data: string) => cb(id, data)
    ipcRenderer.on('llama:data', handler)
    return () => ipcRenderer.removeListener('llama:data', handler)
  },
  onLlamaExit: (cb: (id: string, code: number) => void) => {
    const handler = (_: Electron.IpcRendererEvent, id: string, code: number) => cb(id, code)
    ipcRenderer.on('llama:exit', handler)
    return () => ipcRenderer.removeListener('llama:exit', handler)
  },
})
