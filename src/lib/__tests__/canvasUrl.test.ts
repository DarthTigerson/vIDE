import { describe, it, expect } from 'vitest'
import { canvasGalleryUrl, canvasIdOfUrl, canvasTabTitle, isCanvasGalleryUrl } from '../canvasUrl'

describe('canvas gallery url', () => {
  it('is not a canvas, and is titled Canvas Gallery', async () => {
    const url = canvasGalleryUrl('/work/shop')
    expect(url).toBe('vide-canvas://gallery/?repo=%2Fwork%2Fshop')
    expect(canvasGalleryUrl(null)).toBe('vide-canvas://gallery/')
    expect(isCanvasGalleryUrl(url)).toBe(true)
    expect(isCanvasGalleryUrl('vide-canvas://abcdefghij12/')).toBe(false)
    expect(canvasIdOfUrl(url)).toBeNull()
    expect(await canvasTabTitle(url, 'vide-canvas://gallery/')).toBe('Canvas Gallery')
  })
})
