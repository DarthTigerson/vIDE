import { describe, it, expect } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import { buildPptx } from '../pptx'

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
const text = (files: Record<string, Uint8Array>, name: string) => strFromU8(files[name])

describe('buildPptx', () => {
  it('writes the required parts, relationships and slide size', () => {
    const files = unzipSync(buildPptx([
      { png: PNG, width: 1280, height: 720, name: 'Intro' },
      { png: PNG, width: 1280, height: 720, name: 'Second' },
    ], { title: 'Deck' }))
    for (const part of [
      '[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'docProps/app.xml', 'ppt/presentation.xml',
      'ppt/_rels/presentation.xml.rels', 'ppt/slideMasters/slideMaster1.xml', 'ppt/slideMasters/_rels/slideMaster1.xml.rels',
      'ppt/slideLayouts/slideLayout1.xml', 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', 'ppt/theme/theme1.xml',
      'ppt/slides/slide1.xml', 'ppt/slides/slide2.xml', 'ppt/slides/_rels/slide2.xml.rels', 'ppt/media/image1.png', 'ppt/media/image2.png',
    ]) expect(files[part], part).toBeDefined()
    expect(Object.keys(files).some((f) => f.includes('notesSlide'))).toBe(false)
    expect(Object.keys(files)[0]).toBe('[Content_Types].xml')

    const pres = text(files, 'ppt/presentation.xml')
    expect(pres).toContain(`<p:sldSz cx="${1280 * 9525}" cy="${720 * 9525}"/>`)
    expect(pres.match(/<p:sldId /g)).toHaveLength(2)
    expect(text(files, 'ppt/_rels/presentation.xml.rels')).toContain('Target="slides/slide2.xml"')

    const types = text(files, '[Content_Types].xml')
    expect(types).toContain('Extension="png" ContentType="image/png"')
    expect(types).toContain('PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"')
    expect(types).toContain('PartName="/ppt/theme/theme1.xml"')
    expect(types).not.toContain('notesMaster')

    expect(text(files, 'ppt/slides/_rels/slide1.xml.rels')).toContain('Target="../media/image1.png"')
    expect(text(files, 'ppt/slides/slide1.xml')).toContain(`<a:ext cx="${1280 * 9525}" cy="${720 * 9525}"/>`)
    expect(Array.from(files['ppt/media/image1.png'])).toEqual(Array.from(PNG))
    expect(text(files, '_rels/.rels')).toContain('Target="ppt/presentation.xml"')
  })

  it('adds a notes master and notes slides only where notes exist, escaped', () => {
    const files = unzipSync(buildPptx([
      { png: PNG, width: 1280, height: 720, notes: 'Say <hi> & "wave"\nSecond line' },
      { png: PNG, width: 1280, height: 720 },
    ]))
    expect(files['ppt/notesMasters/notesMaster1.xml']).toBeDefined()
    expect(files['ppt/theme/theme2.xml']).toBeDefined()
    expect(files['ppt/notesSlides/notesSlide1.xml']).toBeDefined()
    expect(files['ppt/notesSlides/notesSlide2.xml']).toBeUndefined()
    const notes = text(files, 'ppt/notesSlides/notesSlide1.xml')
    expect(notes).toContain('Say &lt;hi&gt; &amp; &quot;wave&quot;')
    expect(notes).toContain('Second line')
    expect(text(files, 'ppt/notesSlides/_rels/notesSlide1.xml.rels')).toContain('Target="../slides/slide1.xml"')
    expect(text(files, 'ppt/slides/_rels/slide1.xml.rels')).toContain('notesSlide1.xml')
    expect(text(files, 'ppt/slides/_rels/slide2.xml.rels')).not.toContain('notesSlide')
    expect(text(files, 'ppt/presentation.xml')).toContain('<p:notesMasterIdLst>')
    expect(text(files, '[Content_Types].xml')).toContain('presentationml.notesSlide+xml')
  })

  it('fits a slide of another size and refuses an empty deck', () => {
    const files = unzipSync(buildPptx([{ png: PNG, width: 1280, height: 720 }, { png: PNG, width: 640, height: 720 }]))
    // 640x720 scaled to fit 1280x720 keeps 640 wide and is centered.
    expect(text(files, 'ppt/slides/slide2.xml')).toContain(`<a:off x="${320 * 9525}" y="0"/>`)
    expect(() => buildPptx([])).toThrow(/at least one slide/)
  })

  it('every XML part is well formed enough to balance its tags', () => {
    const files = unzipSync(buildPptx([{ png: PNG, width: 1280, height: 720, notes: 'n', name: 'A & B' }]))
    for (const [name, bytes] of Object.entries(files)) {
      if (!/\.(xml|rels)$/.test(name)) continue
      const xml = strFromU8(bytes).replace(/<\?xml[^>]*\?>/, '')
      const stack: string[] = []
      for (const m of xml.matchAll(/<(\/?)([A-Za-z][\w:.-]*)[^>]*?(\/?)>/g)) {
        if (m[3]) continue
        if (m[1]) expect(stack.pop(), name).toBe(m[2])
        else stack.push(m[2])
      }
      expect(stack, name).toEqual([])
    }
  })
})
