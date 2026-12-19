import { describe, expect, it } from 'vitest'
import { afterAccepting, applyHunks, diffHunks, hunkEdit, proposeLines } from '../inlineEditReview'

const target = (startLineNumber: number, startColumn: number, endLineNumber: number, endColumn: number) =>
  ({ startLineNumber, startColumn, endLineNumber, endColumn })

// Enough of a Monaco model to apply a hunk's edit to some text.
function applyToFile(lines: string[], startLine: number, hunk: Parameters<typeof hunkEdit>[2]): string[] {
  const model = { getLineCount: () => lines.length, getLineMaxColumn: (n: number) => lines[n - 1].length + 1, getEOL: () => '\n' }
  const { range, text } = hunkEdit(model, startLine, hunk)
  const offset = (line: number, column: number) => lines.slice(0, line - 1).reduce((sum, l) => sum + l.length + 1, 0) + column - 1
  const file = lines.join('\n')
  return (file.slice(0, offset(range.startLineNumber, range.startColumn)) + text + file.slice(offset(range.endLineNumber, range.endColumn))).split('\n')
}

describe('diffHunks', () => {
  it('makes one change of each run of changed lines', () => {
    expect(diffHunks(['a', 'b', 'c', 'd'], ['a', 'B', 'B2', 'c', 'd', 'e'])).toEqual([
      { start: 1, removed: 1, added: ['B', 'B2'] },
      { start: 4, removed: 0, added: ['e'] },
    ])
  })

  it('finds nothing when nothing changed', () => {
    expect(diffHunks(['a'], ['a'])).toEqual([])
  })
})

describe('proposeLines', () => {
  it('keeps the parts of the lines outside the selection', () => {
    expect(proposeLines(['const a = 1;', 'done()'], target(5, 11, 6, 5), '2;\nrun')).toEqual(['const a = 2;', 'run()'])
  })

  it('reads Windows line endings as line breaks', () => {
    expect(proposeLines(['x'], target(1, 1, 1, 2), 'a\r\nb')).toEqual(['a', 'b'])
  })
})

describe('accepting changes', () => {
  const base = ['a', 'b', 'c', 'd', 'e']
  const proposed = ['a', 'B', 'B2', 'c', 'e', 'f']
  const review = { startLine: 1, base, hunks: diffHunks(base, proposed) }

  it('gives the whole proposal when all are applied', () => {
    expect(review.hunks).toHaveLength(3)
    expect(applyHunks(review)).toEqual(proposed)
  })

  it('keeps the others in place whichever goes first', () => {
    for (const index of [0, 1, 2]) {
      const next = afterAccepting(review, index)
      expect(next.hunks).toHaveLength(2)
      expect(applyHunks(next)).toEqual(proposed)
    }
  })
})

describe('hunkEdit', () => {
  const file = ['1', '2', '3']
  it.each([
    ['replaces lines', { start: 1, removed: 1, added: ['x', 'y'] }, ['1', 'x', 'y', '3']],
    ['removes a line in the middle', { start: 1, removed: 1, added: [] }, ['1', '3']],
    ['removes the last line', { start: 2, removed: 1, added: [] }, ['1', '2']],
    ['empties the file', { start: 0, removed: 3, added: [] }, ['']],
    ['adds lines at the top', { start: 0, removed: 0, added: ['x'] }, ['x', '1', '2', '3']],
    ['adds lines at the end', { start: 3, removed: 0, added: ['x'] }, ['1', '2', '3', 'x']],
  ])('%s', (_, hunk, expected) => {
    expect(applyToFile(file, 1, hunk)).toEqual(expected)
  })
})
