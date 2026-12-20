import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import MonacoEditor, { DiffEditor, loader } from '@monaco-editor/react'
import '@/lib/monacoLoader'
import type * as Monaco from 'monaco-editor'
import { Group, Panel, Separator } from 'react-resizable-panels'
import { collectPaneIds, useEditorStore, type EditorLayoutNode } from '@/stores/editorStore'
import { useSearchStore } from '@/stores/searchStore'
import { useGlobalSearchStore } from '@/stores/globalSearchStore'
import { useEditorFindStore } from '@/stores/editorFindStore'
import { EditorFindBox } from './EditorFindBox'
import { addEditorCommand } from '@/lib/editorCommand'
import { useThemeStore, MONACO_THEMES } from '@/stores/themeStore'
import { useCustomThemeStore, useEditorBackground } from '@/stores/customThemeStore'
import {
  defineMonacoThemes, glassMonacoThemeId, highContrastMonacoThemeId, glassHighContrastMonacoThemeId, MARIO_MODE_THEME_ID,
  defineCustomHighContrastTheme, CUSTOM_HIGH_CONTRAST_THEME_ID,
  defineCustomDefaultTheme, CUSTOM_DEFAULT_THEME_ID,
  defineCustomTokenTheme, CUSTOM_TOKENS_THEME_ID, editorBaseFor, editorChromeFor, THEME_PALETTES,
  type EditorChrome,
} from '@/monacoThemes'
import { useFontSizeStore } from '@/stores/fontSizeStore'
import { useInstanceFontSizeStore } from '@/stores/instanceFontSizeStore'
import { useDisplayStore } from '@/stores/displayStore'
import { useFileStore } from '@/stores/fileStore'
import { useNotesStore } from '@/stores/notesStore'
import { useGitReposStore } from '@/stores/gitReposStore'
import { useGitStore } from '@/stores/gitStore'
import { useEditorSettingsStore } from '@/stores/editorSettingsStore'
import { useClaudeStore } from '@/stores/claudeStore'
import { registerAutocompleteProvider } from '@/lib/monacoAutocomplete'
import { isSelectionTooLongForInlineEdit, openInlineEdit, registerInlineEditCommands, type InlineEditView } from '@/lib/inlineEditMonaco'
import { registerLspProviders } from '@/lib/lspClient'
import { registerModelPath } from '@/lib/lspModelRegistry'
import { editorSelectionForAssistant, toRelativePath } from '@/lib/sendSelectionToAssistant'
import { computeDiff } from '@/lib/lineDiff'
import { gitChangeRulerColor } from '@/lib/gitChangeColors'
import { getLastFocusedEditor, setLastFocusedEditor } from '@/lib/lastFocusedEditor'
import { notifyNoteChanged } from '@/lib/notifySettingChanged'
import { attachCurrentLineBlame } from './currentLineBlame'
import { useEditorCursorStore } from '@/stores/editorCursorStore'
import { useFooterBlameStore } from '@/stores/footerBlameStore'
import { TabBar } from './TabBar'
import { EditorBreadcrumb } from './EditorBreadcrumb'
import { EditorContextMenu } from './EditorContextMenu'
import { SelectionBar } from './SelectionBar'
import { InlineEdit } from './InlineEdit'
import { attachSelectionBar, type SelectionBarAnchor } from './selectionBarAnchor'
import { PaneDropZoneOverlay, useCoverNativeViewsWhileDragging } from './PaneDropZoneOverlay'
import { EmptyEditorBackground } from './EmptyEditorBackground'
import { EmptyEditorHome } from './EmptyEditorHome'
import { detectLang } from './utils'
import { breadcrumbPathForTab, diffFilePathForTab } from './breadcrumbPath'
import { OpenFileButton } from './OpenFileButton'
import {
  isSettingsTab,
  isGitLogTab,
  isGitGraphTab,
  isGitBranchDiffTab,
  isGraphifyGraphTab,
  isUsageGraphTab,
  isAlarmsTab,
  isUpdateTab,
  isTodoBoardTab,
  isScriptTab,
  getScriptId,
  SCRIPTS_SETTINGS_TAB_PATH,
  isTodoTrashTab,
  isStoreTab,
  isAppTabPath,
  appSettingsIdFromPath,
  storeAppIdFromPath,
  storeServerIdFromPath,
  getTodoBoardProjectId,
  isTodoDetailTab,
  getTodoDetailIds,
  isLlamaModelTab,
  getLlamaModelId,
  isTerminalTab,
  getTerminalId,
  isBrowserTab,
  getBrowserId,
  DISPLAY_TAB_PATH,
  EDITOR_SETTINGS_TAB_PATH,
  GIT_SETTINGS_TAB_PATH,
  SOUNDS_SETTINGS_TAB_PATH,
  FILE_TREE_SETTINGS_TAB_PATH,
  ABOUT_SETTINGS_TAB_PATH,
  BROWSER_SETTINGS_TAB_PATH,
  MODELS_SETTINGS_TAB_PATH,
  CLAUDE_SETTINGS_TAB_PATH,
  CODEX_SETTINGS_TAB_PATH,
  BRIDGE_SETTINGS_TAB_PATH,
  GRAPHIFY_SETTINGS_TAB_PATH,
  MOBILE_SETTINGS_TAB_PATH,
  GENERAL_SETTINGS_TAB_PATH,
  TODO_SETTINGS_TAB_PATH,
  NOTES_SETTINGS_TAB_PATH,
  STORE_SETTINGS_TAB_PATH,
  AGENT_TOOLING_SETTINGS_TAB_PATH,
  LLAMA_SETTINGS_TAB_PATH,
} from '@/components/Settings/paths'
import { TerminalTab } from '@/components/Terminal/TerminalTab'
import { BrowserTab } from '@/components/Browser/BrowserTab'
import { DisplayPage } from '@/components/Settings/DisplayPage'
import { GitSettingsPage } from '@/components/Settings/GitSettingsPage'
import { EditorSettingsPage } from '@/components/Settings/EditorSettingsPage'
import { SoundsSettingsPage } from '@/components/Settings/SoundsSettingsPage'
import { FileTreeSettingsPage } from '@/components/Settings/FileTreeSettingsPage'
import { AboutSettingsPage } from '@/components/Settings/AboutSettingsPage'
import { BrowserSettingsPage } from '@/components/Settings/BrowserSettingsPage'
import { ModelsSettingsPage } from '@/components/Settings/ModelsSettingsPage'
import { ClaudeSettingsPage } from '@/components/Settings/ClaudeSettingsPage'
import { CodexSettingsPage } from '@/components/Settings/CodexSettingsPage'
import { BridgeSettingsPage } from '@/components/Settings/BridgeSettingsPage'
import { GraphifySettingsPage } from '@/components/Settings/GraphifySettingsPage'
import { MobileSettingsPage } from '@/components/Settings/MobileSettingsPage'
import { GeneralSettingsPage } from '@/components/Settings/GeneralSettingsPage'
import { TodoSettingsPage } from '@/components/Settings/TodoSettingsPage'
import { NotesSettingsPage } from '@/components/Settings/NotesSettingsPage'
import { StoreSettingsPage } from '@/components/Settings/StoreSettingsPage'
import { AgentToolingSettingsPage } from '@/components/Settings/AgentToolingSettingsPage'
import { LlamaCreateModelPage } from '@/components/Llama/LlamaCreateModelPage'
import { LlamaSettingsPage } from '@/components/Settings/LlamaSettingsPage'
import { isGitDiffTab, parseGitDiffPath, isGitCommitDiffTab, parseGitCommitDiffPath } from '@/components/Git/paths'
import { GitLogView } from '@/components/Git/GitLogView'
import { GitGraphPage } from '@/components/Git/GitGraphPage'
import { GitBranchDiffPage } from '@/components/Git/GitBranchDiffPage'
import { GraphifyGraphPage } from '@/components/Graphify/GraphifyGraphPage'
import { UsageGraphPage } from '@/components/UsagePanel/UsageGraphPage'
import { AlarmsPage } from '@/components/Alarms/AlarmsPage'
import { UpdatePage } from '@/components/Update/UpdatePage'
import { TodoTrashPage } from '@/components/Todo/TodoTrashPage'
import { StorePage } from '@/components/Store/StorePage'
import { AppTabView, AppSettingsView } from '@/apps/AppTabViews'
import { StoreAppPage } from '@/components/Store/StoreAppPage'
import { LanguageServerPage } from '@/components/Store/LanguageServerPage'
import { TodoBoardPage } from '@/components/Todo/TodoBoardPage'
import { ScriptEditorPage } from '@/components/Scripts/ScriptEditorPage'
import { ScriptsSettingsPage } from '@/components/Settings/ScriptsSettingsPage'
import { TodoDetailPage } from '@/components/Todo/TodoDetailPage'
import {
  isImagePreviewTab,
  parseImagePreviewPath,
  isMarkdownPreviewTab,
  buildMarkdownPreviewPath,
  parseMarkdownPreviewPath,
  isSvgViewerTab,
  isPdfViewerTab,
  parsePdfViewerPath,
  buildSvgViewerPath,
  parseSvgViewerPath,
} from '@/components/Viewer/paths'
import { ImageViewer } from '@/components/Viewer/ImageViewer'
import { MarkdownViewer } from '@/components/Viewer/MarkdownViewer'
import { SvgViewer } from '@/components/Viewer/SvgViewer'
import { PdfViewer } from '@/components/Viewer/PdfViewer'
import { isMarkdownFile, isSvgFile } from '@/lib/fileKinds'
import type { GitDiffContent } from '@/types/index'
import { isVirtualTab, isReadOnlyTab } from '@/lib/tabKinds'
import { focusedBottomTerminalSide } from '@/lib/bottomTerminalFocus'
import { useBottomTerminalStore } from '@/stores/bottomTerminalStore'
import { isScratchTab } from './paths'

