/// <reference types="@testing-library/jest-dom" />
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { BootSplash, showBootSplash, CONNECT_MS, UPDATE_READ_MS, type BootSplashProps } from '../BootSplash'
import { DEFAULT_SPLASH_PALETTE } from '@/lib/splashPalette'

const TEAL = { bg: '#0f1a1c', accent: '#2dd4bf', isLight: false }
const LIGHT = { bg: '#f5f5f3', accent: '#c4613d', isLight: true }

const splash = () => screen.queryByTestId('boot-splash')
const layers = () => [...document.querySelectorAll<HTMLElement>('.boot-splash__layer')]
const words = (layer: HTMLElement) => [...layer.querySelectorAll('.boot-splash__text span')].map((s) => s.textContent).filter(Boolean)

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('BootSplash', () => {
  const base: BootSplashProps = { sync: false, settings: 'waiting', update: null, opening: false, before: DEFAULT_SPLASH_PALETTE, after: TEAL }

  it.each([
    ['nothing to do', {}, 'Loading vIDE'],
    ['an update, no sync', { update: '0.3.13' }, 'Loading vIDE. v0.3.13 available'],
    ['syncing', { sync: true }, 'Syncing settings'],
    ['syncing, with an update', { sync: true, update: '0.3.13' }, 'Syncing settings. v0.3.13 available'],
    ['synced', { sync: true, settings: 'synced' as const }, 'Settings synced'],
    ['a sync that failed', { sync: true, settings: 'failed' as const }, 'Sync unavailable'],
  ])('says what is going on: %s', (_name, props, label) => {
    render(<BootSplash {...base} {...props} />)
    expect(screen.getByRole('status', { name: label })).toBeInTheDocument()
  })

  it('puts the update on its own line under the first', () => {
    render(<BootSplash {...base} sync update="0.3.13" />)
    expect(words(layers()[0])).toEqual(['Syncing settings', 'v0.3.13 available'])
  })

  it('draws the line twice when syncing, so the synced colours can be uncovered over the old', () => {
    render(<BootSplash {...base} sync settings="synced" after={LIGHT} />)
    const [before, after] = layers()
    expect(before.style.getPropertyValue('--splash-bg')).toBe(DEFAULT_SPLASH_PALETTE.bg)
    expect(words(before)).toEqual(['Syncing settings'])
    expect(after.style.getPropertyValue('--splash-bg')).toBe(LIGHT.bg)
    expect(after.style.getPropertyValue('--splash-accent')).toBe(LIGHT.accent)
    expect(after.style.getPropertyValue('--splash-fg')).toBe('#14171c')
    expect(words(after)).toEqual(['Settings synced'])
  })

  it('draws one layer without sync', () => {
    render(<BootSplash {...base} before={TEAL} />)
    expect(layers()).toHaveLength(1)
  })
})

describe('showBootSplash', () => {
  beforeEach(() => { vi.useFakeTimers() })

  it('stays until the emblem is connected, then uncovers the app and removes itself', async () => {
    const handle = showBootSplash({ sync: false, palette: TEAL })
    const opened = handle.open()
    await vi.advanceTimersByTimeAsync(CONNECT_MS - 20)
    expect(splash()).toHaveAttribute('data-opening', 'false')
    await vi.advanceTimersByTimeAsync(40)
    expect(splash()).toHaveAttribute('data-opening', 'true')
    await vi.runAllTimersAsync()
    await opened
    expect(splash()).toBeNull()
  })

  it('takes the synced colours when settings land, and lets the arms connect before opening', async () => {
    const handle = showBootSplash({ sync: true, palette: DEFAULT_SPLASH_PALETTE })
    await vi.advanceTimersByTimeAsync(5000)
    expect(splash()).toHaveAttribute('data-waiting', 'true')
    handle.settingsLanded(TEAL, true)
    expect(splash()).toHaveAttribute('data-waiting', 'false')
    expect(layers()[1].style.getPropertyValue('--splash-accent')).toBe(TEAL.accent)
    void handle.open()
    await vi.advanceTimersByTimeAsync(CONNECT_MS - 20)
    expect(splash()).toHaveAttribute('data-opening', 'false')
    await vi.advanceTimersByTimeAsync(40)
    expect(splash()).toHaveAttribute('data-opening', 'true')
  })

  it('keeps an update on screen long enough to read', async () => {
    const handle = showBootSplash({ sync: false, palette: TEAL })
    await vi.advanceTimersByTimeAsync(300)
    handle.updateFound('0.3.13')
    void handle.open()
    await vi.advanceTimersByTimeAsync(UPDATE_READ_MS - 20)
    expect(splash()).toHaveAttribute('data-opening', 'false')
    await vi.advanceTimersByTimeAsync(40)
    expect(splash()).toHaveAttribute('data-opening', 'true')
  })

  it.each([[true, 'unfold'], [false, 'true']])('fades out only over a project that unfolds (%s)', async (unfolds, opening) => {
    vi.stubGlobal('DOMRect', class { constructor(public left: number, public top: number, public width: number, public height: number) {} })
    const handle = showBootSplash({ sync: false, palette: TEAL })
    const unfold = vi.fn().mockResolvedValue(unfolds)
    void handle.open(unfold)
    await vi.advanceTimersByTimeAsync(CONNECT_MS - 20)
    expect(unfold).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(40)
    expect(splash()).toHaveAttribute('data-opening', opening)
    await vi.runAllTimersAsync()
    expect(splash()).toBeNull()
  })

  it('does not wait for an animation that is not playing when reduced motion is on', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const handle = showBootSplash({ sync: false, palette: TEAL })
    void handle.open()
    await vi.advanceTimersByTimeAsync(5)
    expect(splash()).toHaveAttribute('data-opening', 'true')
  })
})
