# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

vIDE is an Electron desktop app ("a Claude-native IDE"): a Monaco editor,
a real terminal (`node-pty`), and git tooling built around one or more AI
coding agent panels (Claude Code CLI, OpenAI's Codex CLI and "Bridge" for any
OpenAI-compatible local LLM endpoint) running side-by-side. vIDE launches
these CLIs as terminal processes — it does not reimplement agent logic.

## Commands

```bash
npm run dev            # electron-vite dev — launches the app with HMR
npm run build           # type-checks (tsc -b), then bundles desktop and mobile
npm run typecheck        # type-check only
npm test                 # vitest run — full suite
npx vitest run <path>     # run a single test file
npx vitest <path>          # watch mode for a single test file
npm run rebuild            # rebuild native node-pty module against Electron's ABI
npm run dist:mac            # build + package a macOS .zip (release/)
npm run dist:linux           # build + package a Linux .tar.gz (release/)
```

Unpackaged runs (`npm run dev`, `electron .`) use their own profile at
`~/Library/Application Support/vIDE-dev` and skip every `claude mcp`/`claude
plugin` call, so testing a branch never touches the installed app's data or
its global Claude Code MCP registrations (`electron/devProfile.ts`, VIDE-24).
`VIDE_DEV_SHARED_PROFILE=1 npm run dev` opts back into the real profile.

There is no separate lint script; type errors surface via `npm run build`
(`tsc -b` runs before the Vite build for both `tsconfig.node.json` and
`tsconfig.web.json`).

Tests are colocated in `__tests__` directories next to the source they
cover (e.g. `src/components/Git/__tests__/`, `electron/__tests__/`).
Component tests (`.test.tsx` under `src/components/**/__tests__/`) run in
`jsdom`; everything else (stores, lib, electron main-process code) runs in
plain `node`, per the `environmentMatchGlobs` split in `vitest.config.ts`.

## Architecture

**Three-tier IPC structure**, consistent across every feature:

1. **Electron main process** (`electron/*.ts`) — one file per domain (e.g.
   `git.ts`/`gitRunner.ts`/`gitWatcher.ts`, `claude.ts`, `bridge.ts`,
   `pty.ts`, `mobile.ts`, `fsOps.ts`, `autocomplete.ts`, `inlineEdit.ts`,
   `usageManager.ts`/`usagePoller.ts`, `lsp/manager.ts`+`lsp/servers/*.ts`).
   Each registers its own
   `ipcMain.handle`/`ipcMain.on` calls, generally via a `register*Handlers()`
   function wired up in `electron/main.ts`. Long-lived per-domain state
   (running PTYs, watchers, servers) lives in manager classes here, not in
   the renderer.
2. **Preload bridge** (`electron/preload.ts`) — a flat `window.api` surface
   built with `contextBridge.exposeInMainWorld`, one method per IPC channel,
   plus `on*` subscription helpers that return an unsubscribe function for
   push-style events (log streams, file-watcher changes, etc.).
3. **Renderer** (`src/`) — React + Zustand. Each feature has a store under
   `src/stores/` (e.g. `gitStore.ts`, `claudeStore.ts`, `mobileStore.ts`)
   that calls `window.api.*` and holds UI/domain state; components under
   `src/components/<Feature>/` consume the store. `src/App.tsx` is the
   composition root: it lays out the activity bar, sidebar, editor, and
   per-assistant terminal panels inside resizable `react-resizable-panels`
   groups, and owns top-level modal/palette state.

**Multi-instance panels**: Claude/Bridge terminal panels and browser
tabs are addressed by path-like IDs built via helpers such as
`buildTerminalPath`/`buildBrowserPath` (`src/components/Settings/paths.ts`),
allowing multiple concurrent instances per assistant kind
(`AssistantKind` in `src/types/api.ts`: `'claude' | 'codex' | 'bridge'`). Claude
and Codex are both PTYs owned by `electron/claude.ts`; subagent rows
are Claude only. The done sound comes from Claude's hooks, and for Codex from
the OSC 9 terminal notifications it is launched with.

**Claude's Codex and terminal sub-agents**: Claude starts them with the
`vide-agent` shell command (`electron/videAgent.ts`), a shim next to `open` on
the PATH of the CLIs vIDE spawns; it talks to `BrowserBridge`'s `/vide-agent`
route. Each is an ordinary session with a `parentId`, nested under its Claude
row. Claude runs the command in the background and it ends with the agent's
report, which is what wakes Claude; nothing polls. Codex's report is read from
its session file (`codexTurns.ts`). A sub-agent's `open` shim refuses web pages
and has it pass the address to Claude instead. `vide-agent` is deliberately not
pre-allowed in Claude's permissions: it would let Claude run anything unasked.

