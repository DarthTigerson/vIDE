import { describe, it, expect, vi } from 'vitest'
import { canvasIdOfUrl, canvasTabTitle } from '../canvasUrl'

describe('canvasUrl', () => {
  it('reads the canvas id of a canvas page only', () => {
    expect(canvasIdOfUrl('vide-canvas://abcdefghij12/v2/')).toBe('abcdefghij12')
    expect(canvasIdOfUrl('vide-canvas://gallery/')).toBeNull()
    expect(canvasIdOfUrl('https://example.com/')).toBeNull()
  })

  it("titles a canvas tab with its page title, else the canvas's own title", async () => {
    ;(globalThis as any).window = { api: { canvasList: vi.fn(async () => [{ id: 'abcdefghij12', title: 'Pricing' }]) } }
    expect(await canvasTabTitle('vide-canvas://abcdefghij12/', 'Hello')).toBe('Hello')
    expect(await canvasTabTitle('vide-canvas://abcdefghij12/', 'vide-canvas://abcdefghij12/')).toBe('Pricing')
  })
})
