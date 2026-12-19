import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { saveBrowserScreenshot } from '../browserScreenshots'

describe('saveBrowserScreenshot', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'vide-shots-')) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('writes each screenshot to its own png that only the user can read', async () => {
    const a = await saveBrowserScreenshot(Buffer.from('a'), dir)
    const b = await saveBrowserScreenshot(Buffer.from('b'), dir)
    expect(a).not.toBe(b)
    expect(a).toMatch(/\.png$/)
    expect(readFileSync(a, 'utf8')).toBe('a')
    expect(statSync(a).mode & 0o777).toBe(0o600)
  })

  it('removes its own screenshots older than a day and nothing else', async () => {
    const old = join(dir, 'browser-1-1.png')
    const other = join(dir, 'notes.png')
    for (const path of [old, other]) {
      writeFileSync(path, 'x')
      utimesSync(path, 1, 1)
    }
    const recent = await saveBrowserScreenshot(Buffer.from('a'), dir)
    await saveBrowserScreenshot(Buffer.from('b'), dir)
    expect(existsSync(old)).toBe(false)
    expect(existsSync(other)).toBe(true)
    expect(existsSync(recent)).toBe(true)
  })
})
