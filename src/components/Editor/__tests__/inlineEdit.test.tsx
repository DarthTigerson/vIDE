import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InlineEdit } from '../InlineEdit'
import { placeInlineEditBar } from '@/lib/inlineEditMonaco'
import { recordInlineEdit } from '@/lib/inlineEditRecents'
import { useInlineEditStore } from '@/stores/inlineEditStore'

const actions = { submit: vi.fn(), acceptAll: vi.fn(), accept: vi.fn(), reject: vi.fn(), close: vi.fn() }
const view = { barTop: 40, left: 60, width: 500, right: 600, hunkTops: [10, 50], actions }
const target = { startLineNumber: 1, startColumn: 1, endLineNumber: 2, endColumn: 2 }
const hunk = (start: number) => ({ start, removed: 1, added: ['x'] })
const review = (count: number) =>
  useInlineEditStore.getState().setReview({ startLine: 1, base: ['a', 'b', 'c'], hunks: [0, 2].slice(0, count).map(hunk) }, target)

describe('InlineEdit', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    useInlineEditStore.getState().openPrompt({}, target)
  })
  afterEach(cleanup)

  it('sends the request on Enter, and only when there is one', () => {
    render(<InlineEdit view={view} />)
    const input = screen.getByPlaceholderText('Describe the change…')
    expect(document.activeElement).toBe(input)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(actions.submit).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: ' add types ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(actions.submit).toHaveBeenCalledWith('add types')
  })

  it('goes through recent requests and back to what was typed', () => {
    recordInlineEdit('older')
    recordInlineEdit('newer')
    render(<InlineEdit view={view} />)
    const input = screen.getByPlaceholderText<HTMLInputElement>('Describe the change…')
    fireEvent.change(input, { target: { value: 'half' } })
    const press = (key: string) => { fireEvent.keyDown(input, { key }); return input.value }
    expect(['ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown'].map(press)).toEqual(['newer', 'older', 'older', 'newer', 'half'])
  })

  it('shows the request while working, and Esc cancels', () => {
    useInlineEditStore.getState().startGenerating('r', 'add types')
    render(<InlineEdit view={view} />)
    expect(screen.getByRole('status').textContent).toBe('add types')
    fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Escape' })
    expect(actions.close).toHaveBeenCalled()
  })

  it('has buttons for each change while there are several', () => {
    review(2)
    render(<InlineEdit view={view} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Accept this change' })[1])
    fireEvent.click(screen.getAllByRole('button', { name: 'Reject this change' })[0])
    expect(actions.accept).toHaveBeenCalledWith(1)
    expect(actions.reject).toHaveBeenCalledWith(0)
    fireEvent.click(screen.getByRole('button', { name: 'Accept All' }))
    expect(actions.acceptAll).toHaveBeenCalled()
    act(() => review(1))
    expect(screen.queryByRole('button', { name: 'Accept this change' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Accept' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reject' })).toBeTruthy()
  })
})

describe('placeInlineEditBar', () => {
  it('goes under the code', () => {
    expect(placeInlineEditBar({ top: 10, bottom: 100, height: 400, canScroll: true })).toBe(104)
  })
  it('stays along the bottom edge while the code runs past it', () => {
    expect(placeInlineEditBar({ top: 10, bottom: 900, height: 400, canScroll: true })).toBe(350)
  })
  it('goes above the code at the end of the file', () => {
    expect(placeInlineEditBar({ top: 300, bottom: 390, height: 400, canScroll: false })).toBe(250)
  })
  it('leaves with the code when that is scrolled off the bottom', () => {
    expect(placeInlineEditBar({ top: 450, bottom: 500, height: 400, canScroll: true })).toBe(504)
  })
})
