// src/lib/inlineEditMonaco.ts
import { useInlineEditStore, type InlineEditTarget } from '@/stores/inlineEditStore'
import { useInlineEditSettingsStore } from '@/stores/inlineEditSettingsStore'
import { getCompletionContext } from './autocompleteContext'
import { startInlineEdit, cancelInlineEdit, subscribeToInlineEditEvents } from './inlineEditClient'
import type * as Monaco from 'monaco-editor'
import { addEditorCommand } from './editorCommand'
import { afterAccepting, applyHunks, diffHunks, hunkEdit, proposeLines, type InlineEditReview } from './inlineEditReview'
import { recordInlineEdit } from './inlineEditRecents'

// Bounds the size of the <selection> block sent to `claude -p`. Unlike
// prefix/suffix (capped at 4000/2000 chars via getCompletionContext), the
// selection itself was previously uncapped — a "select all, Cmd+K" on a
// large file could put the whole file into a single argv element, risking
// an ARG_MAX spawn failure and, well below that threshold, silently burning
// significant subscription quota on an oversized request. Selections over
// this cap are rejected before any request is sent (see openInlineEdit()).
export const MAX_SELECTION_CHARS = 4000

// Unlike autocomplete's postProcessCompletion, this must NOT unconditionally
// trim(): the replacement text is inserted via executeEdits over a selection
// that may itself end with a newline (a full-line selection) or start with
// meaningful leading indentation on its very first line — the model's
// <prefix> only extends to the selection's start column, so when a
// selection starts at column 1 the model must reproduce that line's
// indentation itself. Unlike autocomplete's cursor-insertion case, that
// indentation is real here even with no preceding blank line, so it's never
// safe to treat "leading whitespace with no newline before it" as noise.
// Only strip complete leading blank LINES (whitespace immediately followed
// by a newline, repeated) and prefer a fenced block's contents over
// surrounding prose — never touch the first real line's own indentation or
// any trailing whitespace.
export function postProcessEditText(raw: string): string {
  const text = raw.replace(/^(?:[ \t]*\n)+/, '')

  const fenced = text.match(/```[a-zA-Z0-9]*\n([\s\S]*?)\n?```/)
  return fenced ? fenced[1] : text
}

const TOO_LONG_MESSAGE = `Too much code for Inline Edit. Select up to ${MAX_SELECTION_CHARS.toLocaleString('en-US')} characters.`

type SelectionEditor = Pick<Monaco.editor.ICodeEditor, 'getSelection' | 'getModel'>

// What a selection means: part of one line is exactly that, but over several
// lines it is all of each, as a drag often starts or stops a few letters off.
function selectionTarget(editor: SelectionEditor): InlineEditTarget | null {
  const selection = editor.getSelection()
  const model = editor.getModel()
  if (!selection || !model) return null
  const { startLineNumber, startColumn, endColumn } = selection
  let { endLineNumber } = selection
  if (startLineNumber === endLineNumber) return { startLineNumber, startColumn, endLineNumber, endColumn }
  // Ending at the start of a line doesn't include that line.
  if (endColumn === 1) endLineNumber -= 1
  return { startLineNumber, startColumn: 1, endLineNumber, endColumn: model.getLineMaxColumn(endLineNumber) }
}

export function isSelectionTooLongForInlineEdit(editor: SelectionEditor): boolean {
  const target = selectionTarget(editor)
  return !!target && (editor.getModel()?.getValueLengthInRange(target) ?? 0) > MAX_SELECTION_CHARS
}

// Opens the prompt under the selection: Cmd+K and the selection bar's button.
export function openInlineEdit(editor: SelectionEditor): void {
  if (!useInlineEditSettingsStore.getState().enabled) return
  const { status, owner, requestId, reset } = useInlineEditStore.getState()
  if (status === 'reviewing' && owner === editor) {
    // Asking again here means a further change, not throwing this one away.
    document.querySelector<HTMLInputElement>('[data-inline-edit] input')?.focus()
    return
  }
  if (requestId) cancelInlineEdit()
  reset()

  const target = selectionTarget(editor)
  if (!target) return

  if (isSelectionTooLongForInlineEdit(editor)) useInlineEditStore.getState().refuse(editor, target, TOO_LONG_MESSAGE)
  else useInlineEditStore.getState().openPrompt(editor, target)
}