**Mobile Display**: `electron/mobile.ts` runs a local HTTP server
(`MobileServer`) that a phone pairs to over the LAN via QR code + PIN; the
served web assets live in `electron/mobileWeb/` and are included verbatim
in packaged builds (see `build.files` in `package.json`), not bundled by
Vite.

**vIDE Canvas**: agents publish HTML pages ("canvases", with versions) that
open in a vIDE browser tab. It exists because Claude Code's own `Artifact`
tool is missing in the chat view: the CLI only offers it to sessions it
thinks have an interactive UI, and `-p` is not one. The `canvas_*` tools live
in `electron/mcp/canvasTools.ts`. Claude and Codex get the `vide-canvas` MCP
server per launch, never through their global config: `--mcp-config` for
Claude, `-c mcp_servers.vide-canvas.*` for Codex (`electron/canvas/agents.ts`),
so it exists only in sessions vIDE starts and also in the isolated dev
profile. Bridge/llama call the same tools in-process (the `'canvas'` tool
group). Claude in the
terminal view still uses its own `Artifact` when asked for an artifact; the
chat view is told it has none and to use Canvas and say so
(`electron/canvas/agents.ts`). Storage is `userData/canvas/<id>/` (`electron/canvas/store.ts`, all
path checks there); pages are served as `vide-canvas://<id>/` by a protocol
handler on the browser tabs' session only (`electron/canvas/protocol.ts`),
no port, each canvas its own origin. The Settings › Agent Tooling switch
(`canvasMcpStore`, default on) syncs; the canvases themselves are never
synced, as a publish would be a commit (VIDE-119). Agents cannot delete
canvases; the user does, from the Action Palette.

Canvas has Artifact's other features too (VIDE-190..198). A version is a page,
a board (options side by side, snapshot per frame, one live at a time) or a
deck (PDF/PPTX export). Every page gets `/_vide/runtime.js`
(`electron/canvas/web/runtime/*.js`, shipped verbatim) giving `window.vide`:
`db`, `files`, `ask` (Claude CLI, asked once per canvas), comments. Pages
reach vIDE only through `/_api/<route>` (`canvas/api.ts`, registered in
`canvas/features.ts`); a route answers only its own canvas origin
(`protocol.ts` `fromOwnOrigin`). Tools needing main (screenshot, export) go
through `canvas/ops.ts` over the shim's `/canvas-op`. One tool module per
feature in `electron/mcp/canvas/`. Device permissions are asked per canvas;
other sites keep Electron's default. Comment "Send to agent" always asks the
user first: a page script must not type into a session. The Canvas
app's sidebar panel (`src/components/Canvas/`) lists the project's canvases;
its thumbnails come from main as data URLs (`canvas:thumbnail`), since only
browser tabs load `vide-canvas://`. LAN share is one read-only server per
shared canvas.

**Go-to-definition (Cmd+click)**: language servers are not built in; users
install them from the Store's *Language servers* category. The catalog
(`registry.json`'s top-level `languageServers`, hand-written in the
vsuite-store repo's `language-servers.json`) is data only: each entry names a
binary, args, and one of three fixed install methods (`npm`, `go`,
`github-release`) with its parameters — it can never make vIDE run a raw
command. `electron/lsp/catalog.ts` validates entries (strict whitelists;
`binary` reaches a login shell), `installMethods.ts` installs/locates them,
and `installed.ts` keeps the per-machine installed list
(`userData/language-servers.json`, catalog snapshots, not synced).
`electron/lsp/manager.ts` owns one server child process per
`(window, server)` pair, spawned lazily only once a server is installed, on
(`vide:lsp:enabled:<id>`, default on), *and* a file of its language is asked
about; `protocol.ts` is a minimal LSP JSON-RPC client. `src/lib/lspClient.ts`
registers Monaco providers per language as servers get installed; the
Cmd+click gesture itself is a Monaco/VS Code built-in. Cross-file jumps are
handled manually via `editorStore`'s `openTab`/`setRevealRequest` (the same
path Search-in-files uses) rather than Monaco's own cross-model handling,
which is unreliable outside the full VS Code workbench. Users of the old
built-in servers are migrated once per machine (`src/lib/lspMigration.ts`).

**Git command animation/error surfacing**: any git action that should show
the footer's running-dot animation, flash red on failure, and (per the
Git Log auto-show setting) pop the Git Log tab open on error gets all of
that for free — and nothing else to wire up — by running through
`gitStore.ts`'s internal `runCommand()` helper, i.e. by adding a
`GitCommandAction` (`src/types/index.ts`) with its arg-building in
`electron/gitArgs.ts` (pure, unit-tested; `gitRunner.ts` only spawns the PTY)
and a thin store method that calls
`runCommand(cwd, action, payload)`. `runCommand` drives the per-repo
`commandStatus`/`commandError` fields that `GitActivityBar.tsx` watches;
don't build a bespoke IPC round-trip for a new git action unless it
genuinely doesn't fit that model (e.g. `commit`, which has its own
request/response shape instead of streaming PTY output).