// Exported for tests: the scratch Save As branch below is the only place the
// save dialog is driven, and reaching it through a full <Editor /> render
// would mean standing up Monaco in jsdom to exercise a few lines of plain
// async logic.
export async function saveActiveTab({ allowCreateMissing }: { allowCreateMissing: boolean }) {
  const { tabs, activeTabPath, markSaved, setTabMissing, replaceTabPath } = useEditorStore.getState()
  const tab = tabs.find((t) => t.path === activeTabPath)
  if (!tab || isReadOnlyTab(tab)) return

  // A scratch tab has no file behind it yet, so Save means Save As. Cancelling
  // the dialog returns null and must leave the tab exactly as it was — still
  // scratch, still dirty — rather than quietly marking it saved. Only an
  // explicit Cmd+S (allowCreateMissing) gets here: auto-save must never pop a
  // Save dialog every time the user pauses typing.
  if (isScratchTab(tab.path)) {
    if (!allowCreateMissing) return
    const targetPath = await window.api.saveFileDialog(useFileStore.getState().projectRoot ?? undefined)
    if (!targetPath) return
    const savedContent = tab.content
    await window.api.writeFile(targetPath, savedContent)
    replaceTabPath(tab.path, targetPath)
    markSaved(targetPath, savedContent)
    await afterSaveRefresh(targetPath)
    return
  }

  if (!allowCreateMissing) {
    const exists = await window.api.pathExists(tab.path)
    if (!exists) {
      setTabMissing(tab.path, true)
      return
    }
  }

  const savedContent = tab.content
  await window.api.writeFile(tab.path, savedContent)
  markSaved(tab.path, savedContent)
  await afterSaveRefresh(tab.path)
}

// Shared by the normal save and the scratch Save As above — a newly saved
// scratch file is a new file in the tree and a new untracked entry in git,
// so it needs exactly the same refresh the in-place save always did.
async function afterSaveRefresh(path: string) {
  const root = useFileStore.getState().projectRoot
  if (root) {
    useFileStore.getState().refreshTree()
    useGitStore.getState().refreshStatus(root)
  }
  const notesRoot = useNotesStore.getState().root
  if (notesRoot && path.startsWith(notesRoot)) {
    notifyNoteChanged()
  }
}

