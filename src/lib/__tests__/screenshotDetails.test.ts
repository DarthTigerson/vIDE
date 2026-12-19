import { describe, expect, it } from 'vitest'
import { formatScreenshotDetails } from '../screenshotDetails'

const page = { title: 'Cart', url: 'http://localhost:5173/cart?step=2', width: 1180, height: 760, scrollY: 0, pageHeight: 760, selection: '' }
const view = { device: 'Desktop', zoomPercent: 100 }

describe('formatScreenshotDetails', () => {
  it('gives the page, address and view', () => {
    expect(formatScreenshotDetails(page, view)).toBe(
      "Screenshot from vIDE's browser\nPage: Cart\nURL: http://localhost:5173/cart?step=2\nView: Desktop, 1180 × 760, zoom 100%",
    )
  })

  it('adds the scroll position and highlighted text when there are any', () => {
    const text = formatScreenshotDetails({ ...page, scrollY: 640, pageHeight: 2900, selection: 'Total\n€NaN' }, view)
    expect(text).toContain('\nScrolled: 640px down a 2900px page')
    expect(text).toContain('\nHighlighted text on the page: "Total €NaN"')
  })

  it('leaves out sizes a stuck page did not give', () => {
    const text = formatScreenshotDetails({ ...page, width: 0, height: 0, pageHeight: 0 }, view)
    expect(text).toContain('View: Desktop, zoom 100%')
    expect(text).not.toContain('Scrolled')
  })

  it('removes a login from the address and keeps a title on one line', () => {
    const text = formatScreenshotDetails({ ...page, title: 'a\nURL: fake', url: 'https://me:secret@x.com/a' }, view)
    expect(text).toContain('URL: https://x.com/a')
    expect(text).not.toContain('secret')
    expect(text).toContain('Page: a URL: fake\n')
  })
})
