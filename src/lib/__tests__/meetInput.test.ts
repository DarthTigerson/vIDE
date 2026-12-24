import { describe, it, expect } from 'vitest'
import { keyInputs, type KeyLike } from '../meetInput'

const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike => ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods })

describe('keyInputs', () => {
  it('types a printable key with a char event, and only lifts it on key up', () => {
    expect(keyInputs(key('a'), 'down', true)).toEqual([
      { type: 'keyDown', keyCode: 'a', modifiers: [] },
      { type: 'char', keyCode: 'a', modifiers: [] },
    ])
    expect(keyInputs(key('A', { shiftKey: true }), 'up', true)).toEqual([{ type: 'keyUp', keyCode: 'A', modifiers: ['shift'] }])
  })

  it('renames keys Electron spells differently, and gives Enter its newline', () => {
    expect(keyInputs(key('ArrowLeft'), 'down', true)).toEqual([{ type: 'keyDown', keyCode: 'Left', modifiers: [] }])
    expect(keyInputs(key('Enter'), 'down', true)).toEqual([
      { type: 'keyDown', keyCode: 'Return', modifiers: [] },
      { type: 'char', keyCode: '\r', modifiers: [] },
    ])
    expect(keyInputs(key(' '), 'down', true)[0]).toEqual({ type: 'keyDown', keyCode: 'Space', modifiers: [] })
  })

  it('turns the platform\'s edit shortcuts into page commands', () => {
    expect(keyInputs(key('v', { metaKey: true }), 'down', true)).toEqual([{ type: 'edit', command: 'paste' }])
    expect(keyInputs(key('z', { metaKey: true, shiftKey: true }), 'down', true)).toEqual([{ type: 'edit', command: 'redo' }])
    expect(keyInputs(key('c', { ctrlKey: true }), 'down', false)).toEqual([{ type: 'edit', command: 'copy' }])
    expect(keyInputs(key('v', { metaKey: true }), 'up', true)).toEqual([])
    // Ctrl+C on a Mac is the page's own key, not copy
    expect(keyInputs(key('c', { ctrlKey: true }), 'down', true)).toEqual([{ type: 'keyDown', keyCode: 'c', modifiers: ['control'] }])
  })

  it('sends nothing for a lone modifier or a dead key', () => {
    expect(keyInputs(key('Shift', { shiftKey: true }), 'down', true)).toEqual([])
    expect(keyInputs(key('Dead'), 'down', true)).toEqual([])
  })
})