const FILE_CHANGED_MESSAGE = 'This code changed while Inline Edit was open. Please try again.'
const NO_CHANGES_MESSAGE = 'No changes suggested.'

export interface InlineEditActions {
  submit: (instruction: string) => void
  acceptAll: () => void
  accept: (hunk: number) => void
  reject: (hunk: number) => void
  // Esc and the Cancel, Reject and Dismiss buttons.
  close: () => void
}

// Where the floating parts go, in pixels from the editor's top left corner.
export interface InlineEditView {
  barTop: number
  left: number
  width: number
  // The right edge of the code, and the top of each change still to be decided.
  right: number
  hunkTops: number[]
  actions: InlineEditActions
}

export const INLINE_EDIT_BAR_HEIGHT = 46
const GAP = 4

// Under the code; while that is past the bottom edge, along that edge, or above
// the code at the end of the file, where scrolling can't make room.
export function placeInlineEditBar({ top, bottom, height, canScroll }: { top: number; bottom: number; height: number; canScroll: boolean }): number {
  const under = bottom + GAP
  if (under + INLINE_EDIT_BAR_HEIGHT <= height || top > height) return under
  const above = top - INLINE_EDIT_BAR_HEIGHT - GAP
  return !canScroll && above >= 0 ? above : height - INLINE_EDIT_BAR_HEIGHT - GAP
}

