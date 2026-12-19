import type { WebContents } from 'electron'

const TIMEOUT_MS = 1000
// Its own JavaScript world, so the page can't change what these calls return.
const ISOLATED_WORLD_ID = 1001
const READ_PAGE = `({
  width: innerWidth,
  height: innerHeight,
  scrollY: Math.round(scrollY),
  pageHeight: document.documentElement.scrollHeight,
  selection: String(getSelection() ?? '').slice(0, 10000),
})`

const UNKNOWN = { width: 0, height: 0, scrollY: 0, pageHeight: 0, selection: '' }

// A page that is stuck never answers; its title and address are still known.
export async function readPageInfo(wc: Pick<WebContents, 'getTitle' | 'getURL' | 'executeJavaScriptInIsolatedWorld'>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<typeof UNKNOWN>((resolve) => { timer = setTimeout(() => resolve(UNKNOWN), TIMEOUT_MS) })
  const read = wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD_ID, [{ code: READ_PAGE }]).catch(() => UNKNOWN)
  const page: typeof UNKNOWN = await Promise.race([read, timeout])
  clearTimeout(timer)
  return { title: wc.getTitle(), url: wc.getURL(), ...page }
}
