import { diffArrays } from 'diff'
import type { InlineEditTarget } from '@/stores/inlineEditStore'

// One run of changed lines: `removed` lines from `start` (an index into
// `base`) make way for `added`. Contiguous lines are one change, so each can
// be accepted or rejected on its own.
export interface InlineEditHunk {
  start: number
  removed: number
  added: string[]
}

// A proposed edit, in whole lines. `base` is what the file holds now, from
// `startLine` on; the file itself only changes when a hunk is accepted.
export interface InlineEditReview {
  startLine: number
  base: string[]
  hunks: InlineEditHunk[]
}

export function diffHunks(base: string[], proposed: string[]): InlineEditHunk[] {
  const hunks: InlineEditHunk[] = []
  let line = 0
  let open: InlineEditHunk | null = null
  for (const part of diffArrays(base, proposed)) {
    if (!part.added && !part.removed) {
      line += part.value.length
      open = null
      continue
    }
    if (!open) {
      open = { start: line, removed: 0, added: [] }
      hunks.push(open)
    }
    if (part.removed) {
      open.removed += part.value.length
      line += part.value.length
    } else {
      open.added.push(...part.value)
    }
  }
  return hunks
}

// The file's lines with the model's replacement for `target` in them.
export function proposeLines(base: string[], target: InlineEditTarget, replacement: string): string[] {
  const before = base[0].slice(0, target.startColumn - 1)
  const after = base[base.length - 1].slice(target.endColumn - 1)
  return (before + replacement + after).split(/\r?\n/)
}

export function applyHunks({ base, hunks }: InlineEditReview): string[] {
  const lines = [...base]
  for (const hunk of [...hunks].reverse()) lines.splice(hunk.start, hunk.removed, ...hunk.added)
  return lines
}

// What is left to review once one hunk is in the file.
export function afterAccepting(review: InlineEditReview, index: number): InlineEditReview {
  const accepted = review.hunks[index]
  const shift = accepted.added.length - accepted.removed
  return {
    startLine: review.startLine,
    base: applyHunks({ ...review, hunks: [accepted] }),
    hunks: review.hunks
      .filter((_, i) => i !== index)
      .map((hunk) => (hunk.start > accepted.start ? { ...hunk, start: hunk.start + shift } : hunk)),
  }
}

interface LineModel {
  getLineCount(): number
  getLineMaxColumn(line: number): number
  getEOL(): string
}

// The edit that puts one hunk into the file.
export function hunkEdit(model: LineModel, startLine: number, { start, removed, added }: InlineEditHunk) {
  const first = startLine + start
  const last = first + removed - 1
  const eol = model.getEOL()
  const range = (startLineNumber: number, startColumn: number, endLineNumber: number, endColumn: number) =>
    ({ startLineNumber, startColumn, endLineNumber, endColumn })

  if (removed > 0 && added.length > 0) return { range: range(first, 1, last, model.getLineMaxColumn(last)), text: added.join(eol) }
  if (removed > 0) {
    // The line break goes too: the one after, or at the end of the file the one before.
    if (last < model.getLineCount()) return { range: range(first, 1, last + 1, 1), text: '' }
    if (first > 1) return { range: range(first - 1, model.getLineMaxColumn(first - 1), last, model.getLineMaxColumn(last)), text: '' }
    return { range: range(first, 1, last, model.getLineMaxColumn(last)), text: '' }
  }
  if (first <= model.getLineCount()) return { range: range(first, 1, first, 1), text: added.join(eol) + eol }
  const end = model.getLineMaxColumn(first - 1)
  return { range: range(first - 1, end, first - 1, end), text: eol + added.join(eol) }
}
