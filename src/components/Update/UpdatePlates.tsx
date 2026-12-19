import type { CSSProperties } from 'react'
import { EMBLEM_SEGMENTS, EMBLEM_INNER, EMBLEM_CORE } from '@/lib/emblem'
import type { UpdateStage } from '@/lib/updateStage'
import type { UpdateStatus } from '@/stores/updateStore'
import './UpdatePlates.css'

type PlateName = 'download' | 'approval' | 'install'
type PlateState = 'todo' | 'now' | 'wait' | 'done' | 'fail'

interface Plate {
  state: PlateState
  word: string
  // Moving band: work is happening but there's no percentage for it.
  busy?: boolean
  // Already filled (the download is in), with the band moving over the fill.
  filled?: boolean
}

const PLATES: PlateName[] = ['download', 'approval', 'install']

const WORDS: Record<PlateName, { todo: string; done: string }> = {
  download: { todo: 'Download', done: 'Downloaded' },
  approval: { todo: 'Approval', done: 'Allowed' },
  install: { todo: 'Install', done: 'Installed' },
}

// Geometry, in SVG units. A plate is a square turned 45 degrees and flattened.
const HALF = 63
const SLOPE = 0.38
const DEPTH = 7
const GAP = 74
const PRESSED_GAP = 11
const PLANE = `matrix(1 ${SLOPE} -1 ${SLOPE} 0 0)`
const TIP_X = HALF * 2
const TIP_Y = TIP_X * SLOPE
const SIDE = `M${4 - TIP_X} 0V${DEPTH}L0 ${TIP_Y + DEPTH - 1}L${TIP_X - 4} ${DEPTH}V0L0 ${TIP_Y - 2}Z`
// Words get a fixed width per letter, so the icon lands just before them in
// whichever font the app is using.
const LETTER = 6.6
const WORD_EDGE = HALF - 9

// Drawn for the tilt: a 45-degree stroke on a plate comes out exactly
// horizontal or vertical, which turns a normal check into an "L".
const ICONS: Record<PlateName | 'done' | 'fail', string> = {
  download: 'M0 -12V5M-6 -3L0 5 6 -3M-10 12H10',
  approval: 'M-6 -2V-6a6 6 0 0 1 12 0V-2M-8 -2H8a2 2 0 0 1 2 2V10a2 2 0 0 1 -2 2H-8a2 2 0 0 1 -2 -2V0a2 2 0 0 1 2 -2ZM0 3.5v3',
  install: 'M-11 -11H11V11H-11ZM-11 -4H11M0 -11V-4',
  done: 'M-10 0L-2 11 9 -12',
  fail: 'M-7 -11L7 11M-7 11L7 -11',
}

// Where each emblem arm slides in from, and its turn: one arm per stage.
const ARMS = [
  { dx: 9, dy: 5, turn: 1 },
  { dx: -9, dy: 5, turn: 0 },
  { dx: 0, dy: -10, turn: 2 },
]

const vars = (v: Record<string, string | number>) => v as CSSProperties

function platesFor(status: UpdateStatus, stage: UpdateStage | null, progress: number | null): Plate[] {
  const todo = (name: PlateName): Plate => ({ state: 'todo', word: WORDS[name].todo })
  const done = (name: PlateName): Plate => ({ state: 'done', word: WORDS[name].done })
  const rest: Plate[] = [todo('approval'), todo('install')]
  const failed = status === 'failed'

  if (status === 'idle') return [todo('download'), ...rest]
  if (status === 'ready') return PLATES.map(done)
  if (stage === 'install') {
    return [done('download'), done('approval'), failed ? { state: 'fail', word: 'Failed' } : { state: 'now', word: 'Installing', busy: true }]
  }
  if (stage === 'password') {
    return [done('download'), failed ? { state: 'fail', word: 'Declined' } : { state: 'wait', word: 'Needs you' }, todo('install')]
  }
  if (failed) return [{ state: 'fail', word: 'Failed' }, ...rest]
  if (stage === 'unpack') return [{ state: 'now', word: 'Unpacking', busy: true, filled: true }, ...rest]
  if (progress === null) return [{ state: 'now', word: 'Downloading', busy: true }, ...rest]
  return [{ state: 'now', word: `Downloading ${progress}%` }, ...rest]
}

