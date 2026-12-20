import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { MouseEvent, ReactNode } from 'react'
import type { GitFileEntry } from '@/types/index'
import { COMMIT_MESSAGE_ERROR, COMMIT_MESSAGE_LOGIN_ERROR, useGitStore, useRepoGitState } from '@/stores/gitStore'
import { useEditorStore } from '@/stores/editorStore'
import { useGitGraphStore } from '@/stores/gitGraphStore'
import { buildGitDiffPath } from './paths'
import { GIT_BRANCH_DIFF_TAB_PATH, GIT_GRAPH_TAB_PATH } from '@/components/Settings/paths'
import { Modal } from '@/components/ui/Modal'
import { ConfirmTrashModal } from '@/components/ui/ConfirmTrashModal'
import { clampToViewport } from '@/components/ui/clampToViewport'
import { useSearchStore } from '@/stores/searchStore'
import { FileRow } from './FileRow'
import { ConfirmForcePushModal } from './ConfirmForcePushModal'
import { useForcePushConfirm } from './useForcePushConfirm'
import { useGitResetConfirm } from './useGitResetConfirm'
import { ConfirmUndoCommitModal } from './ConfirmUndoCommitModal'
import { ConfirmHardResetModal } from './ConfirmHardResetModal'
import { GitResetPalette } from './GitResetPalette'
import type { TextModel } from '../../../electron/textModelTypes'
import { useCommitMessageSettingsStore } from '@/stores/commitMessageSettingsStore'
import { pickTextModelGif, TextModelIcon } from '@/components/ActivityBar/TextModelIcon'
import { ContextMenuButton, ContextMenuDivider } from './ContextMenu'
import { resolveTextModel, textModelType } from '@/lib/textModels'
import { useGitReposStore } from '@/stores/gitReposStore'
import { useGitOpenReposStore } from '@/stores/gitOpenReposStore'
import { useSidebarUiStore } from '@/stores/sidebarUiStore'
import { accentSolidColor, pillButtonClass } from '@/components/ui/pillButton'
import { useCoverNativeViews } from '@/lib/nativeViewCover'
import { applySelectionClick, EMPTY_SELECTION, isMultiSelected, selectionModifiers, type Selection } from '@/lib/multiSelect'

// Unpushed commits turn the Push pill amber instead of the shared accent
// fill — amber-400/500 is already this codebase's "needs your attention"
// colour (modified files in FileRow, the undo-commit warning, the TabBar
// badge), so it reads as a nag without introducing a new colour. Only the
// Push pill takes it; the rest of the row stays on accent.
const pendingPushColor = 'bg-amber-500/80 text-black hover:bg-amber-500'

interface ContextMenuState {
  x: number
  y: number
  file: GitFileEntry
  staged: boolean
  // Set when the right-clicked row is part of a 2+ multi-selection: the menu
  // then acts on all of these files.
  files?: GitFileEntry[]
}

interface HeaderMenuState {
  x: number
  y: number
}

function DiscardAllIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none">
      <path d="M4 7h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10 11v6M14 11v6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

// A single seamless pill: the main action fills most of the width, a
// divider-separated chevron segment on the right opens a full-width options
// panel underneath (or above, via `direction`, for triggers near the bottom
// of the panel — e.g. a future Push variant — that don't have room below).
function SplitCommandButton({
  label,
  onClick,
  disabled,
  colorClassName,
  open,
  onToggleOptions,
  onCloseOptions,
  direction,
  children,
  optionsChildren,
  badge,
  anchorRow,
  hideChevron,
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  colorClassName: string
  open: boolean
  onToggleOptions: () => void
  onCloseOptions: () => void
  direction: 'down' | 'up'
  children: ReactNode
  optionsChildren: ReactNode
  badge?: ReactNode
  // When two of these sit side by side (Pull/Push), the dropdown should
  // span the whole row rather than just its own half — the caller marks
  // both as anchorRow and makes the shared row div `relative` itself, so
  // this one's own root skips `relative` and lets the dropdown's
  // `absolute left-0 right-0` resolve against that row instead.
  anchorRow?: boolean
  // Git Functions has no primary action separate from "open the list" —
  // there's nothing to split, so the chevron segment (and its divider)
  // is hidden and `onClick` doubles as the only way to toggle the panel.
  hideChevron?: boolean
}) {
  const rootRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    function handlePointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) onCloseOptions()
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  return (
    <div ref={rootRef} className={anchorRow ? 'flex-1 min-w-0' : 'relative flex-1 min-w-0'}>
      <div className={['flex h-7 rounded-full overflow-hidden transition-colors', colorClassName].join(' ')}>
        <button
          type="button"
          disabled={disabled}
          onClick={onClick}
          aria-haspopup={hideChevron ? 'true' : undefined}
          aria-expanded={hideChevron ? open : undefined}
          className="relative flex-1 min-w-0 flex items-center justify-center text-xs font-semibold transition-colors hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {children}
          {hideChevron && (
            <span className="absolute right-0 top-0 bottom-0 w-7 flex items-center justify-center border-l border-black/15">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" className={direction === 'up' ? 'rotate-180' : ''}>
                <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
          )}
          {badge && (
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2">{badge}</span>
          )}
        </button>
        {!hideChevron && (
          <button
            type="button"
            aria-label={`${label} options`}
            aria-haspopup="true"
            aria-expanded={open}
            disabled={disabled}
            onClick={onToggleOptions}
            className="w-7 shrink-0 flex items-center justify-center border-l border-black/15 transition-colors hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" className={direction === 'up' ? 'rotate-180' : ''}>
              <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}
      </div>

      {open && (
        <div
          className={[
            'absolute left-0 right-0 z-30 rounded-md border border-border bg-popover shadow-2xl shadow-black/40 p-2.5',
            direction === 'down' ? 'top-[calc(100%+4px)]' : 'bottom-[calc(100%+4px)]',
          ].join(' ')}
        >
          {optionsChildren}
        </div>
      )}
    </div>
  )
}

