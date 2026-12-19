import { afterEach, describe, expect, it, vi } from 'vitest'
import { readPageInfo } from '../browserPageInfo'

const tab = (run: () => Promise<unknown>) => ({ getTitle: () => 'T', getURL: () => 'https://x.com', executeJavaScriptInIsolatedWorld: vi.fn(run) }) as any
afterEach(() => vi.useRealTimers())

describe('readPageInfo', () => {
  it('returns what the page reports with its title and address', async () => {
    const info = await readPageInfo(tab(async () => ({ width: 10, height: 20, scrollY: 1, pageHeight: 30, selection: 's' })))
    expect(info).toEqual({ title: 'T', url: 'https://x.com', width: 10, height: 20, scrollY: 1, pageHeight: 30, selection: 's' })
  })

  it('still gives the title and address when the page fails or never answers', async () => {
    expect(await readPageInfo(tab(async () => { throw new Error('gone') }))).toMatchObject({ title: 'T', width: 0 })
    vi.useFakeTimers()
    const stuck = readPageInfo(tab(() => new Promise(() => {})))
    await vi.advanceTimersByTimeAsync(1000)
    expect(await stuck).toMatchObject({ url: 'https://x.com', selection: '' })
  })
})
