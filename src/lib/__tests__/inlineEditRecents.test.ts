import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getRecentInlineEdits, recordInlineEdit } from '../inlineEditRecents'

describe('inlineEditRecents', () => {
  beforeEach(() => {
    const stored = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v) })
  })

  it('lists the newest first, without repeats', () => {
    for (const request of ['a', 'b', 'a']) recordInlineEdit(request)
    expect(getRecentInlineEdits()).toEqual(['a', 'b'])
  })

  it('keeps the last 20', () => {
    for (let i = 0; i < 25; i++) recordInlineEdit(`r${i}`)
    expect(getRecentInlineEdits()).toHaveLength(20)
    expect(getRecentInlineEdits()[0]).toBe('r24')
  })
})
