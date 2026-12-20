import { useCallback, useEffect, useRef, useState } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { useFileStore } from '@/stores/fileStore'
import { useClaudeStore, selectActiveSession } from '@/stores/claudeStore'
import { useThemeStore, type ThemeId } from '@/stores/themeStore'
import { useCustomThemeStore, effectiveXtermTheme } from '@/stores/customThemeStore'
import { useFontSizeStore } from '@/stores/fontSizeStore'
import { useInstanceFontSizeStore } from '@/stores/instanceFontSizeStore'
import { useDisplayStore, type PanelStyle } from '@/stores/displayStore'
import { usePeekEventStore } from '@/stores/peekEventStore'
import { BridgeChat } from './BridgeChat'
import { ClaudeChat } from './ClaudeChat'
import { useClaudeChatStore } from '@/stores/claudeChatStore'
import { toLaunchConfig, useLlamaModelsStore } from '@/stores/llamaModelsStore'
import { useLlamaStore } from '@/stores/llamaStore'
import { useLlamaSettingsStore } from '@/stores/llamaSettingsStore'
import { newSubSessions } from '@/lib/subSessions'
import { codexAgentsEnabled } from '@/stores/modelSettingsStore'
import { agentLabel, isBridgeLike, isClaudeLike, isCliKind, isLlamaKind, isTerminalKind, llamaConnectionFor, llamaModelId } from '@/lib/agentKinds'
import type { AssistantKind } from '@/types/api'
import { TerminalTab } from '@/components/Terminal/TerminalTab'
import { TerminalContextMenu } from '@/components/Terminal/TerminalContextMenu'
import { AGENT_TERMINAL_SESSION_ATTR } from '@/lib/bottomTerminalFocus'
import { liveTerminals } from '@/lib/liveTerminals'
import { isLowRam } from '@/lib/lowRam'
import { PTY_XTERM_OPTIONS } from '@/lib/ptyXtermOptions'
import { UsagePanel } from '@/components/UsagePanel/UsagePanel'
import { CostPanel } from '@/components/UsagePanel/CostPanel'
import { isShiftEnterKeydown, SHIFT_ENTER_SEQUENCE } from './shiftEnterSequence'
import { legacyAltArrowSequence } from '@/components/Terminal/altArrowSequence'
import { isMac } from '@/lib/platform'
import { fitTerminal } from '@/lib/fitTerminal'
import { wrapBracketedPaste } from '@/lib/sendSelectionToAssistant'
import { pasteIntoCli } from '@/lib/pasteIntoCli'
import { clearCliDraft, markCliDraft, noteCliInput } from '@/lib/cliDrafts'
import { createFilePathLinkProvider, createFilePathActivateHandler, createUrlLinkProvider, createUrlActivateHandler, joinedSelectionText, openUrlInBrowserTab } from './terminalLinks'

function hasValidSize(cols: number, rows: number): boolean {
  return cols > 0 && rows > 0
}

interface AssistantTerminal {
  host: HTMLDivElement
  xterm: XTerm
  fit: FitAddon
  cleanupData: () => void
  onDataDisposable: { dispose: () => void }
}

// Background sessions keep running while their host is display:none, so they
// need the panel's real size too. Their host is shown just long enough to
// measure; this is synchronous, so nothing paints in between.
function fitSession(terminal: AssistantTerminal): boolean {
  const { style } = terminal.host
  const display = style.display
  style.display = 'block'
  const fitted = fitTerminal(terminal)
  style.display = display
  return fitted
}

function createXTerm(themeId: ThemeId, panelStyle: PanelStyle, fontSize: number): XTerm {
  return new XTerm({
    theme: effectiveXtermTheme(themeId, panelStyle === 'glass'),
    fontFamily: useDisplayStore.getState().font,
    fontSize,
    cursorBlink: true,
    ...PTY_XTERM_OPTIONS,
    // Without this, xterm's built-in OscLinkProvider handles OSC 8 terminal
    // hyperlinks (real clickable links the CLI itself renders — e.g. an
    // artifact-publish banner — distinct from the plain-URL-text
    // regex matching below) by falling back to window.open(), which bypasses
    // vIDE's in-app Browser tab entirely.
    linkHandler: { activate: (_event, uri) => openUrlInBrowserTab(uri) },
  })
}

