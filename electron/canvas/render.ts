import { BrowserWindow } from 'electron'
import { getBrowserSession } from '../browserViews'

// Renders a canvas URL off-screen and returns a PNG (board snapshots,
// canvas_screenshot, deck export). Uses the browser tabs' session, the only
// one that serves vide-canvas://, in a hidden window with no preload.

export interface RenderOptions {
  width?: number
  height?: number
  // Time to let animations and fonts settle after load.
  settleMs?: number
  timeoutMs?: number
}

const MAX_PARALLEL = 2
let running = 0
const waiting: Array<() => void> = []

async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve))
  running++
  try {
    return await work()
  } finally {
    running--
    waiting.shift()?.()
  }
}

export function withRenderWindow<T>(
  url: string,
  options: RenderOptions,
  use: (win: BrowserWindow) => Promise<T>
): Promise<T> {
  return slot(async () => {
    const width = options.width ?? 1280
    const height = options.height ?? 800
    const win = new BrowserWindow({
      show: false,
      width,
      height,
      useContentSize: true,
      webPreferences: { session: getBrowserSession(), offscreen: true, sandbox: true, contextIsolation: true },
    })
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('The page took too long to load')), options.timeoutMs ?? 15000)
        win.webContents.once('did-finish-load', () => { clearTimeout(timer); resolve() })
        win.webContents.once('did-fail-load', (_e, code, description) => { clearTimeout(timer); reject(new Error(`Load failed: ${description} (${code})`)) })
        void win.loadURL(url)
      })
      await win.webContents.executeJavaScript('document.fonts ? document.fonts.ready.then(() => true) : true', true).catch(() => {})
      await new Promise((resolve) => setTimeout(resolve, options.settleMs ?? 600))
      return await use(win)
    } finally {
      win.destroy()
    }
  })
}

export function renderCanvasPng(url: string, options: RenderOptions = {}): Promise<Buffer> {
  return withRenderWindow(url, options, async (win) => (await win.webContents.capturePage()).toPNG())
}