**Action Palette (`⌘⇧P`)**: commands live in per-domain providers
(`src/components/Search/{page,panel,git}Commands.ts`) aggregated by
`commandRegistry.ts`; add a command by adding an entry to the right provider,
never to `ActionPalette.tsx`. A command can set `disabledReason` (greys the
row with the reason), `danger` (red), or use `pick` instead of `action` to
show a second list first. Git commands that need the existing confirms open
them through `gitPromptStore` (rendered by `GitPromptHost` in `App.tsx`)
instead of building a new confirm. A new `settings://` page needs a row in
`SETTINGS_PAGES` (`pageCommands.ts`); a test fails if it is missing. Search
is `src/lib/paletteSearch.ts`; there are deliberately no palette keybindings.

**Config sync (vIDE Sync)**: `electron/configRepo.ts` keeps multiple
machines aligned through a private git repo cloned into `userData/config-repo`
(`src/stores/configRepoStore.ts` drives it from the renderer). `localStorage`
categories are written as `<category>.json`; todos, notes and
`usage-history.jsonl` are file-based and merged additively (deletions do not
propagate). Every commit is pushed to the remote, so commit *frequency* is a
real cost — the config repo's history is user-visible. Triggers: a push on
launch, a 2s debounce after setting/todo edits (`notifySettingChanged`), a 20s
debounce after note edits (`notifyNoteChanged`), and a full push every 2
minutes (this is also how todos/notes from another machine get pulled in).
`checkRemote` runs every 30s but only fetches, it never commits. `usagePoller`
appends a snapshot every poll, so without a guard every 2-minute push commits:
a push whose only changed path is `usage-history.jsonl` is skipped unless this
machine's own last commit is 10+ minutes old (`shouldSkipUsageOnlyCommit`,
tracked per process, not from HEAD's age — HEAD age would let one machine
starve the other). Don't add a new sync trigger or file to the repo without
checking it can't produce a commit on every periodic push (VIDE-119).

**Design-doc workflow**: nontrivial features go through a brainstorm →
spec → plan cycle before implementation, with artifacts committed to
`docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md` and
`docs/superpowers/plans/YYYY-MM-DD-<topic>.md`. Check these directories for
prior art/rationale before redesigning an existing feature.

**Platform support**: macOS (Apple Silicon only) and Linux (x86_64,
Debian/Ubuntu-based) — no Intel Mac, no Windows.

## Solo-developer workflow

Thomas is the only developer on this project — there is no team, so there's
no concurrent-work-conflict problem to guard against. This has a direct
consequence for how agent work should be committed:

- **Don't create a git worktree or other isolated workspace for agent work
  unless explicitly asked.** Worktree isolation exists to protect an
  active branch from a long/autonomous session's changes when multiple
  people (or workstreams) might collide. With one developer, that risk
  doesn't exist, and the isolation itself becomes the risk: work can end
  up committed on a branch in a side directory that's easy to lose track
  of or forget to push, rather than on the branch the user actually
  prepared and is watching (e.g. via `subagent-driven-development` or any
  long unattended run). If the user has already checked out or created a
  branch for the work, commit there directly, in place, as you go.
- Push what you commit. Local-only commits on a branch nobody's watching
  are functionally invisible — treat "committed" and "pushed" as the same
  step unless told otherwise.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).

## Research workflow

(Kept outside the `## graphify` heading above deliberately — that section's
content is regenerated by `graphify install --platform claude --project`
[the Settings > Graphify "Enable for Claude Code" button], so anything
added inside it gets silently dropped on the next install/update run.)

Prefer `graphify query`/`explain`/`path` over spawning an Explore/general-purpose
subagent, or a manual grep/Read sweep, for "where does X live" / "how does A
relate to B" discovery questions. `graphify query` returns a token-bounded
scoped subgraph (roughly a 2,000-token budget, explicitly truncated with
guidance on narrowing further) — an agent doing equivalent research by
reading files directly can cost tens of thousands of tokens for the same
question. Still fall back to an agent/grep when the graph comes back too
thin, when verbatim source is needed to copy exact patterns/line numbers for
editing, or for runtime/git state the static graph can't capture.

If a graphify command errors with something like "no such file" (a stale
node pointing at a path that's since been moved/renamed/deleted), run
`graphify update .` to rebuild the graph — this also regenerates
`graphify-out/GRAPH_REPORT.md`, so re-open/re-read the report afterward
rather than trusting the stale one.