export function Editor({ onNewBrowser }: { onNewBrowser: () => void }) {
  const tabs = useEditorStore((s) => s.tabs)
  const activeTabPath = useEditorStore((s) => s.activeTabPath)
  const layout = useEditorStore((s) => s.layout)
  const splitActivePane = useEditorStore((s) => s.splitActivePane)
  const autoSaveEnabled = useEditorSettingsStore((s) => s.autoSaveEnabled)
  const activeTab = tabs.find((t) => t.path === activeTabPath) ?? null
  const editorColorScheme = useDisplayStore((s) => s.editorColorScheme)
  const editorTokenColors = useDisplayStore((s) => s.editorTokenColors)
  const panelStyle = useDisplayStore((s) => s.panelStyle)
  const themeId = useThemeStore((s) => s.theme)
  const activeCustomId = useCustomThemeStore((s) => s.activeId)
  const customThemes = useCustomThemeStore((s) => s.themes)
  const editorBackground = useEditorBackground()
  useCoverNativeViewsWhileDragging()

  // The editor's chrome (background, text, cursor, guides, line numbers):
  // the active custom app theme's own colours when one is active, otherwise
  // the built-in family's. Shared by the custom-theme definitions below.
  const customChrome = useMemo<EditorChrome | null>(() => {
    const active = activeCustomId ? customThemes.find((t) => t.id === activeCustomId) : undefined
    if (!active) return null
    const palette = active[themeId.endsWith('-dark') ? 'dark' : 'light']
    return {
      background: palette['--color-bg'],
      foreground: palette['--color-fg'],
      accent: palette['--color-accent'],
      border: palette['--color-border'],
      fgMuted: palette['--color-fg-muted'],
      fgSubtle: palette['--color-fg-subtle'],
    }
  }, [activeCustomId, customThemes, themeId])

  // Keeps CUSTOM_DEFAULT_THEME_ID/CUSTOM_HIGH_CONTRAST_THEME_ID's definitions
  // in sync with the active custom theme's own colours (its chrome for
  // Default — see defineCustomDefaultTheme; derived syntax tokens for High
  // Contrast — see deriveHighContrastTokens), both in monacoThemes.ts. Only
  // bothers defining the one matching the current scheme; EditorPane below
  // only ever selects a custom theme id in that same condition, so defining
  // the other one here would be invisible until the user actually switched.
  useEffect(() => {
    if (!customChrome || editorColorScheme === 'mario-mode' || editorColorScheme === 'custom') return
    loader.init().then((monaco) => {
      if (editorColorScheme === 'high-contrast') defineCustomHighContrastTheme(monaco, customChrome, panelStyle === 'glass')
      else defineCustomDefaultTheme(monaco, customChrome, panelStyle === 'glass')
    })
  }, [editorColorScheme, customChrome, panelStyle])

  // Same job for CUSTOM_TOKENS_THEME_ID, but kept separate from the effect
  // above: that one only runs with a custom *app theme* active, while the
  // Custom Editor Colors scheme works on any theme, built-in included. The
  // chrome still follows whatever theme is active (a custom theme's own when
  // one is selected), so only the syntax colours are the user's — from their
  // light or dark set, whichever that background reads as.
  useEffect(() => {
    if (editorColorScheme !== 'custom') return
    const tokens = editorTokenColors[editorBaseFor(editorBackground)]
    const chrome = customChrome ?? editorChromeFor(THEME_PALETTES[themeId])
    loader.init().then((monaco) => {
      defineCustomTokenTheme(monaco, tokens, chrome, panelStyle === 'glass')
    })
  }, [editorColorScheme, editorTokenColors, editorBackground, customChrome, themeId, panelStyle])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return

      const key = e.key.toLowerCase()

      if (key === 'd') {
        e.preventDefault()
        // A focused bottom terminal splits itself (right only, at most two
        // sides), not the editor behind it.
        if (focusedBottomTerminalSide(document.activeElement) !== null) {
          useBottomTerminalStore.getState().split()
          return
        }
        splitActivePane(e.shiftKey ? 'vertical' : 'horizontal')
      }
    }

    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [splitActivePane])

  useEffect(() => {
    return window.api.onMenuSave(() => {
      saveActiveTab({ allowCreateMissing: true })
    })
  }, [])

  useEffect(() => {
    if (!autoSaveEnabled || !activeTab?.dirty || isReadOnlyTab(activeTab) || isScratchTab(activeTab.path)) return

    const timeout = setTimeout(() => {
      saveActiveTab({ allowCreateMissing: false })
    }, 700)

    return () => clearTimeout(timeout)
  }, [
    autoSaveEnabled,
    activeTab?.path,
    activeTab?.content,
    activeTab?.dirty,
  ])

  return (
    <div className="h-full flex flex-col bg-panel overflow-hidden">
      {tabs.length > 0 ? (
        <div className="flex-1 min-h-0">
          <EditorLayout node={layout} />
        </div>
      ) : (
        <div className="flex-1 relative overflow-hidden">
          <EmptyEditorBackground />
          <EmptyEditorHome onNewBrowser={onNewBrowser} />
          {/* With no tabs there's no EditorPane, so files dragged from the tree land here. */}
          <PaneDropZoneOverlay paneId={collectPaneIds(layout)[0]} centerOnly />
        </div>
      )}
    </div>
  )
}

function EditorLayout({ node }: { node: EditorLayoutNode }) {
  if (node.type === 'pane') {
    return <EditorPane paneId={node.id} />
  }

  const horizontal = node.direction === 'horizontal'

  return (
    <Group
      orientation={horizontal ? 'horizontal' : 'vertical'}
      className="h-full min-h-0"
    >
      <Panel minSize="15%">
        <EditorLayout node={node.children[0]} />
      </Panel>
      <Separator
        disableDoubleClick
        className={[
          'bg-border hover:bg-accent/60 transition-colors',
          horizontal ? 'w-px cursor-col-resize' : 'h-px cursor-row-resize',
        ].join(' ')}
      />
      <Panel minSize="15%">
        <EditorLayout node={node.children[1]} />
      </Panel>
    </Group>
  )
}

// Sits at the right edge of the breadcrumb bar for .md and .svg files,
// letting the user split code and rendered preview side by side — always
// landing on code-left/preview-right regardless of which side the button was
// pressed from, per openTabInNewSplitPane's placement argument below.
function PreviewModeToggleButton({ filePath, previewPath, sourceLabel, mode, paneId }: {
  filePath: string
  previewPath: string
  sourceLabel: string
  mode: 'editor' | 'preview'
  paneId: string
}) {
  const openTabInNewSplitPane = useEditorStore((s) => s.openTabInNewSplitPane)

  async function handleClick() {
    if (mode === 'editor') {
      openTabInNewSplitPane(
        { path: previewPath, content: '', dirty: false },
        paneId,
        'horizontal',
        'after'
      )
    } else {
      const content = await window.api.readFile(filePath)
      openTabInNewSplitPane({ path: filePath, content, dirty: false }, paneId, 'horizontal', 'before')
    }
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      className="px-2.5 h-full border-l border-border bg-white/5 text-[0.6875rem] font-medium text-fg-muted hover:text-fg hover:bg-accent/20 transition-colors"
    >
      {mode === 'editor' ? 'Open Preview' : sourceLabel}
    </button>
  )
}

