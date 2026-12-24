// Channels intentionally never relayed to mobile clients, with reasons.
// A channel only belongs here if it's inherently tied to this specific
// desktop OS window (a native menu, a native file dialog) — anything that
// could plausibly work from a phone belongs in a channels/*.ts file instead.
export const EXCLUDED_CHANNELS = new Set<string>([
  // Streaming/PTY channels requiring per-connection state management
  'git:runCommand', 'git:log:resize',
  // Task 5 broadcaster already pushes git:changed/fs:changed to all connected clients regardless
  // of watched root; no per-connection registration point to wire this channel against
  'git:watchRoot', 'fs:watchRoot',
  // Panel search spawns ripgrep on this machine and pushes results to the requesting window
  // (search:results / search:done); same per-connection streaming gap as the channels above
  'search:start', 'search:cancel',

  // vSuite Store: installs apps into this desktop's vIDE; the Store UI is desktop-only in phase 1
  'store:getRegistry', 'store:getReadme', 'store:takePendingOpen',  // vide://store links target this desktop's windows
  'apps:pickPackage', 'apps:installPackage', 'apps:discardPackage',  // install-from-file: native open dialog on this desktop
  'apps:list', 'apps:install', 'apps:uninstall', 'apps:setEnabled', 'apps:call', 'apps:isDev', 'apps:loadDevFolder', 'apps:unloadDev', 'apps:restart',

  // Desktop-only native features
  'devtools:attach', 'devtools:detach',    // native developer tools
  'browserView:create', 'browserView:setBounds', 'browserView:setVisible', 'browserView:capture', 'browserView:saveScreenshot', 'browserView:pageInfo', 'browserView:navigate',
  'browserView:goBack', 'browserView:goForward', 'browserView:reload', 'browserView:zoomIn',
  'browserView:zoomOut', 'browserView:zoomReset', 'browserView:canvasBoard', 'browserView:setMobileMode', 'browserView:clearCache',
  'browserView:clearCookies', 'browserView:destroy', 'browserView:find', 'browserView:stopFind',  // native Electron BrowserView instances — composite ON THE MAC'S SCREEN, not visible to phone user
  'dialog:openFolder',  // native macOS/Linux folder picker — no phone equivalent
  'dialog:openFile',  // the same, for a file
  'dialog:openFile',  // native file picker — no phone equivalent
  'dialog:saveFile',  // native save-as picker — no phone equivalent
  'window:setUnsavedState',  // desktop window-close guard — the phone has no window to close
  'clipboard:writeFiles', 'clipboard:readFiles',  // the desktop's OS file clipboard (Finder/Nautilus interop) — meaningless to a phone
  'fs:readFileBytes',  // raw bytes don't survive the JSON relay; the phone shim rejects it
  'fs:revealInFinder',  // opens a Finder/file-manager window ON THE MAC'S SCREEN — nothing the phone user would see
  'menu:openProject', 'menu:closeActiveTab', 'menu:zoomIn', 'menu:zoomOut',
  'menu:resetZoom', 'menu:openSettings', 'menu:newFile', 'menu:newFolder',
  'menu:newTerminal', 'menu:reopenClosedTab', 'menu:save', 'menu:reloadActive',  // native Electron Menu events
  'window:getInitialProject', 'window:openInNewWindow', 'window:focusProjectIfOpen',  // desktop window management
  'system:getMemoryBreakdown',  // the desktop title bar's RAM hover panel — the phone UI has no title bar

  'mobile:start', 'mobile:stop', 'mobile:getState', 'mobile:addDevice', 'mobile:selectInterface',
  'mobile:disconnectDevice', 'mobile:disconnectAll', 'mobile:setDisplay', 'mobile:setDefaultMode',
  // Mobile server control — a mobile client doesn't control its own pairing server

  'meet:list', 'meet:watch', 'meet:open-copy', 'meet:set-held', 'meet:input', 'meet:tabs', 'meet:frame', 'meet:activity',
  // Agent Meet (VIDE-179) — desktop-only for now: JPEG frames of the agents' offscreen pages for the browser panel's Meet tab

  // MCP (Model Context Protocol) toggle channels — desktop-config-only (NOT the underlying todos/notes data, which are implemented below)
  'browser:mcp:enable', 'browser:mcp:disable',
  'todos:mcp:enable', 'todos:mcp:disable',
  'notes:mcp:enable', 'notes:mcp:disable',
  'canvas:mcp:enable', 'canvas:mcp:disable',
  // vIDE Canvas is desktop-only (palette list/delete)
  'canvas:list', 'canvas:thumbnail', 'canvas:delete', 'canvas:resetPermissions', 'canvas:theme', 'canvas:versions', 'canvas:restore', 'canvas:export', 'canvas:pin', 'canvas:share', 'canvas:unshare', 'canvas:shares',
  'scripts:mcp:enable', 'scripts:mcp:disable',
  'mcp:catalog',

  // Scripts — run by typing into desktop terminals; desktop-only for now (the
  // mobile shim stubs an empty list). run-request is Claude's run_script
  // opening a terminal in this desktop window.
  'scripts:list', 'scripts:create', 'scripts:update', 'scripts:delete',
  'scripts:tags', 'scripts:tagAdd', 'scripts:tagRemove', 'scripts:changed', 'scripts:run-request',

  // Sub-agents Claude starts as rows in this desktop window's agent bar
  'vide-agent:open', 'vide-agent:close',

  // vIDE Sync — backs up this desktop's settings to a private git repo; the repo lives on this machine
  'configRepo:getSettings', 'configRepo:setSettings', 'configRepo:connect', 'configRepo:pull',
  'configRepo:push', 'configRepo:checkRemote',
  'configRepo:getSchemaVersion', 'configRepo:getRemoteSchemaVersion', 'configRepo:setGated',  // schema-compat gate — only this desktop's pre-boot sync uses it (VIDE-162)

  // Setting up, starting and stopping the desktop's local autocomplete model is
  // desktop settings/footer UI; the phone only asks for completions (relayed)
  'autocomplete:configure', 'autocomplete:start', 'autocomplete:stop', 'autocomplete:getState',
  // Local Llama server lifecycle — starts/stops a long-running model process (and reads its memory use and output log) on this machine
  'graphify:getInstall', 'graphify:install', 'llama:isAvailable', 'llama:start', 'llama:stop', 'llama:getMemoryUsage', 'llama:getLog', 'llama:getInstall', 'llama:install',

  // App-level operations
  'update:restart',  // quits the desktop app
  'app:restart',  // relaunches the desktop app
  'update:run',  // replaces the desktop app in /Applications (VIDE-142)
  'update:getRemoteChangelog',  // only feeds the desktop Update page

  // Language server management — ambiguous whether these should work from mobile; deferred
  'lsp:install', 'lsp:uninstall', 'lsp:adopt', 'lsp:listInstalled', 'lsp:setEnabled', 'lsp:getDefinition', 'lsp:getCompletion', 'lsp:getHover',

  // Peripheral features — long-running processes, lower priority
  'graphify:isAvailable', 'graphify:run', 'graphify:readGraph', 'graphify:installClaudeSkill',
  'graphify:needsClaudeSkill', 'graphify:repairHooksIfNeeded',
  'graphify:needsGitignore', 'graphify:addToGitignore',
  'update:getLatest',  // minor feature
  'update:getStatus', 'update:check',  // Settings > About's update check (VIDE-143)
])
