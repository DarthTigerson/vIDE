import { mkdir, readdir, stat, unlink, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'

// Browser screenshots sent to a Claude session. Claude Code takes an image as
// a pasted file path, so the picture has to exist on disk; it reads the file
// on paste, so old ones are only clutter and are removed on the next save.
// Owner-only permissions: the page may be something private.
const MAX_AGE_MS = 24 * 60 * 60 * 1000
const FILE_NAME = /^browser-[\d-]+\.png$/

export const SCREENSHOT_DIR = join(tmpdir(), 'vide-screenshots')

let saved = 0

export async function saveBrowserScreenshot(png: Buffer, dir = SCREENSHOT_DIR): Promise<string> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await removeOld(dir)
  const path = join(dir, `browser-${Date.now()}-${++saved}.png`)
  await writeFile(path, png, { mode: 0o600 })
  return path
}

async function removeOld(dir: string): Promise<void> {
  for (const name of await readdir(dir)) {
    if (!FILE_NAME.test(name)) continue
    const path = join(dir, name)
    try {
      if (Date.now() - (await stat(path)).mtimeMs > MAX_AGE_MS) await unlink(path)
    } catch {
      // already gone
    }
  }
}
