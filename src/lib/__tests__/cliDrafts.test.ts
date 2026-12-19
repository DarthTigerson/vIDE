import { beforeEach, describe, expect, it } from 'vitest'
import { clearCliDraft, hasCliDraft, noteCliBusy, noteCliInput } from '../cliDrafts'

const idle = { busy: false, waiting: false }
const type = (data: string, state = idle) => noteCliInput('a', data, state)

beforeEach(() => clearCliDraft('a'))

describe('cliDrafts', () => {
  it('has a draft from the first typed or pasted text', () => {
    expect(hasCliDraft('a')).toBe(false)
    type('h')
    expect(hasCliDraft('a')).toBe(true)
    clearCliDraft('a')
    type('\x1b[200~one\rtwo\x1b[201~')
    expect(hasCliDraft('a')).toBe(true)
  })

  it('drops the draft only once Enter got the session working', () => {
    type('hi')
    type('\r')
    expect(hasCliDraft('a')).toBe(true)
    noteCliBusy('a')
    expect(hasCliDraft('a')).toBe(false)
  })

  it('keeps it when the session starts working without Enter, or more was typed after it', () => {
    type('hi')
    noteCliBusy('a')
    expect(hasCliDraft('a')).toBe(true)
    type('\r')
    type('x')
    noteCliBusy('a')
    expect(hasCliDraft('a')).toBe(true)
  })

  it('drops it on Enter while working, and on Ctrl+C', () => {
    type('hi')
    type('\r', { busy: true, waiting: false })
    expect(hasCliDraft('a')).toBe(false)
    type('hi')
    type('\x03')
    expect(hasCliDraft('a')).toBe(false)
  })

  it('counts an interrupt as a draft: the sent message can come back', () => {
    type('\x1b')
    expect(hasCliDraft('a')).toBe(false)
    type('\x1b', { busy: true, waiting: false })
    expect(hasCliDraft('a')).toBe(true)
  })

  it.each([['focus', '\x1b[I'], ['mouse', '\x1b[<0;12;5M'], ['cursor report', '\x1b[4;1R'], ['device report', '\x1b[?1;2c'], ['colour report', '\x1b]11;rgb:1111/1111/1111\x1b\\'], ['left', '\x1b[D']])(
    'ignores %s codes from the terminal', (_name, data) => {
      type(data)
      expect(hasCliDraft('a')).toBe(false)
    })

  it('ignores keys that answer an approval', () => {
    type('1', { busy: false, waiting: true })
    expect(hasCliDraft('a')).toBe(false)
  })
})