// The box and buttons are React (components/Editor/InlineEdit.tsx) floating
// over the editor, so they never move the code. The proposed change is drawn
// here: red lines are the file's own, green ones are view zones, and the file
// isn't touched until a change is accepted.
export function registerInlineEditCommands(
  editor: Monaco.editor.IStandaloneCodeEditor,
  monaco: typeof Monaco,
  onView: (view: InlineEditView | null) => void,
): void {
  subscribeToInlineEditEvents()

  const decorations = editor.createDecorationsCollection([])
  let zoneIds: string[] = []
  let zoneHeights = new Map<number, number>() // by the line they come after
  let drawn: InlineEditReview | null = null
  let active = false
  let applying = false
  // The lines sent to the model, to notice the file changing meanwhile.
  let sentBase: string[] = []

  const store = () => useInlineEditStore.getState()
  const isOurs = () => store().owner === editor && store().status !== 'idle'

  function linesOf(target: InlineEditTarget): string[] {
    const model = editor.getModel()
    if (!model) return []
    const last = Math.min(target.endLineNumber, model.getLineCount())
    const lines: string[] = []
    for (let line = target.startLineNumber; line <= last; line++) lines.push(model.getLineContent(line))
    return lines
  }

  const sameLines = (a: string[], b: string[]) => a.length === b.length && a.every((line, i) => line === b[i])

  function wholeLines({ startLine, base }: InlineEditReview): InlineEditTarget {
    const endLineNumber = startLine + Math.max(base.length, 1) - 1
    return { startLineNumber: startLine, startColumn: 1, endLineNumber, endColumn: editor.getModel()?.getLineMaxColumn(endLineNumber) ?? 1 }
  }

  // --- The proposed change, drawn in the editor ---

  const wraps = () => editor.getOption(monaco.editor.EditorOption.wordWrap) !== 'off'

  function clearReview() {
    drawn = null
    decorations.clear()
    if (zoneIds.length === 0) return
    const ids = zoneIds
    zoneIds = []
    zoneHeights = new Map()
    editor.changeViewZones((accessor) => ids.forEach((id) => accessor.removeZone(id)))
  }

  function addedLinesNode(lines: string[], tabSize: number): HTMLElement {
    const node = document.createElement('div')
    node.className = 'inline-edit-added'
    editor.applyFontInfo(node)
    node.style.whiteSpace = wraps() ? 'pre-wrap' : 'pre'
    node.style.tabSize = String(tabSize)
    for (const line of lines) {
      const row = document.createElement('div')
      row.textContent = line || '\u00a0'
      node.appendChild(row)
    }
    return node
  }

  function heightOf(node: HTMLElement, lineCount: number): number {
    const lineHeight = editor.getOption(monaco.editor.EditorOption.lineHeight)
    if (!wraps()) return lineCount * lineHeight
    const probe = node.cloneNode(true) as HTMLElement
    probe.style.cssText += `;position:absolute;visibility:hidden;width:${editor.getLayoutInfo().contentWidth}px;line-height:${lineHeight}px`
    editor.getDomNode()?.appendChild(probe)
    const height = probe.offsetHeight
    probe.remove()
    return Math.max(height, lineCount * lineHeight)
  }

  function drawReview(review: InlineEditReview) {
    if (drawn === review) return
    clearReview()
    drawn = review
    const model = editor.getModel()
    if (!model) return
    const { decorationsLeft } = editor.getLayoutInfo()
    const { tabSize } = model.getOptions()

    decorations.set(review.hunks.filter((h) => h.removed > 0).map((h) => ({
      range: new monaco.Range(review.startLine + h.start, 1, review.startLine + h.start + h.removed - 1, 1),
      options: { isWholeLine: true, className: 'inline-edit-removed', marginClassName: 'inline-edit-removed', linesDecorationsClassName: 'inline-edit-minus' },
    })))

    const rows: HTMLElement[][] = review.hunks.map(() => [])
    editor.changeViewZones((accessor) => {
      review.hunks.forEach((hunk, i) => {
        if (hunk.added.length === 0) return
        const domNode = addedLinesNode(hunk.added, tabSize)
        rows[i] = [...domNode.children] as HTMLElement[]
        const marginDomNode = document.createElement('div')
        marginDomNode.className = 'inline-edit-added inline-edit-plus'
        marginDomNode.style.paddingLeft = `${decorationsLeft}px`
        editor.applyFontInfo(marginDomNode)
        marginDomNode.textContent = '+'
        const afterLineNumber = review.startLine + hunk.start + hunk.removed - 1
        const heightInPx = heightOf(domNode, hunk.added.length)
        zoneHeights.set(afterLineNumber, heightInPx)
        zoneIds.push(accessor.addZone({ afterLineNumber, heightInPx, domNode, marginDomNode }))
      })
    })

    // Syntax colours come a moment later. The whole result is coloured, not
    // each change alone, so a change inside a comment or string looks right.
    monaco.editor.colorize(applyHunks(review).join('\n'), model.getLanguageId(), { tabSize }).then((html) => {
      if (drawn !== review) return
      const coloured = html.split(/<br\/?>/)
      let shift = 0
      review.hunks.forEach((hunk, i) => {
        rows[i].forEach((row, n) => {
          if (hunk.added[n]) row.innerHTML = coloured[hunk.start + shift + n] ?? row.innerHTML
        })
        shift += hunk.added.length - hunk.removed
      })
    }).catch(() => {})
  }

  // --- Where the floating parts go ---

  function regionEdges(target: InlineEditTarget): { top: number; bottom: number } {
    return {
      top: editor.getTopForLineNumber(target.startLineNumber) - (zoneHeights.get(target.startLineNumber - 1) ?? 0),
      bottom: editor.getBottomForLineNumber(target.endLineNumber) + (zoneHeights.get(target.endLineNumber) ?? 0),
    }
  }

  function publish() {
    const { target, status, review } = store()
    if (!isOurs() || !target) return
    const layout = editor.getLayoutInfo()
    const scrollTop = editor.getScrollTop()
    const { top, bottom } = regionEdges(target)
    onView({
      barTop: placeInlineEditBar({
        top: top - scrollTop,
        bottom: bottom - scrollTop,
        height: layout.height,
        canScroll: scrollTop + layout.height < editor.getScrollHeight() - 1,
      }),
      left: layout.contentLeft + 8,
      width: Math.max(220, Math.min(layout.contentWidth - 32, 700)),
      right: layout.contentLeft + layout.contentWidth,
      hunkTops: status !== 'reviewing' || !review ? [] : review.hunks.map((hunk) => {
        const line = review.startLine + hunk.start
        const lineTop = hunk.removed > 0
          ? editor.getTopForLineNumber(line)
          : line > 1 ? editor.getBottomForLineNumber(line - 1) : editor.getTopForLineNumber(1) - (zoneHeights.get(0) ?? 0)
        return lineTop - scrollTop
      }),
      actions,
    })
  }

  // Scrolls just enough for the bar to fit under the code, but never so far
  // that the top of the code leaves the screen.
  function makeRoom(target: InlineEditTarget) {
    const { top, bottom } = regionEdges(target)
    const scrollTop = editor.getScrollTop()
    const missing = bottom + GAP + INLINE_EDIT_BAR_HEIGHT + GAP - (scrollTop + editor.getLayoutInfo().height)
    if (missing > 0 && top >= scrollTop) editor.setScrollTop(Math.min(scrollTop + missing, top))
  }

  // --- Asking ---

  function submit(instruction: string) {
    const model = editor.getModel()
    const { target, review, status } = store()
    if (!model || !target || (status !== 'prompting' && status !== 'reviewing')) return

    // A further change works on the proposal as it stands, not on the file.
    const selection = review ? applyHunks(review).join('\n') : model.getValueInRange(target)
    // Already checked on opening, but the file can change under an open prompt.
    if (!review && selection.length > MAX_SELECTION_CHARS) return store().refuse(editor, target, TOO_LONG_MESSAGE)

    recordInlineEdit(instruction)
    sentBase = linesOf(target)
    const { prefix } = getCompletionContext(model, { lineNumber: target.startLineNumber, column: target.startColumn })
    const { suffix } = getCompletionContext(model, { lineNumber: target.endLineNumber, column: target.endColumn })
    startInlineEdit({
      prefix, suffix, selection, instruction,
      language: model.getLanguageId(),
      model: useInlineEditSettingsStore.getState().model,
    })
    editor.focus()
  }

  function showResult() {
    const { target, review, accumulatedText } = store()
    const model = editor.getModel()
    if (!target || !model) return
    const base = linesOf(target)
    if (!sameLines(base, sentBase)) return store().showError(FILE_CHANGED_MESSAGE)

    let replacement = postProcessEditText(accumulatedText)
    const sent = review ? applyHunks(review).join('\n') : model.getValueInRange(target)
    // Models often end with a line break of their own, which would add a blank line.
    if (sent && !sent.endsWith('\n')) replacement = replacement.replace(/\r?\n$/, '')
    const hunks = diffHunks(base, proposeLines(base, target, replacement))
    if (hunks.length === 0) return store().showError(NO_CHANGES_MESSAGE)

    const next = { startLine: target.startLineNumber, base, hunks }
    // Drops the highlight, which would sit on top of the red lines.
    editor.setPosition({ lineNumber: target.startLineNumber, column: 1 })
    store().setReview(next, wholeLines(next))
  }

  // --- Deciding ---

  function apply(review: InlineEditReview) {
    const model = editor.getModel()
    if (!model) return
    applying = true
    editor.updateOptions({ readOnly: false })
    editor.pushUndoStop()
    editor.executeEdits('inline-edit', review.hunks.map((hunk) => hunkEdit(model, review.startLine, hunk)))
    editor.pushUndoStop()
    applying = false
  }

  function decide(index: number, accepted: boolean) {
    const { review, status } = store()
    if (status !== 'reviewing' || !review?.hunks[index]) return
    if (accepted) {
      clearReview()
      apply({ ...review, hunks: [review.hunks[index]] })
    }
    const next = accepted ? afterAccepting(review, index) : { ...review, hunks: review.hunks.filter((_, i) => i !== index) }
    if (next.hunks.length === 0) store().reset()
    else store().setReview(next, wholeLines(next))
  }

  const actions: InlineEditActions = {
    submit,
    accept: (hunk) => decide(hunk, true),
    reject: (hunk) => decide(hunk, false),
    acceptAll: () => {
      const { review, status } = store()
      if (status !== 'reviewing' || !review) return
      clearReview()
      apply(review)
      store().reset()
    },
    close: () => {
      const { status } = store()
      if (status === 'generating') cancelInlineEdit()
      else if (status === 'error') store().backToReview()
      else store().reset()
    },
  }

  // --- Following the state ---

  function teardown() {
    // Every editor hears about every change, so only the one that was showing
    // something may take the focus back.
    if (!active) return
    active = false
    clearReview()
    editor.updateOptions({ readOnly: false, occurrencesHighlight: 'singleFile' })
    onView(null)
    editor.focus()
  }

  function render() {
    const { status, target, review, requestId } = store()
    if (!isOurs() || !target) return teardown()
    if (status === 'reviewing' && requestId) return showResult()
    active = true
    // Matching-word highlights would show up between the red and green lines.
    editor.updateOptions({ readOnly: status !== 'prompting', occurrencesHighlight: 'off' })
    if (review) drawReview(review)
    else {
      clearReview()
      if (status === 'generating') {
        decorations.set([{
          range: new monaco.Range(target.startLineNumber, 1, target.endLineNumber, 1),
          options: { isWholeLine: true, marginClassName: 'inline-edit-working' },
        }])
      }
    }
    makeRoom(target)
    publish()
  }

  addEditorCommand(editor, monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyK, () => openInlineEdit(editor))

  editor.onKeyDown((e) => {
    const { status, owner } = store()
    if (owner !== editor || status === 'idle') return
    if (status === 'reviewing' && e.keyCode === monaco.KeyCode.Enter) {
      e.preventDefault()
      // Monaco's own Enter command would still run on the same event.
      e.stopPropagation()
      actions.acceptAll()
    } else if (e.keyCode === monaco.KeyCode.Escape) {
      e.preventDefault()
      actions.close()
    }
  })

  // Clicking anywhere else closes the prompt, but only the prompt: a stray
  // click must not throw away an edit that is running or waiting for review.
  // The model menu is drawn outside the box, hence the listbox.
  function onDocumentMouseDown(e: MouseEvent) {
    if (!isOurs() || store().status !== 'prompting') return
    if (e.target instanceof Element && e.target.closest('[data-inline-edit], [role=listbox]')) return
    store().closePrompt()
  }
  document.addEventListener('mousedown', onDocumentMouseDown, true)

  editor.onDidScrollChange(publish)
  editor.onDidLayoutChange(() => {
    if (!isOurs()) return
    // Wrapped lines take a different number of rows at another width.
    const { review } = store()
    if (review && wraps()) {
      clearReview()
      drawReview(review)
    }
    publish()
  })
  // Typing is off meanwhile, but the file can still be reloaded from disk.
  editor.onDidChangeModelContent(() => {
    const { review, target, requestId, status } = store()
    if (applying || !isOurs() || status === 'prompting' || !target) return
    if (sameLines(linesOf(target), review ? review.base : sentBase)) return
    if (requestId) cancelInlineEdit()
    if (status !== 'error') {
      useInlineEditStore.setState({ owner: editor, target })
      store().showError(FILE_CHANGED_MESSAGE)
    }
  })

  const unsubscribe = useInlineEditStore.subscribe((state, previous) => {
    if (state.accumulatedText !== previous.accumulatedText && state.status === 'generating' && previous.status === 'generating') return
    render()
  })

  editor.onDidDispose(() => {
    unsubscribe()
    document.removeEventListener('mousedown', onDocumentMouseDown, true)
    if (store().owner === editor) {
      if (store().requestId) cancelInlineEdit()
      store().reset()
    }
    onView(null)
  })
}