export function Chat() {
  const projectRoot = useFileStore((s) => s.projectRoot)
  const instances = useClaudeStore((s) => s.instances)
  const activeInstanceId = useClaudeStore((s) => s.activeInstanceId)
  const activeSession = useClaudeStore(selectActiveSession)
  const activeKind = activeSession?.kind ?? 'claude'
  const llamaModels = useLlamaModelsStore((s) => s.models)
  const isLlama = isLlamaKind(activeKind)
  const isBridgeLikeActive = isBridgeLike(activeKind)
  // A removed *or* disabled model counts as unavailable: the session is kept,
  // but no connection is built and the server is never launched for it.
  const llamaModel = isLlama
    ? llamaModels.find((m) => m.id === llamaModelId(activeKind) && m.enabled)
    : undefined
  const llamaToolCallLimit = useLlamaSettingsStore((s) => s.toolCallLimit)
  const llamaConnection = llamaConnectionFor(activeKind, llamaModels, llamaToolCallLimit)
  const llamaServerRunning = useLlamaStore((s) => (isLlama ? s.runs[llamaModelId(activeKind)]?.running ?? false : false))
  // Claude and Codex sessions own an xterm/PTY here; Bridge/llama render BridgeChat;
  // terminal sessions render a plain TerminalTab each.
  const cliInstances = instances.filter((inst) => isCliKind(inst.kind) && inst.view !== 'chat')
  // Claude sessions switched to vIDE's own chat have no terminal.
  const isChatActive = activeSession?.view === 'chat'
  const terminalSessions = instances.filter((inst) => isTerminalKind(inst.kind))
  const isTerminalActive = isTerminalKind(activeKind)

  // Auto-launch the llama server when sending a message if it isn't running.
  // Health-checks first so a server started externally (or in a prior session)
  // is discovered without a redundant relaunch.
  const llamaBeforeSend = useCallback(async () => {
    const modelId = llamaModelId(activeKind)
    const model = useLlamaModelsStore.getState().models.find((m) => m.id === modelId)
    if (!model?.enabled) return

    const healthUrl = `http://${model.host}:${model.port}/health`

    // Fast path: server already reachable — just sync the run state so the UI
    // shows the green dot, then proceed immediately.
    try {
      const probe = await fetch(healthUrl, { signal: AbortSignal.timeout(1500) })
      if (probe.ok) {
        const runs = useLlamaStore.getState().runs
        if (!runs[modelId]?.running) {
          useLlamaStore.setState((s) => ({
            runs: { ...s.runs, [modelId]: { ...(s.runs[modelId] ?? { output: '', error: null, exitCode: null }), running: true } },
          }))
        }
        return
      }
    } catch {}

    // Server not reachable — launch it, then poll until ready (up to 60 s).
    useLlamaStore.getState().startModel(modelId, toLaunchConfig(model))

    for (let i = 0; i < 120; i++) {
      await new Promise((r) => setTimeout(r, 500))
      try {
        const resp = await fetch(healthUrl, { signal: AbortSignal.timeout(1000) })
        if (resp.ok) return
      } catch {}
    }
  }, [activeKind])
  const usageOpen = useClaudeStore((s) => s.usageOpen)
  const costOpen = useClaudeStore((s) => s.costOpen)
  const focusToken = useClaudeStore((s) => s.focusToken)
  const restartToken = useClaudeStore((s) => s.restartToken)
  const theme = useThemeStore((s) => s.theme)
  const panelStyle = useDisplayStore((s) => s.panelStyle)
  const customActiveId = useCustomThemeStore((s) => s.activeId)
  const customThemes = useCustomThemeStore((s) => s.themes)
  const fontSize = useFontSizeStore((s) => s.fontSize)
  const instanceFontOverrides = useInstanceFontSizeStore((s) => s.overrides)
  const font = useDisplayStore((s) => s.font)
  const containerRef = useRef<HTMLDivElement>(null)
  const terminalsRef = useRef<Record<string, AssistantTerminal>>({})
  const activeInstanceRef = useRef<string>(activeInstanceId)
  const isFirstRestart = useRef(true)
  const seenFocusTokenRef = useRef(focusToken)
  const [menu, setMenu] = useState<{ x: number; y: number; selection: string; instanceId: string; appOwnsMouse: boolean } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  // Copy while Claude Code owns the mouse: its own highlight is already on
  // the clipboard, so Copy explains that instead of overwriting it.
  const showCopyNotice = useCallback(() => {
    usePeekEventStore.getState().show('Already copied: Claude Code copies highlighted text automatically', 'claude')
  }, [])
  const pasteIntoClaude = useCallback((text: string) => {
    const xterm = menu ? terminalsRef.current[menu.instanceId]?.xterm : undefined
    if (!xterm) return
    // xterm.paste wraps in bracketed-paste markers when Claude Code asked for
    // them and routes through onData, same as a keyboard paste.
    xterm.paste(text)
    xterm.focus()
  }, [menu])

  useEffect(() => {
    activeInstanceRef.current = activeInstanceId
  }, [activeInstanceId])

  // Chats run in the background like terminals do, with the same low-RAM
  // exception (see the next effect).
  useEffect(() => {
    if (!projectRoot) return
    const { chats: known, start, drop } = useClaudeChatStore.getState()
    // Right after a project switch `instances` is still the old project's:
    // its chats end here rather than start again in the new folder.
    const old = Object.keys(known).filter((id) => known[id].cwd !== projectRoot || !instances.some((inst) => inst.id === id))
    old.forEach((id) => {
      drop(id)
      window.api.claudeKill(id)
    })
    instances.forEach(({ id, kind, view }) => {
      if (view === 'chat' && !old.includes(id) && (!isLowRam() || id === activeInstanceId)) start(projectRoot, id, kind)
    })
  }, [projectRoot, instances, activeInstanceId])

  const switchView = useCallback((id: string, view: 'chat' | 'terminal') => {
    if (projectRoot) useClaudeStore.getState().setSessionView(projectRoot, id, view)
  }, [projectRoot])

  useEffect(() => {
    // Not "instances.length === 0" — every instance can now be closed, and
    // that case still needs to reach the stale-terminal cleanup below to
    // tear down the last one's xterm/DOM host instead of leaking it.
    if (!projectRoot || !containerRef.current) return

    const container = containerRef.current

    const ensureTerminal = (id: string, kind: AssistantKind): AssistantTerminal => {
      const existing = terminalsRef.current[id]
      if (existing) return existing

      const host = document.createElement('div')
      host.className = 'h-full w-full overflow-hidden'
      host.style.display = id === activeInstanceId ? 'block' : 'none'
      container.appendChild(host)

      const initialFontSize = useInstanceFontSizeStore.getState().overrides[id] ?? useFontSizeStore.getState().fontSize
      const xterm = createXTerm(useThemeStore.getState().theme, useDisplayStore.getState().panelStyle, initialFontSize)
      const fit = new FitAddon()
      xterm.loadAddon(fit)
      xterm.open(host)

      // xterm only allows one attached custom key handler per instance, so
      // Claude's Shift+Enter handling and the per-panel zoom shortcut (both
      // needed here) have to live in a single combined handler.
      xterm.attachCustomKeyEventHandler((event) => {
        if (event.type !== 'keydown') return true

        if (isShiftEnterKeydown(event)) {
          // xterm sends the same CR byte for Enter and Shift+Enter by default, which
          // Claude Code's CLI reads as "submit" either way. Send the ESC+CR sequence
          // it expects for "insert newline" instead of falling through to xterm's
          // default Enter handling.
          //
          // Returning false here short-circuits xterm's own _keyDown before it ever
          // calls cancel() (its preventDefault/stopPropagation), so without calling
          // preventDefault ourselves the browser still runs Enter's default action —
          // inserting a newline into xterm's hidden textarea — which xterm's input
          // handler then forwards to the PTY as a stray extra keystroke right behind
          // our escape sequence, submitting the message anyway.
          event.preventDefault()
          window.api.claudeWrite(id, SHIFT_ENTER_SEQUENCE)
          markCliDraft(id)
          return false
        }

        // Option/Alt+Left/Right word movement as xterm.js 5.x sent it — see
        // legacyAltArrowSequence.
        const altArrow = legacyAltArrowSequence(event, isMac)
        if (altArrow !== undefined) {
          event.preventDefault()
          xterm.input(altArrow)
          return false
        }

        // CmdOrCtrl+=/-/0 (unshifted) zoom just this panel; shifted variants are
        // left unhandled so they pass through to the app-level global zoom shortcut.
        const isMod = event.metaKey || event.ctrlKey
        if (isMod && !event.shiftKey && !event.altKey) {
          if (event.key === '=' || event.key === '+') {
            useInstanceFontSizeStore.getState().increase(id)
            return false
          }
          if (event.key === '-' || event.key === '_') {
            useInstanceFontSizeStore.getState().decrease(id)
            return false
          }
          if (event.key === '0') {
            useInstanceFontSizeStore.getState().reset(id)
            return false
          }
        }

        return true
      })

      // Clickable file paths and URLs in Claude's own output. Registered in
      // this order so a URL match wins over the file-path one for any
      // overlapping range (a URL's own path segment, e.g. "/path.txt" in
      // "https://example.com/path.txt", would otherwise also satisfy the
      // file-path provider) — xterm de-dupes intersecting links across
      // providers, first-registered wins. Both use the wrap-aware provider
      // so links Claude Code hard-wrapped across rows open in full — see
      // createWrappedLinkProvider. Codex output gets the same links.
      xterm.registerLinkProvider(createUrlLinkProvider(xterm, createUrlActivateHandler()))
      xterm.registerLinkProvider(createFilePathLinkProvider(xterm, createFilePathActivateHandler()))
      // Capture phase, ahead of xterm's own copy handler on its textarea, so
      // a path or URL Claude Code wrapped across rows copies as one line.
      host.addEventListener('copy', (event) => {
        if (!xterm.hasSelection() || !event.clipboardData) return
        event.clipboardData.setData('text/plain', joinedSelectionText(xterm))
        event.preventDefault()
        event.stopImmediatePropagation()
      }, true)

      window.api.claudeSpawn(projectRoot, id, undefined, kind, codexAgentsEnabled())
      const cleanupData = window.api.onClaudeData((source, data) => {
        if (source === id) xterm.write(data)
      })
      const onDataDisposable = xterm.onData((data) => {
        window.api.claudeWrite(id, data)
        const { busyByInstance, waitingByInstance } = useClaudeStore.getState()
        noteCliInput(id, data, { busy: !!busyByInstance[id], waiting: !!waitingByInstance[id] })
        // Answering, so no longer waiting. Escape codes also come from the
        // terminal itself, when it is merely clicked.
        if (!data.startsWith('\x1b')) useClaudeStore.getState().setWaiting(id, false)
      })
      // Claude Code's OSC title is its task summary — shown as this
      // session's label in the activity bar. Disposed with xterm itself.
      xterm.onTitleChange((title) => useClaudeStore.getState().setTitle(id, title))

      const terminal = { host, xterm, fit, cleanupData, onDataDisposable }
      terminalsRef.current[id] = terminal
      return terminal
    }

    // Every instance gets eagerly mounted/spawned here, not just the active
    // one — background sessions are actually running, not frozen until
    // first clicked. This is also what brings restored (persisted)
    // instances back running on next launch, with no separate bootstrap
    // path: "spawn if this id has no terminal yet" already covers them.
    //
    // Exception on low-RAM machines (<=8GB): a restored stack would start one
    // Claude CLI per session at once and exhaust memory on launch (VIDE-163).
    // There, only the active session spawns eagerly; a background session stays
    // cold until it is first made active (this effect re-runs on
    // activeInstanceId and spawns it then), and one already spawned stays live.
    const lowRam = isLowRam()
    // A sub-agent from an earlier run is treated the same on every machine;
    // one Claude has just started runs at once on every machine.
    cliInstances.forEach(({ id, kind, parentId }) => {
      const isActive = id === activeInstanceId
      const cold = parentId ? !newSubSessions.has(id) : lowRam
      if (cold && !isActive && !terminalsRef.current[id]) return
      const terminal = ensureTerminal(id, kind)
      terminal.host.style.display = isActive ? 'block' : 'none'
    })

    // Instances that dropped out of the list (closed via the session
    // context menu, or orphaned by a project switch racing the new
    // project's async session load) need their terminal torn down —
    // otherwise the dead terminal's host keeps whatever display it last
    // had (which can leave it covering the panel over whichever instance
    // is now active), and its xterm/IPC subscription/PTY are never
    // released. claudeKill is a no-op on the main-process side if the
    // instance was already killed via closeInstance(), so this is safe to
    // call unconditionally here.
    const liveIds = new Set(cliInstances.map((inst) => inst.id))
    Object.keys(terminalsRef.current).forEach((id) => {
      if (liveIds.has(id)) return
      const terminal = terminalsRef.current[id]
      terminal.cleanupData()
      terminal.onDataDisposable.dispose()
      terminal.xterm.dispose()
      terminal.host.remove()
      delete terminalsRef.current[id]
      clearCliDraft(id)
      // Switched to a chat: starting that stops the terminal's CLI, and a kill
      // from here could hit the chat instead.
      if (!instances.some((inst) => inst.id === id)) window.api.claudeKill(id)
    })

    const activeTerminal = terminalsRef.current[activeInstanceId]
    if (activeTerminal) {
      requestAnimationFrame(() => {
        if (fitTerminal(activeTerminal)) {
          window.api.claudeResize(activeInstanceId, activeTerminal.xterm.cols, activeTerminal.xterm.rows)
        }
      })
    }
  }, [projectRoot, instances, activeInstanceId])

  useEffect(() => {
    if (isBridgeLikeActive || isChatActive) return
    if (isTerminalActive) {
      // Pasted at the prompt, not run — the user decides whether to hit Enter.
      const injection = useClaudeStore.getState().pendingInjection
      if (injection) {
        window.api.termWrite(activeInstanceId, wrapBracketedPaste(injection))
        useClaudeStore.getState().consumeInjection()
      }
      seenFocusTokenRef.current = focusToken
      liveTerminals.get(activeInstanceId)?.xterm.focus()
      return
    }
    const terminal = terminalsRef.current[activeInstanceId]
    if (!terminal) return

    const injection = useClaudeStore.getState().pendingInjection
    if (injection) {
      pasteIntoCli(activeInstanceId, terminal.xterm, injection, useClaudeStore.getState().injectionFollowUp)
      useClaudeStore.getState().consumeInjection()
      seenFocusTokenRef.current = focusToken
      terminal.xterm.focus()
      return
    }
    if (focusToken === seenFocusTokenRef.current) return
    seenFocusTokenRef.current = focusToken
    terminal.xterm.focus()
  }, [focusToken, activeKind, activeInstanceId, isChatActive])

  useEffect(() => {
    Object.values(terminalsRef.current).forEach((terminal) => {
      terminal.xterm.options.theme = effectiveXtermTheme(theme, panelStyle === 'glass')
    })
  }, [theme, panelStyle, customActiveId, customThemes])

  useEffect(() => {
    cliInstances.forEach(({ id }) => {
      const terminal = terminalsRef.current[id]
      if (!terminal) return
      terminal.xterm.options.fontSize = instanceFontOverrides[id] ?? fontSize
      // A font-size change resizes the cell grid (more/fewer cols and rows fit
      // the same pixel area). Without relaying that to the PTY, the CLI keeps
      // rendering for its old dimensions until some other resize (e.g. dragging
      // the pane) happens to sync it — producing a visibly broken TUI layout.
      if (fitSession(terminal)) {
        window.api.claudeResize(id, terminal.xterm.cols, terminal.xterm.rows)
      }
    })
  }, [fontSize, instanceFontOverrides, instances])

  useEffect(() => {
    cliInstances.forEach(({ id }) => {
      const terminal = terminalsRef.current[id]
      if (!terminal) return
      terminal.xterm.options.fontFamily = font
      if (fitSession(terminal)) {
        window.api.claudeResize(id, terminal.xterm.cols, terminal.xterm.rows)
      }
    })
  }, [font, instances])

  useEffect(() => {
    if (!projectRoot || !containerRef.current) return

    const observer = new ResizeObserver(() => {
      const activeId = activeInstanceRef.current
      const activeTerminal = terminalsRef.current[activeId]
      if (!activeTerminal) return

      if (fitTerminal(activeTerminal)) {
        window.api.claudeResize(activeId, activeTerminal.xterm.cols, activeTerminal.xterm.rows)
      }
    })
    observer.observe(containerRef.current)

    return () => {
      observer.disconnect()
    }
  }, [projectRoot])

  useEffect(() => {
    return () => {
      Object.values(terminalsRef.current).forEach((terminal) => {
        terminal.cleanupData()
        terminal.onDataDisposable.dispose()
        terminal.xterm.dispose()
        terminal.host.remove()
      })
      terminalsRef.current = {}
    }
  }, [projectRoot])

  useEffect(() => {
    if (isFirstRestart.current) {
      isFirstRestart.current = false
      return
    }
    const terminal = terminalsRef.current[activeInstanceRef.current]
    if (!terminal) return
    terminal.xterm.clear()
    // A restart ("New Session" / "Continue Session") spawns a brand-new PTY on
    // the main-process side, which node-pty always creates at its 80x24
    // default — nothing there knows this pane's actual size. The xterm
    // instance itself is untouched by a restart though, so it already holds
    // the correct, previously-fitted cols/rows; just relay those to the new
    // PTY instead of leaving it stuck at 80x24 until the panel is manually
    // resized.
    if (hasValidSize(terminal.xterm.cols, terminal.xterm.rows)) {
      window.api.claudeResize(activeInstanceRef.current, terminal.xterm.cols, terminal.xterm.rows)
    }
  }, [restartToken])

  return (
    <div className="h-full flex flex-col bg-bg border-l border-border overflow-hidden">
      {projectRoot ? (
        <>
          <div
            ref={containerRef}
            className="flex-1 overflow-hidden p-1"
            style={{ display: isBridgeLikeActive || isTerminalActive || isChatActive ? 'none' : 'block' }}
            onContextMenu={(event) => {
              event.preventDefault()
              const instanceId = activeInstanceRef.current
              const xterm = terminalsRef.current[instanceId]?.xterm
              if (!xterm) return
              // Claude Code's fullscreen TUI turns on mouse tracking and draws
              // and copies its own highlight; xterm then holds no selection,
              // and its macOS right-click word-select would make Copy put a
              // single word over what Claude Code copied. Drop that word.
              const appOwnsMouse = xterm.modes.mouseTrackingMode !== 'none'
              if (appOwnsMouse) xterm.clearSelection()
              // Read after xterm's own right-click handling; joined so a path
              // or URL Claude Code wrapped across rows copies as one line.
              const selection = !appOwnsMouse && xterm.hasSelection() ? joinedSelectionText(xterm) : ''
              setMenu({ x: event.clientX, y: event.clientY, selection, instanceId, appOwnsMouse })
            }}
          />
          {menu && (
            <TerminalContextMenu
              x={menu.x}
              y={menu.y}
              selection={menu.selection}
              onPaste={pasteIntoClaude}
              onCopy={menu.appOwnsMouse ? showCopyNotice : undefined}
              copyPasteOnly
              switchView={isClaudeLike(instances.find((inst) => inst.id === menu.instanceId)?.kind)
                ? { label: 'Switch to Chat (Beta)', onClick: () => switchView(menu.instanceId, 'chat') } : undefined}
              onClose={closeMenu}
            />
          )}
          {/* Every terminal session stays mounted (hidden when inactive) so
              its output keeps streaming in while another session is shown. */}
          {terminalSessions.map((inst) => (
            <div
              key={inst.id}
              className="flex-1 overflow-hidden"
              style={{ display: inst.id === activeInstanceId ? 'block' : 'none' }}
              {...{ [AGENT_TERMINAL_SESSION_ATTR]: inst.id }}
            >
              <TerminalTab
                terminalId={inst.id}
                isStillOpen={() => useClaudeStore.getState().instances.some((i) => i.id === inst.id)}
              />
            </div>
          ))}
          {activeSession && isChatActive && (
            <div className="flex-1 overflow-hidden">
              <ClaudeChat
                key={activeSession.id}
                id={activeSession.id}
                kind={activeKind}
                cwd={projectRoot}
                onSwitchToTerminal={() => switchView(activeSession.id, 'terminal')}
              />
            </div>
          )}
          {activeSession && isBridgeLikeActive && (
            <div className="flex-1 overflow-hidden">
              {isLlama && !llamaModel ? (
                <div className="h-full flex items-center justify-center px-6">
                  <p className="text-xs text-fg-muted text-center leading-relaxed">
                    Model not available — enable it in Settings &gt; Llama
                  </p>
                </div>
              ) : (
                <BridgeChat
                  key={activeSession.id}
                  sessionId={activeSession.id}
                  label={agentLabel(activeKind, llamaModels)}
                  cwd={projectRoot}
                  connectionOverride={llamaConnection}
                  beforeSend={isLlama ? llamaBeforeSend : undefined}
                  serverRunning={isLlama ? llamaServerRunning : undefined}
                  serverId={isLlama ? llamaModelId(activeKind) : undefined}
                />
              )}
            </div>
          )}
        </>
      ) : (
        <div className="flex-1 flex items-center justify-center px-6">
          <p className="text-xs text-fg-muted text-center leading-relaxed">
            Open a folder to start an agent session
          </p>
        </div>
      )}
      {usageOpen && <UsagePanel />}
      {costOpen && <CostPanel />}
    </div>
  )
}
