export interface BrowserPageInfo {
  title: string
  url: string
  width: number
  height: number
  scrollY: number
  pageHeight: number
  selection: string
}

const MAX_LINE = 2000
const MAX_SELECTION = 4000

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)
// Page text goes on one line, so a page can't add lines of its own here.
const oneLine = (text: string, max = MAX_LINE) => cut(text.replace(/\s+/g, ' ').trim(), max)

function withoutLogin(url: string): string {
  try {
    const parsed = new URL(url)
    if (!parsed.username && !parsed.password) return url
    parsed.username = ''
    parsed.password = ''
    return parsed.href
  } catch {
    return url
  }
}

// What vIDE knows about a screenshotted page, for the model that gets it.
export function formatScreenshotDetails(page: BrowserPageInfo, { device, zoomPercent }: { device: string; zoomPercent: number }): string {
  const lines = ["Screenshot from vIDE's browser"]
  if (page.title) lines.push(`Page: ${oneLine(page.title)}`)
  lines.push(`URL: ${oneLine(withoutLogin(page.url))}`)
  const size = page.width && page.height ? `, ${page.width} × ${page.height}` : ''
  lines.push(`View: ${device}${size}, zoom ${zoomPercent}%`)
  if (page.pageHeight > page.height) {
    lines.push(page.scrollY > 0
      ? `Scrolled: ${page.scrollY}px down a ${page.pageHeight}px page`
      : `Scrolled: top of a ${page.pageHeight}px page`)
  }
  const selection = oneLine(page.selection, MAX_SELECTION)
  if (selection) lines.push(`Highlighted text on the page: "${selection}"`)
  return lines.join('\n')
}
