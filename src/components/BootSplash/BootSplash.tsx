import type { CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { SplashPalette } from '@/lib/splashPalette'
import { EMBLEM_ARMS, EMBLEM_INNER, EMBLEM_CORE } from '@/lib/emblem'
import './BootSplash.css'

// The startup splash, shown on every launch: the emblem and one line saying
// what vIDE is doing. It lies over the app, which loads underneath, and
// scrolls up to uncover it, or fades as the project unfolds from its emblem.
//
// Runs before any store or theme exists, so colours come from palettes passed
// in (lib/splashPalette.ts) and never from the app's theme variables.

// How long the arms take to connect. Keep in step with BootSplash.css.
export const CONNECT_MS = 620
// Longest time an available update is kept on screen so it can be read.
export const UPDATE_READ_MS = 1000
const OPEN_MS = 400
const UNFOLD_MS = 420
// Room around the emblem and text for the outline the project unfolds from.
const OUTLINE_GAP = 28
const ARM_MS = 260
const ARM_STAGGER_MS = 120

// Where each arm (left, right, bottom) hovers, straight out from the centre.
const HOVER = [[-10.4, -6], [10.4, -6], [0, 12]]

export interface BootSplashProps {
  sync: boolean
  // 'failed' is a pull that didn't go through: vIDE opens on the saved settings.
  settings: 'waiting' | 'synced' | 'failed'
  // The newer version, once one is known.
  update: string | null
  opening: boolean | 'unfold'
  // Colours until settings land, and after. The same without sync.
  before: SplashPalette
  after: SplashPalette
}

const vars = (v: Record<string, string | number>) => v as CSSProperties

const SETTLED_TEXT = { waiting: 'Syncing settings', synced: 'Settings synced', failed: 'Sync unavailable' }

export function BootSplash({ sync, settings, update, opening, before, after }: BootSplashProps) {
  const waiting = sync && settings === 'waiting'
  const text = sync ? SETTLED_TEXT[settings] : 'Loading vIDE'
  return (
    <div
      className="boot-splash"
      data-testid="boot-splash"
      data-sync={sync}
      data-waiting={waiting}
      data-update={update !== null}
      data-opening={opening}
      role="status"
      aria-label={update ? `${text}. v${update} available` : text}
    >
      <div className="boot-splash__page" aria-hidden="true">
        <Layer palette={before} text={sync ? SETTLED_TEXT.waiting : text} update={update} />
        {/* The same line again in the synced colours, uncovered by the cursor
            as it grows, so everything changes colour exactly where it passes. */}
        {sync && <Layer synced palette={after} text={text} update={update} />}
      </div>
    </div>
  )
}

function Layer({ palette, text, update, synced }: { palette: SplashPalette; text: string; update: string | null; synced?: boolean }) {
  return (
    <div
      className={synced ? 'boot-splash__layer boot-splash__layer--synced' : 'boot-splash__layer'}
      style={vars({ '--splash-bg': palette.bg, '--splash-accent': palette.accent, '--splash-fg': palette.isLight ? '#14171c' : '#e6e9ef' })}
    >
      <div className="boot-splash__row">
        <svg className="boot-splash__mark" viewBox="0 0 100 100">
          {EMBLEM_ARMS.map((d, i) => (
            <path key={d} className="boot-splash__arm" d={d} style={vars({ '--n': i, '--dx': `${HOVER[i][0]}px`, '--dy': `${HOVER[i][1]}px` })} />
          ))}
          <polygon className="boot-splash__inner" points={EMBLEM_INNER} />
          <polygon className="boot-splash__core" points={EMBLEM_CORE} />
        </svg>
        <div className="boot-splash__text">
          <i className="boot-splash__cursor" />
          <span>{text}</span>
          <i className="boot-splash__rule" />
          <span className="boot-splash__update">{update ? `v${update} available` : ''}</span>
        </div>
      </div>
    </div>
  )
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)))

// The hover can be interrupted anywhere, so each arm connects from wherever it
// is, one after another: left, right, bottom.
function connectArms(host: HTMLElement, change: () => void): void {
  const arms = [...host.querySelectorAll<SVGPathElement>('.boot-splash__arm')]
  const poses = arms.map((arm) => {
    const { transform, opacity } = getComputedStyle(arm)
    return { transform, opacity }
  })
  change()
  if (reducedMotion()) return
  arms.forEach((arm, i) => {
    arm.animate?.([poses[i], { transform: 'none', opacity: 1 }], {
      duration: ARM_MS,
      delay: (i % EMBLEM_ARMS.length) * ARM_STAGGER_MS,
      fill: 'backwards',
      easing: 'cubic-bezier(0.3, 0, 0.1, 1)',
    })
  })
}

export interface BootSplashHandle {
  settingsLanded: (palette: SplashPalette, synced: boolean) => void
  updateFound: (version: string) => void
  // Resolves once the emblem is complete and nothing is moving.
  settled: () => Promise<void>
  // Uncovers the app, after anything still worth reading, and removes itself.
  // `unfold` may start the app's own opening, from the rectangle given; it
  // resolves to false when there is none, and the splash scrolls away.
  open: (unfold?: (from: DOMRect) => Promise<boolean>) => Promise<void>
}

export function showBootSplash({ sync, palette }: { sync: boolean; palette: SplashPalette }): BootSplashHandle {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  let props: BootSplashProps = { sync, settings: 'waiting', update: null, opening: false, before: palette, after: palette }
  const render = (change: Partial<BootSplashProps>) => {
    props = { ...props, ...change }
    flushSync(() => root.render(<BootSplash {...props} />))
  }
  render({})

  const connectMs = () => (reducedMotion() ? 0 : CONNECT_MS)
  let settledAt = performance.now() + connectMs()
  let readUntil = 0
  const settled = () => wait(settledAt - performance.now())

  return {
    settingsLanded(after, synced) {
      connectArms(host, () => render({ after, settings: synced ? 'synced' : 'failed' }))
      settledAt = performance.now() + connectMs()
    },
    updateFound(version) {
      if (props.opening) return
      render({ update: version })
      readUntil = performance.now() + UPDATE_READ_MS
    },
    settled,
    async open(unfold) {
      await settled()
      await wait(readUntil - performance.now())
      let unfolding = false
      if (unfold && !reducedMotion()) {
        const row = host.querySelector('.boot-splash__row')!.getBoundingClientRect()
        const from = new DOMRect(row.left - OUTLINE_GAP, row.top - OUTLINE_GAP, row.width + 2 * OUTLINE_GAP, row.height + 2 * OUTLINE_GAP)
        unfolding = await unfold(from).catch(() => false)
      }
      render({ opening: unfolding ? 'unfold' : true })
      await wait(unfolding ? UNFOLD_MS : OPEN_MS)
      root.unmount()
      host.remove()
    },
  }
}