// The update as three stacked plates: download, approval, install. The active
// one fills or moves, and once installed they press together and the vIDE
// emblem closes on top, one arm per stage.
export function UpdatePlates({ status, stage, progress }: { status: UpdateStatus; stage: UpdateStage | null; progress: number | null }) {
  const plates = platesFor(status, stage, progress)
  const ready = status === 'ready'
  const downloading = status === 'updating' && stage === 'download'
  const label = ready ? 'Installed' : (plates.find((p) => p.state !== 'done' && p.state !== 'todo') ?? plates[0]).word

  return (
    <svg
      data-testid="update-plates"
      className={['update-plates w-full max-w-[27.5rem]', ready ? 'is-ready' : ''].join(' ')}
      viewBox="-180 -146 360 280"
      role="img"
      aria-label={label}
    >
      {/* Painted bottom first, so the upper plates cover the lower ones. */}
      {[2, 1, 0].map((i) => {
        const { state, word, busy, filled } = plates[i]
        const percent = i === 0 && downloading && progress !== null ? progress : null
        const fill = percent ?? (state === 'done' || state === 'fail' || filled ? 100 : 0)
        return (
          <g
            key={PLATES[i]}
            data-testid={`update-plate-${PLATES[i]}`}
            data-state={state}
            className={['plate', `is-${state}`, busy ? 'is-busy' : '', filled ? 'is-filled' : ''].join(' ')}
            style={vars({ '--y': `${(i - 1) * (ready ? PRESSED_GAP : GAP)}px`, '--rest': `${100 - fill}%` })}
          >
            <g className="body">
              <path className="side" d={SIDE} />
              <g transform={PLANE}>
                <Square className="face" />
                <Square className="ink" />
                <Square className="band" />
                {/* Twice, so the word changes colour exactly where the fill crosses it. */}
                <Label className="under" word={word} />
                <Label className="over" word={word} />
                {percent === null && (
                  <path
                    key={state}
                    className="icon"
                    transform={`translate(${WORD_EDGE - word.length * LETTER - 12} 50) scale(0.56)`}
                    d={ICONS[state === 'done' || state === 'fail' ? state : PLATES[i]]}
                  />
                )}
              </g>
              {i === 0 && <Emblem />}
            </g>
          </g>
        )
      })}
      <path className={['feed', downloading ? 'is-on' : ''].join(' ')} d="M0 -144v14m-6 -6l6 6 6 -6" />
    </svg>
  )
}

const Square = ({ className }: { className: string }) => (
  <rect className={className} x={-HALF} y={-HALF} width={HALF * 2} height={HALF * 2} rx={6} />
)

function Label({ className, word }: { className: string; word: string }) {
  return (
    <g className={className}>
      {/* Gives the group the plate's full size, so clipping it by a
          percentage lines up with the fill. */}
      <rect className="extent" x={-HALF} y={-HALF} width={HALF * 2} height={HALF * 2} />
      <text x={WORD_EDGE} y={WORD_EDGE} textAnchor="end" textLength={word.length * LETTER}>{word}</text>
    </g>
  )
}

function Emblem() {
  return (
    <g className="emblem" transform={`${PLANE} translate(0 -1) scale(1.06 -1.06) translate(-50 -50)`}>
      {EMBLEM_SEGMENTS.map((d, i) => (
        <path key={d} className="arm" d={d} style={vars({ '--dx': `${ARMS[i].dx}px`, '--dy': `${ARMS[i].dy}px`, '--turn': ARMS[i].turn })} />
      ))}
      <polygon className="inner" points={EMBLEM_INNER} />
      <polygon className="core" points={EMBLEM_CORE} transform="translate(50 50) scale(1.167) translate(-50 -50)" />
    </g>
  )
}