function EditorPane({ paneId }: { paneId: string }) {
  const tabs = useEditorStore((s) => s.tabs)
  const paneTabs = useEditorStore((s) => s.paneTabs)
  const activePaneId = useEditorStore((s) => s.activePaneId)
  const setActivePane = useEditorStore((s) => s.setActivePane)
  const updateContent = useEditorStore((s) => s.updateContent)
  const revealRequest = useEditorStore((s) => s.revealRequest)
  const themeId = useThemeStore((s) => s.theme)
  const panelStyle = useDisplayStore((s) => s.panelStyle)
  const editorColorScheme = useDisplayStore((s) => s.editorColorScheme)
  const activeCustomId = useCustomThemeStore((s) => s.activeId)
  // Mario Mode always wins over Glass — ignoring the active theme (and its
  // panel style) entirely is the whole point of turning it on. Default and
  // Theme Colour Match ('high-contrast') both still follow Glass, and both
  // use a CUSTOM_*_THEME_ID (kept up to date by the effect in Editor() above,
  // glass alpha included) instead of the per-family id when a custom theme is
  // active, so the editor's background (Default) or derived syntax colours
  // (Theme Colour Match) reflect that theme's own colours.
  const monacoTheme = editorColorScheme === 'mario-mode'
    ? MARIO_MODE_THEME_ID
    : editorColorScheme === 'custom'
    ? CUSTOM_TOKENS_THEME_ID
    : editorColorScheme === 'high-contrast'
    ? (activeCustomId ? CUSTOM_HIGH_CONTRAST_THEME_ID : (panelStyle === 'glass' ? glassHighContrastMonacoThemeId(themeId) : highContrastMonacoThemeId(themeId)))
    : activeCustomId
    ? CUSTOM_DEFAULT_THEME_ID
    : panelStyle === 'glass' ? glassMonacoThemeId(themeId) : MONACO_THEMES[themeId]
  const fontSize = useFontSizeStore((s) => s.fontSize)
  const font = useDisplayStore((s) => s.font)
  const wordWrapEnabled = useEditorSettingsStore((s) => s.wordWrapEnabled)
  const projectRoot = useFileStore((s) => s.projectRoot)
  const notesRoot = useNotesStore((s) => s.root)
  const selectedRepo = useGitReposStore((s) => s.selectedRepo)
  const [diffContent, setDiffContent] = useState<GitDiffContent | null>(null)
  const [editorContextMenu, setEditorContextMenu] = useState<{ x: number; y: number } | null>(null)
  const [inlineEdit, setInlineEdit] = useState<InlineEditView | null>(null)
  const [selectionBar, setSelectionBar] = useState<SelectionBarAnchor | null>(null)
  const selectionBarEnabled = useEditorSettingsStore((s) => s.selectionBarEnabled)
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null)
  // The same editor as editorRef, but as state so the find box re-attaches when the
  // pane's Monaco instance is recreated (it is keyed per tab).
  const [findEditor, setFindEditor] = useState<Monaco.editor.IStandaloneCodeEditor | null>(null)
  const decorationsRef = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null)
  // Gutter change indicators (colored line numbers for uncommitted changes).
  // Separate from decorationsRef above, which is the ephemeral search-reveal
  // highlight - both live on the same editor instance but must not clobber
  // each other. gutterDecorationsRef is recreated fresh each mount (see
  // onMount below); refreshGutterRef lets the onGitChanged listener further
  // down trigger a recompute on the currently-mounted editor without needing
  // to reach into onMount's own closure state.
  const gutterDecorationsRef = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null)
  const refreshGutterRef = useRef<() => void>(() => {})
  // Current-line git-blame annotation (src/components/Editor/currentLineBlame.ts).
  // Fully self-contained: attachCurrentLineBlame owns its own Monaco
  // decoration collection, this just needs a handle to refresh/dispose it
  // on the same triggers as the gutter decorations above.
  const refreshBlameRef = useRef<() => void>(() => {})
  const blameHandleRef = useRef<{ dispose: () => void } | null>(null)
  // Unlike refreshBlameRef (which gets overwritten to point at the attached
  // handle's own refresh() once attached), this always points at the
  // attach-attempt function itself, so the Settings toggle below can force a
  // re-check when the setting flips back on after being off at mount time.
  const ensureBlameAttachedRef = useRef<() => void>(() => {})
  const blameAnnotationsEnabled = useEditorSettingsStore((s) => s.blameAnnotationsEnabled)
  const blameDisplayMode = useEditorSettingsStore((s) => s.blameDisplayMode)

  // Reacts to the Settings toggle and "Show blame in" dropdown live: any
  // already-attached blame is disposed, then re-attached in the new mode via
  // the same attach attempt normal mount/retry triggers use
  // (ensureBlameAttached itself bails out early while the setting is off).
  useEffect(() => {
    if (blameHandleRef.current) {
      blameHandleRef.current.dispose()
      blameHandleRef.current = null
    }
    if (blameAnnotationsEnabled) ensureBlameAttachedRef.current()
  }, [blameAnnotationsEnabled, blameDisplayMode])
  // Inline word-diff highlight for lines gutterDecorationsRef already marks
  // 'modified' - additive to, not a replacement for, the gutter marker.
  // Created and refreshed alongside gutterDecorationsRef (same onMount, same
  // applyGutterDecorations/refreshGutterRef pass) so it can never leak across
  // files: a fresh pane/tab mount gets a fresh collection, same as the gutter.
  const inlineDiffDecorationsRef = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null)
  // Re-runs applyGutterDecorations against the already-fetched HEAD content
  // (no git round-trip) so the inline diff toggle takes effect immediately.
  const reapplyGutterRef = useRef<() => void>(() => {})
  const inlineDiffEnabled = useEditorSettingsStore((s) => s.inlineDiffEnabled)
  useEffect(() => {
    reapplyGutterRef.current()
  }, [inlineDiffEnabled])

  const tabPath = paneTabs[paneId]
  const activeTab = tabs.find((t) => t.path === tabPath) ?? null
  const fontSizeOverride = useInstanceFontSizeStore((s) => (tabPath ? s.overrides[tabPath] : undefined))
  const editorFontSize = fontSizeOverride ?? fontSize
  const isActivePane = activePaneId === paneId
  const isVirtual = isVirtualTab(activeTab)
  const isTerminal = !!activeTab && isTerminalTab(activeTab.path)
  const isBrowser = !!activeTab && isBrowserTab(activeTab.path)
  const isDiff = !!activeTab && isGitDiffTab(activeTab.path)
  const isCommitDiff = !!activeTab && isGitCommitDiffTab(activeTab.path)
  const isGitLog = !!activeTab && isGitLogTab(activeTab.path)
  const isGitGraph = !!activeTab && isGitGraphTab(activeTab.path)
  const isGitBranchDiff = !!activeTab && isGitBranchDiffTab(activeTab.path)
  const isGraphifyGraph = !!activeTab && isGraphifyGraphTab(activeTab.path)
  const isUsageGraph = !!activeTab && isUsageGraphTab(activeTab.path)
  const isAlarms = !!activeTab && isAlarmsTab(activeTab.path)
  const isUpdate = !!activeTab && isUpdateTab(activeTab.path)
  const isTodoBoard = !!activeTab && isTodoBoardTab(activeTab.path)
  const isScript = !!activeTab && isScriptTab(activeTab.path)
  const isTodoDetail = !!activeTab && isTodoDetailTab(activeTab.path)
  const isTodoTrash = !!activeTab && isTodoTrashTab(activeTab.path)
  const isStore = !!activeTab && isStoreTab(activeTab.path)
  const isAppTab = !!activeTab && isAppTabPath(activeTab.path)
  const isLlamaModel = !!activeTab && isLlamaModelTab(activeTab.path)
  const isImagePreview = !!activeTab && isImagePreviewTab(activeTab.path)
  const isMarkdownPreview = !!activeTab && isMarkdownPreviewTab(activeTab.path)
  const isSvgViewer = !!activeTab && isSvgViewerTab(activeTab.path)
  const isPdfViewer = !!activeTab && isPdfViewerTab(activeTab.path)
  // Tabs that encode their real file path in a scheme (markdown-preview://,
  // git-diff://, git-commit-diff://) get it parsed back out by
  // breadcrumbPathForTab, so the breadcrumb shows there too. Image previews
  // and the rest have no breadcrumb.
  const isPlainFileTab =
    !!activeTab &&
    !isVirtual && !isTerminal && !isBrowser &&
    !isDiff && !isCommitDiff && !isGitLog && !isGitGraph && !isGitBranchDiff &&
    !isGraphifyGraph && !isUsageGraph && !isAlarms && !isUpdate && !isTodoBoard && !isScript && !isTodoDetail && !isTodoTrash && !isStore && !isAppTab &&
    !isLlamaModel && !isImagePreview && !isMarkdownPreview && !isSvgViewer && !isPdfViewer &&
    // A scratch tab has no file on disk yet, so there is no path to show —
    // without this the breadcrumb splits 'scratch://<uuid>' on '/' and
    // renders the scheme and the uuid as if they were folders.
    !isScratchTab(activeTab.path)
  const breadcrumbFilePath = activeTab ? breadcrumbPathForTab(activeTab.path, isPlainFileTab) : null

  // Cmd+R reloads just this pane's tab, never the whole window (a window
  // reload reruns the boot sync and looks like a restart). A focused browser
  // page catches Cmd+R itself (browserViews.ts); this covers the rest.
  // Terminals are left alone so a live shell/agent session is never killed.
  const reloadActiveRequest = useEditorStore((s) => s.reloadActiveRequest)
  const [remountKey, setRemountKey] = useState(0)
  useEffect(() => {
    if (reloadActiveRequest === 0 || !isActivePane || !activeTab || isTerminal) return
    if (isBrowser) {
      window.api.browserViewReload(getBrowserId(activeTab.path))
      return
    }
    if (isPlainFileTab) {
      // syncFromDisk itself skips tabs with unsaved edits.
      const path = activeTab.path
      window.api.readFile(path).then((content) => {
        useEditorStore.getState().syncFromDisk(path, content)
        setRemountKey((k) => k + 1)
      }).catch(() => {})
      return
    }
    setRemountKey((k) => k + 1)
    // Only a new request should trigger a reload, not a tab/pane change.
  }, [reloadActiveRequest])

  function activatePane() {
    setActivePane(paneId)
  }

  // A working-tree diff (isDiff — staged/unstaged) can go stale the same
  // way a regular file tab can: edited from outside the app, or staged/
  // unstaged via the terminal. Regular tabs get resynced by
  // syncOpenTabsFromDisk on fs:changed, but that only touches
  // editorStore's tab.content — diff content lives in this component's own
  // state, fetched imperatively, so it needs its own live-refresh trigger.
  // A commit diff (isCommitDiff) is comparing two fixed, immutable
  // commits, so it doesn't need this — but re-running the fetch for it
  // when the tick changes is harmless, just an extra no-op-ish IPC call.
  const [diffRefreshTick, setDiffRefreshTick] = useState(0)

  useEffect(() => {
    if (!projectRoot) return
    const offFs = window.api.onFsChanged((cwd) => {
      if (cwd === projectRoot) setDiffRefreshTick((t) => t + 1)
    })
    const offGit = window.api.onGitChanged((cwd) => {
      if (cwd === selectedRepo) {
        setDiffRefreshTick((t) => t + 1)
        // HEAD moved (commit/checkout/stage) - the cached blob is stale.
        refreshGutterRef.current()
        refreshBlameRef.current()
      }
    })
    return () => {
      offFs()
      offGit()
    }
  }, [projectRoot, selectedRepo])

  useEffect(() => {
    if (!activeTab || (!isDiff && !isCommitDiff)) {
      setDiffContent(null)
      return
    }

    let cancelled = false
    const request = isCommitDiff
      ? (() => {
          const { repoRoot, hash, path } = parseGitCommitDiffPath(activeTab.path)
          return window.api.gitCommitDiff(repoRoot, hash, path)
        })()
      : (() => {
          const { repoRoot, path, staged } = parseGitDiffPath(activeTab.path)
          return window.api.gitDiff(repoRoot, path, staged)
        })()
    request.then((content) => {
      if (!cancelled) setDiffContent(content)
    })

    return () => {
      cancelled = true
    }
  }, [activeTab?.path, isDiff, isCommitDiff, diffRefreshTick])

  useEffect(() => {
    if (!activeTab || isReadOnlyTab(activeTab) || isScratchTab(activeTab.path)) return

    let cancelled = false
    window.api.pathExists(activeTab.path).then((exists) => {
      if (!cancelled) {
        useEditorStore.getState().setTabMissing(activeTab.path, !exists)
      }
    })

    return () => {
      cancelled = true
    }
  }, [activeTab?.path])

  useEffect(() => {
    if (!revealRequest || revealRequest.path !== tabPath) return
    const editor = editorRef.current
    if (!editor) return

    editor.revealLineInCenter(revealRequest.line)
    editor.setPosition({ lineNumber: revealRequest.line, column: revealRequest.col })
    editor.focus()

    const model = editor.getModel()
    if (model) {
      decorationsRef.current?.clear()
      decorationsRef.current = editor.createDecorationsCollection([{
        range: {
          startLineNumber: revealRequest.line,
          startColumn: revealRequest.col,
          endLineNumber: revealRequest.line,
          endColumn: revealRequest.col + revealRequest.searchTerm.length,
        },
        options: { inlineClassName: 'search-reveal-highlight' },
      }])
      setTimeout(() => decorationsRef.current?.clear(), 3000)
    }

    useEditorStore.getState().clearRevealRequest()
  }, [revealRequest, tabPath])

  return (
    <div
      data-pane-id={paneId}
      className={[
        'h-full min-h-0 flex flex-col bg-panel overflow-hidden outline outline-1 -outline-offset-1',
        isActivePane ? 'outline-accent/50' : 'outline-transparent',
      ].join(' ')}
      onMouseDown={activatePane}
    >
      <TabBar paneId={paneId} />
      {breadcrumbFilePath &&
        !(notesRoot && breadcrumbFilePath.startsWith(notesRoot + '/')) && (
          <EditorBreadcrumb
            path={breadcrumbFilePath}
            projectRoot={projectRoot}
            right={
              isMarkdownFile(breadcrumbFilePath) ? (
                <PreviewModeToggleButton
                  filePath={breadcrumbFilePath}
                  previewPath={buildMarkdownPreviewPath(breadcrumbFilePath)}
                  sourceLabel="Open MD File"
                  mode={isMarkdownPreview ? 'preview' : 'editor'}
                  paneId={paneId}
                />
              ) : isSvgFile(breadcrumbFilePath) ? (
                <PreviewModeToggleButton
                  filePath={breadcrumbFilePath}
                  previewPath={buildSvgViewerPath(breadcrumbFilePath)}
                  sourceLabel="Open SVG File"
                  mode={isSvgViewer ? 'preview' : 'editor'}
                  paneId={paneId}
                />
              ) : diffFilePathForTab(activeTab?.path ?? '') ? (
                <OpenFileButton absPath={breadcrumbFilePath} paneId={paneId} refreshKey={diffRefreshTick} />
              ) : null
            }
          />
        )}
      <div className="relative flex-1 min-h-0 overflow-hidden">
      <PaneDropZoneOverlay paneId={paneId} />
      {editorContextMenu && editorRef.current && (
        <EditorContextMenu
          x={editorContextMenu.x}
          y={editorContextMenu.y}
          editor={editorRef.current}
          getText={() => (editorRef.current && activeTab ? editorSelectionForAssistant(editorRef.current, activeTab.path, projectRoot) : null)}
          onClose={() => setEditorContextMenu(null)}
        />
      )}
      <Fragment key={remountKey}>
      {activeTab ? (
        isTerminal ? (
          <TerminalTab key={activeTab.path} terminalId={getTerminalId(activeTab.path)} />
        ) : isBrowser ? (
          <BrowserTab key={activeTab.path} browserId={getBrowserId(activeTab.path)} />
        ) : isVirtual ? (
          appSettingsIdFromPath(activeTab.path) ? (
            <AppSettingsView key={activeTab.path} appId={appSettingsIdFromPath(activeTab.path)!} />
          ) : activeTab.path === GIT_SETTINGS_TAB_PATH ? (
            <GitSettingsPage />
          ) : activeTab.path === EDITOR_SETTINGS_TAB_PATH ? (
            <EditorSettingsPage />
          ) : activeTab.path === SOUNDS_SETTINGS_TAB_PATH ? (
            <SoundsSettingsPage />
          ) : activeTab.path === FILE_TREE_SETTINGS_TAB_PATH ? (
            <FileTreeSettingsPage />
          ) : activeTab.path === ABOUT_SETTINGS_TAB_PATH ? (
            <AboutSettingsPage />
          ) : activeTab.path === BROWSER_SETTINGS_TAB_PATH ? (
            <BrowserSettingsPage />
          ) : activeTab.path === MODELS_SETTINGS_TAB_PATH ? (
            <ModelsSettingsPage />
          ) : activeTab.path === CLAUDE_SETTINGS_TAB_PATH ? (
            <ClaudeSettingsPage />
          ) : activeTab.path === CODEX_SETTINGS_TAB_PATH ? (
            <CodexSettingsPage />
          ) : activeTab.path === BRIDGE_SETTINGS_TAB_PATH ? (
            <BridgeSettingsPage />
          ) : activeTab.path === GRAPHIFY_SETTINGS_TAB_PATH ? (
            <GraphifySettingsPage />
          ) : activeTab.path === MOBILE_SETTINGS_TAB_PATH ? (
            <MobileSettingsPage />
          ) : activeTab.path === TODO_SETTINGS_TAB_PATH ? (
            <TodoSettingsPage />
          ) : activeTab.path === NOTES_SETTINGS_TAB_PATH ? (
            <NotesSettingsPage />
          ) : activeTab.path === AGENT_TOOLING_SETTINGS_TAB_PATH ? (
            <AgentToolingSettingsPage />
          ) : activeTab.path === STORE_SETTINGS_TAB_PATH ? (
            <StoreSettingsPage />
          ) : activeTab.path === SCRIPTS_SETTINGS_TAB_PATH ? (
            <ScriptsSettingsPage />
          ) : activeTab.path === LLAMA_SETTINGS_TAB_PATH ? (
            <LlamaSettingsPage />
          ) : activeTab.path === GENERAL_SETTINGS_TAB_PATH ? (
            <GeneralSettingsPage />
          ) : activeTab.path === DISPLAY_TAB_PATH ? (
            <DisplayPage />
          ) : (
            <DisplayPage />
          )
        ) : isGitLog ? (
          <GitLogView />
        ) : isGitGraph ? (
          <GitGraphPage />
        ) : isGraphifyGraph ? (
          <GraphifyGraphPage />
        ) : isUsageGraph ? (
          <UsageGraphPage />
        ) : isAlarms ? (
          <AlarmsPage />
        ) : isUpdate ? (
          <UpdatePage />
        ) : isTodoTrash ? (
          <TodoTrashPage />
        ) : isAppTab ? (
          <AppTabView key={activeTab.path} path={activeTab.path} />
        ) : isStore ? (
          (() => {
            const appId = storeAppIdFromPath(activeTab.path)
            const serverId = storeServerIdFromPath(activeTab.path)
            return appId ? <StoreAppPage key={appId} appId={appId} />
              : serverId ? <LanguageServerPage key={serverId} serverId={serverId} />
              : <StorePage />
          })()
        ) : isTodoBoard ? (
          <TodoBoardPage key={activeTab.path} projectId={getTodoBoardProjectId(activeTab.path)} />
        ) : isScript ? (
          <ScriptEditorPage
            key={activeTab.path}
            scriptId={getScriptId(activeTab.path)}
            monacoTheme={monacoTheme}
            beforeMount={defineMonacoThemes}
            fontSize={editorFontSize}
            font={font}
          />
        ) : isLlamaModel ? (
          <LlamaCreateModelPage
            key={activeTab.path}
            modelId={getLlamaModelId(activeTab.path) === 'new' ? null : getLlamaModelId(activeTab.path)}
          />
        ) : isTodoDetail ? (
          <TodoDetailPage key={activeTab.path} {...getTodoDetailIds(activeTab.path)} />
        ) : isGitBranchDiff ? (
          <GitBranchDiffPage />
        ) : isImagePreview ? (
          <ImageViewer key={activeTab.path} path={parseImagePreviewPath(activeTab.path)} />
        ) : isMarkdownPreview ? (
          <MarkdownViewer key={activeTab.path} path={parseMarkdownPreviewPath(activeTab.path)} />
        ) : isSvgViewer ? (
          <SvgViewer key={activeTab.path} path={parseSvgViewerPath(activeTab.path)} />
        ) : isPdfViewer ? (
          <PdfViewer key={activeTab.path} path={parsePdfViewerPath(activeTab.path)} />
        ) : (isDiff || isCommitDiff) ? (
          <div className="h-full overflow-hidden">
            {diffContent && (
              <DiffEditor
                key={activeTab.path}
                original={diffContent.original}
                modified={diffContent.modified}
                language={detectLang(activeTab.path)}
                theme={monacoTheme}
                beforeMount={defineMonacoThemes}
                options={{
                  readOnly: true,
                  renderSideBySide: true,
                  fontSize: editorFontSize,
                  fontFamily: font,
                  minimap: { enabled: false },
                  scrollBeyondLastLine: false,
                  automaticLayout: true,
                  wordWrap: wordWrapEnabled ? 'on' : 'off',
                }}
                onMount={(editor, monaco) => {
                  const modified = editor.getModifiedEditor()
                  addEditorCommand(modified, monaco.KeyMod.CtrlCmd | monaco.KeyCode.Equal, () => {
                    useInstanceFontSizeStore.getState().increase(activeTab.path)
                  })
                  addEditorCommand(modified, monaco.KeyMod.CtrlCmd | monaco.KeyCode.Minus, () => {
                    useInstanceFontSizeStore.getState().decrease(activeTab.path)
                  })
                  addEditorCommand(modified, monaco.KeyMod.CtrlCmd | monaco.KeyCode.Digit0, () => {
                    useInstanceFontSizeStore.getState().reset(activeTab.path)
                  })
                  addEditorCommand(modified, monaco.KeyMod.Alt | monaco.KeyCode.KeyZ, () => {
                    useEditorSettingsStore.getState().toggleWordWrap()
                  })
                }}
              />
            )}
          </div>
        ) : (
          <div className="relative h-full overflow-hidden">
            <EditorFindBox paneId={paneId} editor={findEditor} />
            {inlineEdit && <InlineEdit view={inlineEdit} />}
            {selectionBar && selectionBarEnabled && !inlineEdit && findEditor && (
              <SelectionBar
                anchor={selectionBar}
                getText={() => editorSelectionForAssistant(findEditor, activeTab.path, projectRoot)}
                inlineEditTooLong={isSelectionTooLongForInlineEdit(findEditor)}
                onInlineEdit={() => openInlineEdit(findEditor)}
                onDone={() => setSelectionBar(null)}
              />
            )}
            <MonacoEditor
              key={`${paneId}:${activeTab.path}`}
              value={activeTab.content}
              language={detectLang(activeTab.path)}
              theme={monacoTheme}
              beforeMount={defineMonacoThemes}
              options={{
                fontSize: editorFontSize,
                fontFamily: font,
                minimap: { enabled: false },
                scrollBeyondLastLine: false,
                lineNumbers: 'on',
                renderLineHighlight: 'all',
                padding: { top: 8 },
                automaticLayout: true,
                inlineSuggest: { enabled: true },
                wordWrap: wordWrapEnabled ? 'on' : 'off',
                // Monaco's own native menu is replaced with EditorContextMenu
                // below (rendered on editor.onContextMenu, wired in onMount) -
                // matches the rest of the app's context menus and lets us
                // control exactly what's in it (e.g. hiding "Change All
                // Occurrences" per the editor settings toggle) without
                // reaching into Monaco's menu-registry internals.
                contextmenu: false,
              }}
              onChange={(val) => updateContent(activeTab.path, val ?? '')}
              onMount={(editor, monaco) => {
                editorRef.current = editor
                setFindEditor(editor)
                editor.onDidDispose(() => setFindEditor((current) => (current === editor ? null : current)))
                editor.onContextMenu((e) => {
                  setEditorContextMenu({ x: e.event.posx, y: e.event.posy })
                })
                attachSelectionBar(editor, setSelectionBar)
                registerAutocompleteProvider(monaco)
                registerInlineEditCommands(editor, monaco, setInlineEdit)
                registerLspProviders(monaco)
                const model = editor.getModel()
                if (model) registerModelPath(model, activeTab.path)
                editor.onDidFocusEditorWidget(() => {
                  activatePane()
                  setLastFocusedEditor(editor)
                })
                // Footer cursor position (VIDE-140): published by the
                // focused editor, and on mount for the active pane so a freshly
                // opened file shows its position before it's clicked into.
                const cursorOwner = {}
                const publishCursor = () => {
                  const position = editor.getPosition()
                  if (!position) return
                  useEditorCursorStore.getState().publish(cursorOwner, {
                    path: activeTab.path,
                    line: position.lineNumber,
                    column: position.column,
                  })
                }
                if (isActivePane) publishCursor()
                editor.onDidFocusEditorText(publishCursor)
                editor.onDidChangeCursorPosition(() => {
                  if (editor.hasTextFocus() || useEditorCursorStore.getState().owner === cursorOwner) publishCursor()
                })
                editor.onDidDispose(() => useEditorCursorStore.getState().release(cursorOwner))
                addEditorCommand(editor, monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
                  activatePane()
                  saveActiveTab({ allowCreateMissing: true })
                })
                addEditorCommand(editor, monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyD, () => {
                  activatePane()
                  useEditorStore.getState().splitActivePane('horizontal')
                })
                addEditorCommand(editor, 
                  monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyD,
                  () => {
                    activatePane()
                    useEditorStore.getState().splitActivePane('vertical')
                  }
                )
                // In-file find / replace is our own box (EditorFindBox), not Monaco's
                // built-in widget: these bindings take over its keys. Cmd+Shift+F
                // (below) is the project-wide search in the sidebar Search panel.
                const openFind = (replace?: boolean) => {
                  activatePane()
                  const selection = editor.getSelection()
                  const model = editor.getModel()
                  const seed = selection && !selection.isEmpty() && model ? model.getValueInRange(selection) : null
                  useEditorFindStore.getState().openFind(paneId, { replace, seed })
                }
                const stepFind = (delta: 1 | -1) => {
                  activatePane()
                  useEditorFindStore.getState().requestNav(paneId, delta)
                }
                addEditorCommand(editor, monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyF, () => openFind())
                addEditorCommand(editor, monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.KeyF, () => openFind(true))
                addEditorCommand(editor, monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyH, () => openFind(true))
                addEditorCommand(editor, monaco.KeyCode.F3, () => stepFind(1))
                addEditorCommand(editor, monaco.KeyMod.Shift | monaco.KeyCode.F3, () => stepFind(-1))
                addEditorCommand(editor, monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyG, () => stepFind(1))
                addEditorCommand(editor, monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyG, () => stepFind(-1))
                addEditorCommand(editor, 
                  monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyF,
                  () => { useGlobalSearchStore.getState().requestFocus() }
                )
                addEditorCommand(editor, monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyP, () => {
                  useSearchStore.getState().openCommandPalette()
                })
                addEditorCommand(editor, monaco.KeyMod.Alt | monaco.KeyCode.KeyZ, () => {
                  useEditorSettingsStore.getState().toggleWordWrap()
                })
                addEditorCommand(editor, 
                  monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyP,
                  () => { useSearchStore.getState().openActionPalette() }
                )
                addEditorCommand(editor, monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyT, () => {
                  const id = Date.now().toString(36)
                  useEditorStore.getState().openTab({ path: `terminal://${id}`, content: '', dirty: false })
                })
                addEditorCommand(editor, monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyL, () => {
                  activatePane()
                  const text = editorSelectionForAssistant(editor, activeTab.path, projectRoot)
                  if (text) useClaudeStore.getState().sendSelection(text)
                  else useClaudeStore.getState().focusChat()
                })
                addEditorCommand(editor, monaco.KeyMod.CtrlCmd | monaco.KeyCode.Equal, () => {
                  useInstanceFontSizeStore.getState().increase(activeTab.path)
                })
                addEditorCommand(editor, monaco.KeyMod.CtrlCmd | monaco.KeyCode.Minus, () => {
                  useInstanceFontSizeStore.getState().decrease(activeTab.path)
                })
                addEditorCommand(editor, monaco.KeyMod.CtrlCmd | monaco.KeyCode.Digit0, () => {
                  useInstanceFontSizeStore.getState().reset(activeTab.path)
                })

                // handle reveal if request was set before this editor mounted
                const req = useEditorStore.getState().revealRequest
                if (req && req.path === activeTab?.path) {
                  editor.revealLineInCenter(req.line)
                  editor.setPosition({ lineNumber: req.line, column: req.col })
                  editor.focus()
                  decorationsRef.current = editor.createDecorationsCollection([{
                    range: {
                      startLineNumber: req.line,
                      startColumn: req.col,
                      endLineNumber: req.line,
                      endColumn: req.col + req.searchTerm.length,
                    },
                    options: { inlineClassName: 'search-reveal-highlight' },
                  }])
                  setTimeout(() => decorationsRef.current?.clear(), 3000)
                  useEditorStore.getState().clearRevealRequest()
                }

                // Gutter change indicators: diff the file's git HEAD blob
                // against the live buffer, live as you type (debounced),
                // not just on save - matches VS Code's behavior.
                //
                // headContent/debounceTimer/cancelled are local to this one
                // mount, not the pane-level refs above (gutterDecorationsRef,
                // refreshGutterRef) - Monaco remounts per file via its own
                // `key`, and headContentRef/refreshGutterRef used to be reset
                // in-place here, so a fetch or debounce timer left in flight
                // from the PREVIOUS file could resolve after the switch and
                // paint decorations using the new file's editor/model with
                // the old file's HEAD content. `cancelled` (flipped by
                // onDidDispose, which fires whenever this exact editor
                // instance is torn down - tab switch or otherwise) closes
                // that window, and also makes a stale refreshGutterRef
                // harmless if the pane switches to a non-file tab, since the
                // old closure just no-ops instead of touching a disposed
                // editor.
                let cancelled = false
                let headContent: string | null = null
                let debounceTimer: ReturnType<typeof setTimeout> | null = null
                gutterDecorationsRef.current = editor.createDecorationsCollection([])
                inlineDiffDecorationsRef.current = editor.createDecorationsCollection([])

                async function applyGutterDecorations() {
                  if (cancelled || !activeTab) return
                  if (headContent === null) {
                    const fileRepoRoot = useGitReposStore.getState().resolveRepoForPath(activeTab.path)
                    if (!fileRepoRoot) return
                    const relPath = toRelativePath(activeTab.path, fileRepoRoot)
                    try {
                      headContent = await window.api.gitFileAtHead(fileRepoRoot, relPath)
                    } catch {
                      return
                    }
                    if (cancelled) return
                  }
                  const model = editor.getModel()
                  if (!model) return
                  // One diffLines pass powers both decoration collections: the
                  // gutter's whole-line markers, and - only for the lines it
                  // already flags 'modified' - the inline word-diff highlight
                  // below. Never runs word/char-level diffing on added/removed/
                  // unchanged lines or the whole file.
                  const { changes, inlineDiffs } = computeDiff(headContent, model.getValue())
                  const showInline = useEditorSettingsStore.getState().inlineDiffEnabled
                  gutterDecorationsRef.current?.set(changes.map((c) => ({
                    range: new monaco.Range(c.startLine, 1, c.endLine, 1),
                    options: {
                      isWholeLine: true,
                      // A 'deleted' marker sits on the unchanged line above
                      // the gap, so washing it would mark that line changed.
                      className: showInline && c.type !== 'deleted' ? `git-line-${c.type}` : undefined,
                      lineNumberClassName: `git-gutter-${c.type}`,
                      // Same colour as the gutter mark, in the scrollbar, so
                      // changes further down a long file can be found.
                      overviewRuler: { color: gitChangeRulerColor(c.type), position: monaco.editor.OverviewRulerLane.Left },
                    },
                  })))
                  inlineDiffDecorationsRef.current?.set(!showInline ? [] : inlineDiffs.flatMap((d) => d.ranges.map((r) => ({
                    range: new monaco.Range(d.line, r.startColumn, d.line, r.endColumn),
                    options: { inlineClassName: 'git-inline-diff-modified' },
                  }))))
                }

                reapplyGutterRef.current = () => {
                  applyGutterDecorations()
                }

                refreshGutterRef.current = () => {
                  headContent = null
                  applyGutterDecorations()
                }

                // Resolves the repo and attaches current-line blame; retried below since repo discovery can still be in flight at mount.
                function ensureBlameAttached() {
                  if (blameHandleRef.current || cancelled || !activeTab) return
                  if (!useEditorSettingsStore.getState().blameAnnotationsEnabled) return
                  const blameRepoRoot = useGitReposStore.getState().resolveRepoForPath(activeTab.path)
                  if (!blameRepoRoot) return
                  const blameRelPath = toRelativePath(activeTab.path, blameRepoRoot)
                  const blame = attachCurrentLineBlame(editor, monaco, {
                    repoRoot: blameRepoRoot,
                    relPath: blameRelPath,
                    display: useEditorSettingsStore.getState().blameDisplayMode,
                  })
                  blameHandleRef.current = blame
                  refreshBlameRef.current = blame.refresh
                }
                refreshBlameRef.current = ensureBlameAttached
                ensureBlameAttachedRef.current = ensureBlameAttached
                ensureBlameAttached()
                // Retry on selection change too - repo discovery may still be in flight at mount, and only content edits retried this before.
                editor.onDidChangeCursorSelection(() => ensureBlameAttached())
                // Focusing a pane with no blame (file outside any repo, or blame off) clears the
                // footer, so it never keeps showing another pane's blame for the wrong file.
                editor.onDidFocusEditorText(() => {
                  if (!blameHandleRef.current) useFooterBlameStore.setState({ blame: null, owner: null })
                })

                editor.onDidDispose(() => {
                  cancelled = true
                  if (debounceTimer) clearTimeout(debounceTimer)
                  setEditorContextMenu(null)
                  if (getLastFocusedEditor() === editor) setLastFocusedEditor(null)
                  blameHandleRef.current?.dispose()
                  blameHandleRef.current = null
                })

                applyGutterDecorations()
                editor.onDidChangeModelContent(() => {
                  if (debounceTimer) clearTimeout(debounceTimer)
                  debounceTimer = setTimeout(() => {
                    applyGutterDecorations()
                    ensureBlameAttached()
                  }, 300)
                })
              }}
            />
          </div>
        )
      ) : (
        <div className="h-full flex items-center justify-center">
          <p className="text-fg-subtle text-sm">Select a tab for this pane</p>
        </div>
      )}
      </Fragment>
      </div>
    </div>
  )
}
