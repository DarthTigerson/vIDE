import { describe, expect, it } from 'vitest'
import { applySelectionClick, EMPTY_SELECTION, isMultiSelected, pruneNested, type Selection } from '../multiSelect'

const ordered = ['a', 'b', 'c', 'd', 'e']
const plain = { toggle: false, range: false }
const toggle = { toggle: true, range: false }
const range = { toggle: false, range: true }

describe('applySelectionClick', () => {
  it('resets to the clicked row on a plain click', () => {
    const current = { paths: ['a', 'b'], anchor: 'a' }
    expect(applySelectionClick(current, 'd', ordered, plain)).toEqual({ paths: ['d'], anchor: 'd' })
  })

  it('toggles rows in and out with Cmd', () => {
    let sel = applySelectionClick(EMPTY_SELECTION, 'b', ordered, plain)
    sel = applySelectionClick(sel, 'd', ordered, toggle)
    expect(sel).toEqual({ paths: ['b', 'd'], anchor: 'd' })
    sel = applySelectionClick(sel, 'b', ordered, toggle)
    expect(sel).toEqual({ paths: ['d'], anchor: 'b' })
  })

  it('selects a range from the anchor with Shift, in either direction', () => {
    const current = { paths: ['b'], anchor: 'b' }
    expect(applySelectionClick(current, 'd', ordered, range).paths).toEqual(['b', 'c', 'd'])
    const up = { paths: ['d'], anchor: 'd' }
    expect(applySelectionClick(up, 'a', ordered, range).paths).toEqual(['a', 'b', 'c', 'd'])
  })

  it('keeps the anchor across repeated Shift clicks', () => {
    let sel: Selection = { paths: ['c'], anchor: 'c' }
    sel = applySelectionClick(sel, 'e', ordered, range)
    sel = applySelectionClick(sel, 'a', ordered, range)
    expect(sel).toEqual({ paths: ['a', 'b', 'c'], anchor: 'c' })
  })

  it('adds the range to the selection with Shift+Cmd', () => {
    const current = { paths: ['a', 'd'], anchor: 'd' }
    expect(applySelectionClick(current, 'e', ordered, { toggle: true, range: true }).paths).toEqual(['a', 'd', 'e'])
  })

  it('falls back to a toggle when Shift has no usable anchor', () => {
    expect(applySelectionClick(EMPTY_SELECTION, 'c', ordered, range)).toEqual({ paths: ['c'], anchor: 'c' })
    const stale = { paths: ['zz'], anchor: 'zz' }
    expect(applySelectionClick(stale, 'c', ordered, range).paths).toEqual(['zz', 'c'])
  })
})

describe('pruneNested', () => {
  it('drops paths inside another selected folder', () => {
    expect(pruneNested(['/p/src', '/p/src/a.ts', '/p/src-old/b.ts', '/p/README.md']))
      .toEqual(['/p/src', '/p/src-old/b.ts', '/p/README.md'])
  })
})

describe('isMultiSelected', () => {
  it('is only true with two or more rows selected', () => {
    expect(isMultiSelected({ paths: ['a'], anchor: 'a' }, 'a')).toBe(false)
    expect(isMultiSelected({ paths: ['a', 'b'], anchor: 'a' }, 'b')).toBe(true)
    expect(isMultiSelected({ paths: ['a', 'b'], anchor: 'a' }, 'c')).toBe(false)
  })
})
