import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pasteIntoCli } from '../pasteIntoCli'
import { clearCliDraft, hasCliDraft, markCliDraft } from '../cliDrafts'

let screen: string[]
const write = vi.fn()
const xterm = {
  rows: 5,
  buffer: { active: { baseY: 0, getLine: (y: number) => (screen[y] === undefined ? undefined : { translateToString: () => screen[y] }) } },
} as any
const CODE = 'Explain this code. In a.ts (line 1):\n```ts\nx\n```'

beforeEach(() => {
  vi.useFakeTimers()
  screen = ['> ']
  write.mockClear()
  clearCliDraft('a')
  vi.stubGlobal('window', { api: { claudeWrite: write } })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

const sentEnter = () => write.mock.calls.some(([, data]) => data === '\r')

describe('pasteIntoCli', () => {
  it('pastes without sending, and counts as a draft', () => {
    pasteIntoCli('a', xterm, 'hello', null)
    vi.runAllTimers()
    expect(write.mock.calls).toEqual([['a', '\x1b[200~hello\x1b[201~']])
    expect(hasCliDraft('a')).toBe(true)
  })

  it('pastes the follow-up on its own, later', () => {
    pasteIntoCli('a', xterm, '/tmp/shot.png', { paste: 'URL: x' })
    expect(write).toHaveBeenCalledTimes(1)
    vi.runAllTimers()
    expect(write).toHaveBeenLastCalledWith('a', '\x1b[200~URL: x\x1b[201~')
    expect(sentEnter()).toBe(false)
  })

  it.each([['folded', '> [Pasted text #1 +3 lines]'], ['in full', '> Explain this code. In a.ts']])('presses Enter once the paste is shown %s', (_n, line) => {
    pasteIntoCli('a', xterm, CODE, { submit: true })
    vi.advanceTimersByTime(500)
    expect(sentEnter()).toBe(false)
    screen = [line]
    vi.runAllTimers()
    expect(write.mock.calls.filter(([, d]) => d === '\r')).toHaveLength(1)
    expect(hasCliDraft('a')).toBe(false)
  })

  it('never presses Enter when the paste does not show, even with an older one on screen', () => {
    screen = ['> [Pasted text #1 +3 lines]', 'Do you trust this folder?', '1. Yes']
    pasteIntoCli('a', xterm, CODE, { submit: true })
    vi.runAllTimers()
    expect(sentEnter()).toBe(false)
    expect(hasCliDraft('a')).toBe(true)
  })

  it('leaves Enter to the user when there is a draft, or they start typing', () => {
    markCliDraft('a')
    pasteIntoCli('a', xterm, CODE, { submit: true })
    screen = ['> [Pasted text #1 +3 lines]']
    vi.runAllTimers()
    expect(sentEnter()).toBe(false)

    clearCliDraft('a')
    screen = ['> ']
    pasteIntoCli('a', xterm, CODE, { submit: true })
    markCliDraft('a')
    screen = ['> [Pasted text #2 +3 lines]']
    vi.runAllTimers()
    expect(sentEnter()).toBe(false)
  })
})
