import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { applyEdits, publishEdits, publishCanvas, readCanvasHtml, readMeta } from '../store'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'canvas-edits-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('applyEdits', () => {
  it('applies edits in order', () => {
    expect(applyEdits('a b c', [{ old_str: 'a', new_str: 'x' }, { old_str: 'x b', new_str: 'y' }])).toBe('y c')
  })
  it('rejects a missing or ambiguous old_str, and an empty list', () => {
    expect(() => applyEdits('a a', [{ old_str: 'a', new_str: 'b' }])).toThrow(/more than once/)
    expect(() => applyEdits('a', [{ old_str: 'z', new_str: 'b' }])).toThrow(/not found/)
    expect(() => applyEdits('a', [{ old_str: '', new_str: 'b' }])).toThrow(/required/)
    expect(() => applyEdits('a', [])).toThrow(/at least one/)
  })
  it('inserts new_str literally (no $ patterns)', () => {
    expect(applyEdits('a', [{ old_str: 'a', new_str: "$& $1" }])).toBe('$& $1')
  })
})

describe('publishEdits', () => {
  it('publishes an edited page as a new version, all or nothing', () => {
    const { id } = publishCanvas(dir, { title: 'T', html: '<h1>Old</h1><p>x</p>' })
    expect(() => publishEdits(dir, { id, edits: [{ old_str: 'Old', new_str: 'New' }, { old_str: 'nope', new_str: '' }] })).toThrow()
    expect(readMeta(dir, id)!.versions).toHaveLength(1)
    const r = publishEdits(dir, { id, edits: [{ old_str: 'Old', new_str: 'New' }] })
    expect(r.version).toBe(2)
    expect(readCanvasHtml(dir, id).html).toBe('<h1>New</h1><p>x</p>')
    expect(readMeta(dir, id)!.title).toBe('T')
  })

  it('edits one board frame and copies the others', () => {
    const { id } = publishCanvas(dir, {
      title: 'B',
      frames: [{ name: 'One', html: '<p>one</p>', interactive: true, width: 500, height: 300 }, { name: 'Two', html: '<p>two</p>' }],
    })
    expect(() => publishEdits(dir, { id, edits: [{ old_str: 'one', new_str: '1' }] })).toThrow(/name a frame/)
    publishEdits(dir, { id, frame: 'Two', edits: [{ old_str: 'two', new_str: '2' }] })
    expect(readCanvasHtml(dir, id, undefined, 'two').html).toBe('<p>2</p>')
    expect(readCanvasHtml(dir, id, undefined, 'one').html).toBe('<p>one</p>')
    const frame = readMeta(dir, id)!.versions[1].frames![0]
    expect(frame).toMatchObject({ width: 500, height: 300, interactive: true })
    expect(readMeta(dir, id)!.versions[1].kind).toBe('board')
  })
})