const COMMIT_MODEL_NAMES = { claude: 'Claude', codex: 'Codex', bridge: 'Bridge', llama: 'Llama' }

export function RepoSection({ repo, showHeader }: { repo: string; showHeader: boolean }) {
  const selectedRepo = useGitReposStore((s) => s.selectedRepo)
  const selectRepo = useGitReposStore((s) => s.selectRepo)
  // "Expanded" and "active" are the same concept: only the selected repo's
  // body is ever shown, so there's never a mismatch between which card looks
  // open and which one the footer/highlight refers to.
  const isExpanded = !showHeader || repo === selectedRepo
  const closeRepo = useGitOpenReposStore((s) => s.closeRepo)
  const closeAll = useGitOpenReposStore((s) => s.closeAll)
  const { branch, status, commitMessage, commandStatus, aheadBehind } = useRepoGitState(repo)
  // getAheadBehind() returns null when the branch has no upstream at all, so
  // there is no meaningful count to show and Publish Branch — not Push — is
  // the action that applies. Treat that as "nothing pending" rather than
  // nagging with a number that doesn't exist yet.
  const unpushedCount = aheadBehind?.ahead ?? 0
  // refresh() sets branch and aheadBehind together, so a known branch with a
  // null aheadBehind means it has no upstream yet: Publish Branch becomes the
  // primary one-click action instead of a Push that would just fail. A
  // detached HEAD (branch null) keeps Push. After a successful publish,
  // runCommand's refresh picks up the new upstream and flips this back.
  const needsPublish = branch !== null && aheadBehind === null
  const {
    refresh,
    refreshStatus,
    stage,
    unstage,
    stageAll,
    unstageAll,
    discard,
    discardAll,
    setCommitMessage,
    setCommitMessageError,
    commit,
    fetch: gitFetch,
    pull,
    push,
    publishBranch,
  } = useGitStore()
  const openTab = useEditorStore((s) => s.openTab)
  const loadGraph = useGitGraphStore((s) => s.load)
  const { forceAction, requestForce, closeForce } = useForcePushConfirm(repo)
  const { step: resetStep, requestResetToHead, requestUndoCommit, requestHardReset, pickRef, close: closeReset } = useGitResetConfirm()
  const commitMessageEnabled = useCommitMessageSettingsStore((s) => s.enabled)
  const commitMessageModel = useCommitMessageSettingsStore((s) => s.model)
  const commitMessagePrompt = useCommitMessageSettingsStore((s) => s.prompt)
  const commitMessageRocky = useCommitMessageSettingsStore((s) => s.rules === 'rocky')
  const [generatingMessage, setGeneratingMessage] = useState(false)
  const [generatingGif, setGeneratingGif] = useState<string | null>(null)

  async function generateCommitMessage() {
    setGeneratingMessage(true)
    setGeneratingGif(pickTextModelGif(commitMessageModel, commitMessageRocky))
    setCommitMessageError(repo, null)
    try {
      const diff = await window.api.gitStagedDiff(repo)
      let model: TextModel
      try {
        model = await resolveTextModel(commitMessageModel)
      } catch (error) {
        setCommitMessageError(repo, `${COMMIT_MESSAGE_ERROR} (${(error as Error).message})`)
        return
      }
      const result = await window.api.commitMessageGenerate(diff, model, commitMessagePrompt, commitMessageRocky)
      if ('message' in result) {
        setCommitMessage(repo, result.message)
      } else {
        setCommitMessageError(repo, result.error === 'auth' ? COMMIT_MESSAGE_LOGIN_ERROR : result.reason ? `${COMMIT_MESSAGE_ERROR} (${result.reason})` : COMMIT_MESSAGE_ERROR)
      }
    } catch (error) {
      console.error('commit message generation failed', error)
      setCommitMessageError(repo, COMMIT_MESSAGE_ERROR)
    } finally {
      setGeneratingMessage(false)
    }
  }

  const [menu, setMenu] = useState<ContextMenuState | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [headerMenu, setHeaderMenu] = useState<HeaderMenuState | null>(null)
  useCoverNativeViews(!!menu || !!headerMenu)
  const headerMenuRef = useRef<HTMLDivElement>(null)
  const [discardTarget, setDiscardTarget] = useState<GitFileEntry | null>(null)
  const [trashTarget, setTrashTarget] = useState<GitFileEntry | null>(null)
  const [discardAllConfirmOpen, setDiscardAllConfirmOpen] = useState(false)
  const [multiDiscardTarget, setMultiDiscardTarget] = useState<GitFileEntry[] | null>(null)
  // Cmd/Shift-click selection, confined to one list (Staged or Changes).
  const [rawSelection, setSelection] = useState<Selection & { staged: boolean }>({ ...EMPTY_SELECTION, staged: false })
  const [commitOptionsOpen, setCommitOptionsOpen] = useState(false)
  const [pullOptionsOpen, setPullOptionsOpen] = useState(false)
  const [pushOptionsOpen, setPushOptionsOpen] = useState(false)
  const [gitFunctionsOpen, setGitFunctionsOpen] = useState(false)

  // Mount does a full refresh (branch + ahead/behind + status): every section's
  // header shows branch and ahead/behind, not just the selected repo's, and
  // refresh() is the only action that populates those. Refocus deliberately
  // drops back to refreshStatus() — working-tree state is what goes stale while
  // the window is in the background, and a full refresh here would add two
  // extra IPC round-trips per open repo every time the window is focused.
  useEffect(() => {
    refresh(repo)
    const onFocus = () => refreshStatus(repo)
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [repo, refresh, refreshStatus])

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const closeOnEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null) }
    window.addEventListener('click', close)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [menu])

  // Measure the actual rendered menu and clamp for real, before paint —
  // a hardcoded size estimate at the click site can under-guess it and let
  // the menu overhang the window.
  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return
    const rect = menuRef.current.getBoundingClientRect()
    const clamped = clampToViewport(menu.x, menu.y, rect.width, rect.height)
    menuRef.current.style.left = `${clamped.x}px`
    menuRef.current.style.top = `${clamped.y}px`
  }, [menu])

  useEffect(() => {
    if (!headerMenu) return
    const close = () => setHeaderMenu(null)
    const closeOnEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') setHeaderMenu(null) }
    window.addEventListener('click', close)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [headerMenu])

  useLayoutEffect(() => {
    if (!headerMenu || !headerMenuRef.current) return
    const rect = headerMenuRef.current.getBoundingClientRect()
    const clamped = clampToViewport(headerMenu.x, headerMenu.y, rect.width, rect.height)
    headerMenuRef.current.style.left = `${clamped.x}px`
    headerMenuRef.current.style.top = `${clamped.y}px`
  }, [headerMenu])

  function openHeaderMenu(event: MouseEvent) {
    event.preventDefault()
    event.stopPropagation()
    setHeaderMenu({ x: event.clientX, y: event.clientY })
  }

  function listFor(staged: boolean): GitFileEntry[] {
    return staged ? status.staged : status.unstaged
  }

  function handleRowClick(event: MouseEvent, file: GitFileEntry, staged: boolean) {
    const modifiers = selectionModifiers(event)
    if (modifiers.toggle || modifiers.range) {
      // Selecting in the other list starts over there.
      const base = rawSelection.staged === staged ? selection : EMPTY_SELECTION
      const ordered = listFor(staged).map((f) => f.path)
      setSelection({ ...applySelectionClick(base, file.path, ordered, modifiers), staged })
      return
    }
    setSelection({ paths: [file.path], anchor: file.path, staged })
    openDiff(file.path, staged)
  }

  function openContextMenu(event: MouseEvent, file: GitFileEntry, staged: boolean) {
    event.preventDefault()
    event.stopPropagation()
    const multi = rawSelection.staged === staged && isMultiSelected(selection, file.path)
    if (!multi) setSelection({ ...EMPTY_SELECTION, staged })
    const files = multi ? listFor(staged).filter((f) => selection.paths.includes(f.path)) : undefined
    setMenu({ x: event.clientX, y: event.clientY, file, staged, files })
  }

  async function discardOrTrashFiles(files: GitFileEntry[]) {
    setMultiDiscardTarget(null)
    setSelection({ ...EMPTY_SELECTION, staged: false })
    const tracked = files.filter((f) => f.status !== '?').map((f) => f.path)
    // New files have nothing to revert to, so they go to the Trash instead.
    for (const file of files.filter((f) => f.status === '?')) {
      try {
        await window.api.trashPath(`${repo}/${file.path}`)
      } catch (error) {
        console.error('Move to Trash failed', file.path, error)
      }
    }
    if (tracked.length > 0) await discard(repo, tracked)
    else await refreshStatus(repo)
  }

  function openDiff(path: string, staged: boolean) {
    openTab({ path: buildGitDiffPath(repo, path, staged), content: '', dirty: false })
  }

  // Shared by the Graph and List Diff buttons below.
  function openGitTab(path: string) {
    openTab({ path, content: '', dirty: false })
  }

  function copyPath(path: string) {
    navigator.clipboard?.writeText(path).catch(() => {
      const ta = document.createElement('textarea')
      ta.value = path
      ta.style.cssText = 'position:fixed;opacity:0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    })
  }

  async function trashUntrackedFile(file: GitFileEntry) {
    setTrashTarget(null)
    await window.api.trashPath(`${repo}/${file.path}`)
    await refreshStatus(repo)
  }

  // Fetch/Pull/Push/force-push/Publish Branch route through gitStore's
  // runCommand(), which can reveal the Git Log tab (always, or on failure,
  // per the gitLogAutoShow setting). That tab renders whichever repo is
  // *globally* selected, so acting on a non-selected repo would pop open a
  // log showing a different repo's buffer — worst on failure, where the user
  // sees an empty or unrelated log and can't tell why the action failed.
  // Commit goes through its own IPC path rather than runCommand, but it
  // refreshes the Graph tab for its repo, so it follows the same rule.
  // Selecting this repo first keeps those panels pointed at the repo being
  // acted on, same as the Branch/Graph/List Diff buttons already do.
  function runOnThisRepo(run: () => void) {
    selectRepo(repo)
    run()
  }

  const isUntracked = menu?.file.status === '?'
  const isTrackedChange = menu && !menu.staged && menu.file.status !== '?'
  const remoteActionDisabled = commandStatus === 'running'
  // Matches discardAllChanges' scope (git checkout -- .): only unstaged
  // changes to already-tracked files. Staged changes are deliberately left
  // out here (VIDE-11: staging used to look like a safe spot, but this used
  // to run `reset --hard HEAD` and wipe staged changes too) and untracked
  // ('?') entries aren't affected by that command either — the button would
  // otherwise look enabled but do nothing when only new/untracked files or
  // only staged changes are present.
  const hasDiscardableChanges = status.unstaged.some((file) => file.status !== '?')
  // Paths that a status refresh has removed from the list drop out.
  const selectedList = listFor(rawSelection.staged).map((f) => f.path)
  const selection: Selection = {
    paths: rawSelection.paths.filter((p) => selectedList.includes(p)),
    anchor: rawSelection.anchor,
  }
  const isRowSelected = (path: string, staged: boolean) => rawSelection.staged === staged && isMultiSelected(selection, path)
  const multiTrackedCount = menu?.files?.filter((f) => f.status !== '?').length ?? 0
  const multiUntrackedCount = (menu?.files?.length ?? 0) - multiTrackedCount

  const body = (
    <>
      <div className="px-3 py-2 border-b border-border shrink-0 flex flex-col gap-1.5">
        <div className="relative">
          <textarea
            value={commitMessage}
            onChange={(e) => setCommitMessage(repo, e.target.value)}
            placeholder="Message"
            rows={3}
            className={[
              'w-full resize-none rounded-sm border border-border bg-bg px-2 py-1.5 text-sm text-fg placeholder:text-fg-subtle focus:outline-hidden focus:ring-1 focus:ring-accent/50',
              commitMessageEnabled ? 'pb-8' : '',
            ].join(' ')}
          />
          {commitMessageEnabled && (
            <button
              type="button"
              title={`Generate commit message from staged changes with ${COMMIT_MODEL_NAMES[textModelType(commitMessageModel)]}`}
              disabled={generatingMessage || status.staged.length === 0}
              onClick={generateCommitMessage}
              className={[
                'absolute bottom-1.5 right-1.5 w-7 h-7 flex items-center justify-center rounded-md border border-transparent transition-colors overflow-hidden',
                generatingMessage
                  ? ''
                  : 'hover:border-border hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed',
              ].join(' ')}
            >
              {generatingMessage && generatingGif ? (
                // Randomly picked per generation in generateCommitMessage() — GIFs
                // loop natively, so this just plays until the request resolves.
                <img src={generatingGif} alt="Generating…" className="w-full h-full object-contain" />
              ) : (
                <span className={['flex [&>*]:max-h-5 [&>*]:max-w-5', generatingMessage ? 'animate-pulse' : ''].join(' ')}>
                  <TextModelIcon model={commitMessageModel} rocky={commitMessageRocky} />
                </span>
              )}
            </button>
          )}
        </div>
        <SplitCommandButton
          label="Commit"
          disabled={!commitMessage.trim() || status.staged.length === 0}
          onClick={() => runOnThisRepo(() => commit(repo))}
          colorClassName={accentSolidColor}
          open={commitOptionsOpen}
          onToggleOptions={() => setCommitOptionsOpen((v) => !v)}
          onCloseOptions={() => setCommitOptionsOpen(false)}
          direction="down"
          optionsChildren={
            <button
              type="button"
              disabled={!commitMessage.trim() || status.staged.length === 0}
              onClick={() => {
                runOnThisRepo(() => commit(repo, true))
                setCommitOptionsOpen(false)
              }}
              className="w-full flex flex-col items-start gap-0.5 rounded-sm px-2 py-1.5 text-left text-xs text-fg transition-colors hover:bg-white/5 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <span className="font-mono">Commit --no-verify</span>
              <span className="text-fg-subtle">Skip the pre-commit and commit-msg hooks for this commit.</span>
            </button>
          }
        >
          Commit
        </SplitCommandButton>
      </div>

      <div
        className={showHeader ? 'overflow-y-auto py-1' : 'flex-1 overflow-y-auto py-1'}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && selection.paths.length > 1) setSelection({ ...EMPTY_SELECTION, staged: false })
        }}
      >
        <div className="mb-2">
          <div className="flex items-center justify-between px-3 py-1">
            <span className="text-[0.6875rem] font-semibold text-fg-muted uppercase tracking-wider">
              Staged Changes ({status.staged.length})
            </span>
            <button
              type="button"
              onClick={() => unstageAll(repo)}
              className="text-[0.6875rem] text-fg-muted transition-colors hover:text-fg"
            >
              -
            </button>
          </div>
          {status.staged.map((file) => (
            <FileRow
              key={file.path}
              file={file}
              staged
              selected={isRowSelected(file.path, true)}
              onToggle={() => unstage(repo, file.path)}
              onOpenDiff={(e) => handleRowClick(e, file, true)}
              onContextMenu={(e) => openContextMenu(e, file, true)}
            />
          ))}
        </div>
        <div>
          <div className="flex items-center justify-between px-3 py-1">
            <span className="text-[0.6875rem] font-semibold text-fg-muted uppercase tracking-wider">
              Changes ({status.unstaged.length})
            </span>
            <span className="flex items-center gap-2">
              <button
                type="button"
                title="Discard All Changes"
                aria-label="Discard All Changes"
                disabled={!hasDiscardableChanges}
                onClick={() => setDiscardAllConfirmOpen(true)}
                className="text-fg-muted transition-colors hover:text-red-400 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-fg-muted"
              >
                <DiscardAllIcon />
              </button>
              <button
                type="button"
                onClick={() => stageAll(repo)}
                className="text-[0.6875rem] text-fg-muted transition-colors hover:text-fg"
              >
                +
              </button>
            </span>
          </div>
          {status.unstaged.map((file) => (
            <FileRow
              key={file.path}
              file={file}
              staged={false}
              selected={isRowSelected(file.path, false)}
              onToggle={() => stage(repo, file.path)}
              onOpenDiff={(e) => handleRowClick(e, file, false)}
              onContextMenu={(e) => openContextMenu(e, file, false)}
            />
          ))}
        </div>
      </div>

      <div className="border-t border-border shrink-0 px-3 py-2 flex flex-col gap-1.5">
        <button
          type="button"
          className={`w-full rounded-2xl flex flex-col items-center justify-center gap-1 py-2 px-3 min-w-0 overflow-hidden font-bold tracking-tight transition-colors active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed ${accentSolidColor}`}
          disabled={remoteActionDisabled}
          onClick={() => { selectRepo(repo); useSearchStore.getState().openBranchPalette() }}
        >
          <span className="leading-none text-[0.625rem] uppercase tracking-wide opacity-80">Checkout</span>
          <span className="truncate max-w-full leading-none text-sm font-mono normal-case tracking-normal">{branch ?? '—'}</span>
        </button>
        <div className="relative flex gap-1.5">
          <SplitCommandButton
            label="Pull"
            disabled={remoteActionDisabled}
            onClick={() => runOnThisRepo(() => pull(repo))}
            colorClassName={accentSolidColor}
            open={pullOptionsOpen}
            onToggleOptions={() => setPullOptionsOpen((v) => !v)}
            onCloseOptions={() => setPullOptionsOpen(false)}
            direction="up"
            anchorRow
            optionsChildren={
              <div className="flex flex-col gap-0.5">
                <button
                  type="button"
                  disabled={remoteActionDisabled}
                  onClick={() => { runOnThisRepo(() => gitFetch(repo)); setPullOptionsOpen(false) }}
                  className="w-full flex flex-col items-start gap-0.5 rounded-sm px-2 py-1.5 text-left text-xs text-fg transition-colors hover:bg-white/5 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <span className="font-semibold">Fetch</span>
                  <span className="text-fg-subtle">Fetch from the remote without merging into your branch.</span>
                </button>
              </div>
            }
          >
            Pull
          </SplitCommandButton>
          <SplitCommandButton
            label={needsPublish ? 'Publish' : 'Push'}
            disabled={remoteActionDisabled}
            onClick={() => runOnThisRepo(() => (needsPublish && branch ? publishBranch(repo, branch) : push(repo)))}
            colorClassName={unpushedCount > 0 ? pendingPushColor : accentSolidColor}
            open={pushOptionsOpen}
            onToggleOptions={() => setPushOptionsOpen((v) => !v)}
            onCloseOptions={() => setPushOptionsOpen(false)}
            direction="up"
            anchorRow
            optionsChildren={
              <div className="flex flex-col gap-0.5">
                {!needsPublish && <button
                  type="button"
                  disabled={remoteActionDisabled || !branch}
                  onClick={() => {
                    if (branch) runOnThisRepo(() => publishBranch(repo, branch))
                    setPushOptionsOpen(false)
                  }}
                  className="w-full flex flex-col items-start gap-0.5 rounded-sm px-2 py-1.5 text-left text-xs text-fg transition-colors hover:bg-white/5 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <span className="font-semibold">Publish Branch</span>
                  <span className="text-fg-subtle font-mono">git push -u origin {branch ?? '…'}</span>
                  <span className="text-fg-subtle">Push a new branch and set its upstream, so a plain Push works after.</span>
                </button>}
                <button
                  type="button"
                  disabled={remoteActionDisabled}
                  onClick={() => { runOnThisRepo(() => requestForce('forcePush')); setPushOptionsOpen(false) }}
                  className="w-full flex flex-col items-start gap-0.5 rounded-sm px-2 py-1.5 text-left text-xs text-red-400 transition-colors hover:bg-red-500/10 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <span className="font-semibold">Force Push</span>
                  <span className="text-red-400/70">Overwrites the remote branch with your local history.</span>
                </button>
                <button
                  type="button"
                  disabled={remoteActionDisabled}
                  onClick={() => { runOnThisRepo(() => requestForce('forcePushLease')); setPushOptionsOpen(false) }}
                  className="w-full flex flex-col items-start gap-0.5 rounded-sm px-2 py-1.5 text-left text-xs text-red-400 transition-colors hover:bg-red-500/10 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <span className="font-semibold">Force Push with Lease</span>
                  <span className="text-red-400/70">Safer force push — fails if the remote has commits you haven't fetched.</span>
                </button>
              </div>
            }
            badge={unpushedCount > 0 && (
              <span
                aria-label={`${unpushedCount} commit${unpushedCount === 1 ? '' : 's'} to push`}
                className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full border border-black/30 bg-black/15 px-1 text-[0.625rem] font-bold leading-none"
              >
                {/* Center the digit's ink (cap height to baseline), not its
                    line box: SF Mono's line box sits the digit visibly high
                    once the display size drops below ~9 and the badge is
                    only a few pixels tall. */}
                <span className="block [text-box:trim-both_cap_alphabetic]">{unpushedCount}</span>
              </span>
            )}
          >
            {needsPublish ? 'Publish' : 'Push'}
          </SplitCommandButton>
        </div>
        {/* A pure dropdown trigger, not a split primary/secondary action
            like Pull/Push — Reset, Hard Reset, and Undo Last Commit are
            each destructive/history-editing enough (or, for Undo, just
            unusual enough) that none of them belongs as the one-click
            default. ConfirmUndoCommitModal still carries the
            already-pushed warning for Undo Last Commit; ahead/behind
            gating is deliberately not applied to it for the same reason
            it wasn't when it was its own pill — getAheadBehind() returns
            null on a branch with no upstream, which would hide it exactly
            where it's still useful. */}
        <SplitCommandButton
          label="Git Functions"
          disabled={remoteActionDisabled}
          onClick={() => setGitFunctionsOpen((v) => !v)}
          colorClassName={accentSolidColor}
          open={gitFunctionsOpen}
          onToggleOptions={() => setGitFunctionsOpen((v) => !v)}
          onCloseOptions={() => setGitFunctionsOpen(false)}
          direction="up"
          hideChevron
          optionsChildren={
            <div className="flex flex-col gap-0.5">
              <button
                type="button"
                disabled={remoteActionDisabled}
                onClick={() => { runOnThisRepo(() => requestResetToHead()); setGitFunctionsOpen(false) }}
                className="w-full flex flex-col items-start gap-0.5 rounded-sm px-2 py-1.5 text-left text-xs text-fg transition-colors hover:bg-white/5 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <span className="font-semibold">Reset</span>
                <span className="text-fg-subtle">Reset to HEAD — discards uncommitted changes.</span>
              </button>
              <button
                type="button"
                disabled={remoteActionDisabled}
                onClick={() => { runOnThisRepo(() => requestHardReset()); setGitFunctionsOpen(false) }}
                className="w-full flex flex-col items-start gap-0.5 rounded-sm px-2 py-1.5 text-left text-xs text-red-400 transition-colors hover:bg-red-500/10 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <span className="font-semibold">Hard Reset…</span>
                <span className="text-red-400/70">Reset to a branch, tag, or commit — discards history.</span>
              </button>
              <button
                type="button"
                disabled={remoteActionDisabled}
                onClick={() => { runOnThisRepo(() => requestUndoCommit()); setGitFunctionsOpen(false) }}
                className="w-full flex flex-col items-start gap-0.5 rounded-sm px-2 py-1.5 text-left text-xs text-fg transition-colors hover:bg-white/5 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <span className="font-semibold">Undo Last Commit</span>
                <span className="text-fg-subtle">Soft reset — keeps your changes staged.</span>
              </button>
            </div>
          }
        >
          Git Functions
        </SplitCommandButton>
        <div className="flex gap-1.5">
          <button
            type="button"
            className={pillButtonClass}
            onClick={() => {
              selectRepo(repo)
              openGitTab(GIT_GRAPH_TAB_PATH)
              loadGraph(repo)
            }}
          >
            Graph
          </button>
          <button
            type="button"
            className={pillButtonClass}
            onClick={() => { selectRepo(repo); openGitTab(GIT_BRANCH_DIFF_TAB_PATH) }}
          >
            List Diff
          </button>
        </div>
      </div>

      {menu && createPortal(
        <div
          ref={menuRef}
          className="fixed z-[200] w-44 rounded-sm border border-border bg-popover p-1 shadow-2xl shadow-black/50"
          style={{ left: menu.x, top: menu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {menu.files ? (
            <>
              {menu.staged ? (
                <ContextMenuButton onClick={() => { unstage(repo, menu.files!.map((f) => f.path)); setMenu(null) }}>
                  Unstage {menu.files.length} Files
                </ContextMenuButton>
              ) : (
                <ContextMenuButton onClick={() => { stage(repo, menu.files!.map((f) => f.path)); setMenu(null) }}>
                  Stage {menu.files.length} Files
                </ContextMenuButton>
              )}
              {!menu.staged && (
                <>
                  <ContextMenuDivider />
                  <ContextMenuButton danger onClick={() => { setMultiDiscardTarget(menu.files!); setMenu(null) }}>
                    {multiUntrackedCount === 0 ? 'Discard Changes' : multiTrackedCount === 0 ? 'Move to Trash' : 'Discard / Trash'} ({menu.files.length})
                  </ContextMenuButton>
                </>
              )}
              <ContextMenuDivider />
              <ContextMenuButton onClick={() => { copyPath(menu.files!.map((f) => f.path).join('\n')); setMenu(null) }}>
                Copy Paths
              </ContextMenuButton>
            </>
          ) : (
            <>
            {!isUntracked && (
              <ContextMenuButton onClick={() => { openDiff(menu.file.path, menu.staged); setMenu(null) }}>
                View Diff
              </ContextMenuButton>
            )}
            {menu.staged ? (
              <ContextMenuButton onClick={() => { unstage(repo, menu.file.path); setMenu(null) }}>
                Unstage
              </ContextMenuButton>
            ) : (
              <ContextMenuButton onClick={() => { stage(repo, menu.file.path); setMenu(null) }}>
                Stage
              </ContextMenuButton>
            )}
            {isTrackedChange && (
              <>
                <ContextMenuDivider />
                <ContextMenuButton danger onClick={() => { setDiscardTarget(menu.file); setMenu(null) }}>
                  Discard Changes
                </ContextMenuButton>
            </>
          )}
          {isUntracked && (
            <>
              <ContextMenuDivider />
              <ContextMenuButton danger onClick={() => { setTrashTarget(menu.file); setMenu(null) }}>
                Move to Trash
              </ContextMenuButton>
            </>
          )}
          <ContextMenuDivider />
          <ContextMenuButton onClick={() => { copyPath(menu.file.path); setMenu(null) }}>
            Copy Path
          </ContextMenuButton>
          {/* A deleted file has nothing on disk to show. */}
          {menu.file.status !== 'D' && (
            <>
              <ContextMenuButton onClick={() => { useSidebarUiStore.getState().requestReveal(`${repo}/${menu.file.path}`); setMenu(null) }}>
                Reveal in Site Tree
              </ContextMenuButton>
              <ContextMenuButton onClick={() => { window.api.revealInFinder(`${repo}/${menu.file.path}`); setMenu(null) }}>
                Reveal in Finder
              </ContextMenuButton>
            </>
          )}
            </>
          )}
        </div>,
        document.body
      )}

      {trashTarget && (
        <ConfirmTrashModal
          name={trashTarget.path}
          onCancel={() => setTrashTarget(null)}
          onConfirm={() => trashUntrackedFile(trashTarget)}
        />
      )}

      {discardTarget && (
        <Modal onClose={() => setDiscardTarget(null)}>
          <h2 className="text-sm font-semibold text-fg mb-1">Discard Changes</h2>
          <p className="text-sm text-fg-muted mb-5">
            Discard local changes to{' '}
            <span className="font-mono text-fg break-all">
              {discardTarget.path.split('/').pop()}
            </span>
            ? This cannot be undone.
          </p>
          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => setDiscardTarget(null)}
              className="px-4 py-1.5 text-sm rounded-lg border border-border text-fg-muted hover:text-fg hover:border-fg-muted transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                discard(repo, discardTarget.path)
                setDiscardTarget(null)
              }}
              className="px-4 py-1.5 text-sm rounded-lg bg-red-600/80 hover:bg-red-600 text-white font-semibold transition-colors"
            >
              Discard
            </button>
          </div>
        </Modal>
      )}

      {multiDiscardTarget && (
        <MultiDiscardModal
          files={multiDiscardTarget}
          onCancel={() => setMultiDiscardTarget(null)}
          onConfirm={() => void discardOrTrashFiles(multiDiscardTarget)}
        />
      )}

      {discardAllConfirmOpen && (
        <Modal onClose={() => setDiscardAllConfirmOpen(false)}>
          <h2 className="text-sm font-semibold text-fg mb-1">Discard All Changes</h2>
          <p className="text-sm text-fg-muted mb-5">
            Discard all unstaged changes to tracked files? Staged changes and untracked files are
            left alone. This cannot be undone.
          </p>
          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => setDiscardAllConfirmOpen(false)}
              className="px-4 py-1.5 text-sm rounded-lg border border-border text-fg-muted hover:text-fg hover:border-fg-muted transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                discardAll(repo)
                setDiscardAllConfirmOpen(false)
              }}
              className="px-4 py-1.5 text-sm rounded-lg bg-red-600/80 hover:bg-red-600 text-white font-semibold transition-colors"
            >
              Discard All
            </button>
          </div>
        </Modal>
      )}

      {forceAction && (
        <ConfirmForcePushModal action={forceAction} cwd={repo} onClose={closeForce} />
      )}

      {resetStep?.kind === 'confirmUndoCommit' && (
        <ConfirmUndoCommitModal cwd={repo} onClose={closeReset} />
      )}
      {resetStep?.kind === 'pickRef' && (
        <GitResetPalette projectRoot={repo} onClose={closeReset} onPick={pickRef} />
      )}
      {resetStep?.kind === 'confirmHard' && (
        <ConfirmHardResetModal cwd={repo} targetRef={resetStep.ref} onClose={closeReset} />
      )}
    </>
  )

  if (!showHeader) return body

  return (
    <div className={['mx-2 rounded-md border', isExpanded ? 'border-accent/70' : 'border-border'].join(' ')}>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={isExpanded}
        onClick={() => selectRepo(repo)}
        onKeyDown={(e) => { if (e.key === 'Enter') selectRepo(repo) }}
        onContextMenu={openHeaderMenu}
        className="w-full flex items-center gap-2 px-3 py-2 text-left rounded-t-md hover:bg-white/5 transition-colors cursor-pointer"
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 24 24"
          fill="none"
          className={['shrink-0 text-fg-subtle transition-transform', isExpanded ? 'rotate-180' : ''].join(' ')}
        >
          <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="flex flex-col min-w-0 flex-1">
          <span className="truncate text-sm text-fg">{repo.split('/').pop()}</span>
          <span className="truncate text-xs text-fg-muted">{branch ?? '—'}</span>
        </span>
        <span className="flex items-center gap-2 shrink-0 text-xs text-fg-muted tabular-nums">
          {aheadBehind && (
            <span className="flex items-center gap-1">
              <span>↓{aheadBehind.behind}</span>
              <span>↑{aheadBehind.ahead}</span>
            </span>
          )}
          <span>{status.staged.length + status.unstaged.length}</span>
        </span>
      </div>

      {headerMenu && createPortal(
        <div
          ref={headerMenuRef}
          className="fixed z-[200] w-44 rounded-sm border border-border bg-popover p-1 shadow-2xl shadow-black/50"
          style={{ left: headerMenu.x, top: headerMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <ContextMenuButton onClick={() => { useSidebarUiStore.getState().requestReveal(repo, true); setHeaderMenu(null) }}>
            Reveal in Site Tree
          </ContextMenuButton>
          <ContextMenuButton onClick={() => { window.api.revealInFinder(repo); setHeaderMenu(null) }}>
            Reveal in Finder
          </ContextMenuButton>
          <ContextMenuDivider />
          <ContextMenuButton danger onClick={() => { closeRepo(repo); setHeaderMenu(null) }}>
            Close Repo
          </ContextMenuButton>
          <ContextMenuButton danger onClick={() => { closeAll(); setHeaderMenu(null) }}>
            Close All Repos
          </ContextMenuButton>
        </div>,
        document.body
      )}
      {isExpanded && body}
    </div>
  )
}

// One confirm for a multi-selection of the Changes list: tracked files are
// reverted, new (untracked) ones moved to the Trash.
function MultiDiscardModal({ files, onCancel, onConfirm }: {
  files: GitFileEntry[]
  onCancel: () => void
  onConfirm: () => void
}) {
  const tracked = files.filter((f) => f.status !== '?').length
  const untracked = files.length - tracked
  const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`
  const parts = [
    tracked > 0 && `discard changes to ${plural(tracked, 'file')}`,
    untracked > 0 && `move ${plural(untracked, 'new file')} to the Trash`,
  ].filter(Boolean).join(' and ')
  const title = untracked === 0 ? 'Discard Changes' : tracked === 0 ? 'Move to Trash' : 'Discard / Trash'
  return (
    <Modal onClose={onCancel}>
      <h2 className="text-sm font-semibold text-fg mb-1">{title}</h2>
      <p className="text-sm text-fg-muted mb-2">
        {parts.charAt(0).toUpperCase() + parts.slice(1)}?{tracked > 0 && ' Discarded changes cannot be undone.'}
      </p>
      <ul className="mb-5 max-h-40 overflow-y-auto text-xs font-mono text-fg">
        {files.map((f) => <li key={f.path} className="truncate">{f.path}</li>)}
      </ul>
      <div className="flex items-center justify-end gap-3">
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-1.5 text-sm rounded-lg border border-border text-fg-muted hover:text-fg hover:border-fg-muted transition-colors"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="px-4 py-1.5 text-sm rounded-lg bg-red-600/80 hover:bg-red-600 text-white font-semibold transition-colors"
        >
          {title}
        </button>
      </div>
    </Modal>
  )
}
