// vIDE's own sounds, made by code instead of shipped as recordings. Each is
// recorded the first time it is played and kept from then on.

// 'done': an agent finished a reply. 'approval': an agent waits for a yes or no.
// 'notification': something new at the bell.
export type SoundEvent = 'done' | 'approval' | 'notification'

type Instrument = (ctx: BaseAudioContext, out: AudioNode) => void

export interface Sound {
  id: string
  label: string
  // How much echo, 0 to 1.
  room: number
  play: Record<SoundEvent, Instrument>
}

const RATE = 44100
const MAX_SECONDS = 2.6

// One note is a few fading partials: [times the pitch, loudness, seconds].
type Partials = [number, number, number][]
const GLASS: Partials = [[1, 1, 0.9], [2.01, 0.28, 0.5], [2.76, 0.22, 0.35], [5.4, 0.1, 0.14]]
const WOOD: Partials = [[1, 1, 0.42], [3.93, 0.26, 0.12], [9.2, 0.08, 0.05]]
const FELT: Partials = [[1, 1, 1.1], [2, 0.34, 0.6], [3, 0.12, 0.35], [4, 0.05, 0.2]]
const CHIP: Partials = [[1, 1, 0.28], [3, 0.16, 0.18], [5, 0.06, 0.12]]
const CORE: Partials = [[1, 1, 0.8], [2, 0.2, 0.4], [3, 0.1, 0.25]]
const DROP: Partials = [[1, 1, 0.16], [2, 0.1, 0.08]]

function panned(ctx: BaseAudioContext, out: AudioNode, pan: number) {
  const panner = ctx.createStereoPanner()
  panner.pan.value = pan
  panner.connect(out)
  return panner
}

// `glide` starts the note at that many times its pitch.
function note(
  ctx: BaseAudioContext, out: AudioNode, at: number, pitch: number, partials: Partials,
  { gain = 1, attack = 0.002, pan = 0, glide = 1 } = {},
) {
  const panner = panned(ctx, out, pan)
  for (const [ratio, loudness, seconds] of partials) {
    const frequency = pitch * ratio
    if (frequency > 16000) continue
    const osc = ctx.createOscillator()
    const env = ctx.createGain()
    osc.frequency.setValueAtTime(frequency * glide, at)
    if (glide !== 1) osc.frequency.exponentialRampToValueAtTime(frequency, at + 0.045)
    env.gain.setValueAtTime(0, at)
    env.gain.linearRampToValueAtTime(loudness * gain, at + attack)
    env.gain.setTargetAtTime(0, at + attack, seconds / 5)
    osc.connect(env).connect(panner)
    osc.start(at)
    osc.stop(at + attack + seconds * 1.6)
  }
}

// The same noise every time, so a sound is always exactly itself.
function noise(seed: number) {
  let s = seed
  return () => {
    s = (s * 16807) % 2147483647
    return s / 1073741823.5 - 1
  }
}

// The knock of a mallet: a few ms of noise.
function knock(ctx: BaseAudioContext, out: AudioNode, at: number, gain: number) {
  const length = Math.ceil(RATE * 0.012)
  const buffer = ctx.createBuffer(1, length, RATE)
  const data = buffer.getChannelData(0)
  const next = noise(7)
  for (let i = 0; i < length; i++) data[i] = next() * (1 - i / length) ** 2
  const source = ctx.createBufferSource()
  const filter = ctx.createBiquadFilter()
  const level = ctx.createGain()
  source.buffer = buffer
  filter.type = 'bandpass'
  filter.frequency.value = 1800
  level.gain.value = gain
  source.connect(filter).connect(level).connect(out)
  source.start(at)
}

// Two slightly different voices that slide up into the pitch and open slowly.
function hum(ctx: BaseAudioContext, out: AudioNode, at: number, pitch: number, seconds: number, gain: number, pan: number) {
  const panner = panned(ctx, out, pan)
  for (const detune of [0.997, 1.003]) {
    const osc = ctx.createOscillator()
    const filter = ctx.createBiquadFilter()
    const env = ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(pitch * detune * 0.985, at)
    osc.frequency.exponentialRampToValueAtTime(pitch * detune, at + 0.09)
    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(pitch * 1.5, at)
    filter.frequency.linearRampToValueAtTime(pitch * 4, at + seconds * 0.4)
    filter.frequency.linearRampToValueAtTime(pitch * 1.5, at + seconds)
    env.gain.setValueAtTime(0, at)
    env.gain.linearRampToValueAtTime(gain, at + 0.05)
    env.gain.setValueAtTime(gain, at + seconds * 0.45)
    env.gain.linearRampToValueAtTime(0, at + seconds)
    osc.connect(filter).connect(env).connect(panner)
    osc.start(at)
    osc.stop(at + seconds)
  }
}

// One steady note that slides from `from` into `pitch` over `slide` seconds,
// opens over `attack` and fades after `hold`. `flutter` is in Hz.
function voice(
  ctx: BaseAudioContext, out: AudioNode, at: number, pitch: number, seconds: number,
  { gain = 1, pan = 0, from = pitch, slide = 0, attack = 0.045, hold = seconds * 0.4, flutter = 0 } = {},
) {
  const panner = panned(ctx, out, pan)
  for (const detune of [0.998, 1.002]) {
    const osc = ctx.createOscillator()
    const filter = ctx.createBiquadFilter()
    const env = ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(from * detune, at)
    osc.frequency.linearRampToValueAtTime(pitch * detune, at + slide)
    if (flutter) {
      const wobble = ctx.createOscillator()
      const depth = ctx.createGain()
      wobble.frequency.value = flutter
      depth.gain.value = pitch * 0.02
      wobble.connect(depth).connect(osc.frequency)
      wobble.start(at)
      wobble.stop(at + seconds)
    }
    filter.type = 'lowpass'
    filter.frequency.value = 2200
    env.gain.setValueAtTime(0, at)
    env.gain.linearRampToValueAtTime(gain, at + attack)
    env.gain.setValueAtTime(gain, at + hold)
    env.gain.linearRampToValueAtTime(0, at + seconds)
    osc.connect(filter).connect(env).connect(panner)
    osc.start(at)
    osc.stop(at + seconds)
  }
}

// Rocky getting Grace to look behind him: five quick chords, the last one
// jumping up. Each note: [starts at, pitch, seconds, loudness].
const CALL: [number, number, number, number][] = [
  [0, 466.2, 0.22, 1],
  [0.2, 392, 0.13, 0.5],
  [0.31, 392, 0.29, 0.9],
  [0.61, 440, 0.32, 0.7],
  [0.97, 698.5, 0.36, 0.95],
]

// A chord over its root, sagging into pitch.
function call(ctx: BaseAudioContext, out: AudioNode) {
  for (const [at, pitch, seconds, loudness] of CALL) {
    // The jump goes up an octave on top only, so the body stays low.
    const root = pitch > 600 ? pitch / 2 : pitch
    const voices = [[root / 4, 0.3, 0], [root / 2, 0.3, 0], [root * 1.5, 0.12, 0.3], [pitch, 0.34, -0.1]]
    for (const [frequency, gain, pan] of voices) {
      voice(ctx, out, at, frequency, seconds, { gain: gain * loudness, pan, from: frequency * 1.025, slide: seconds * 0.8 })
    }
  }
}

// Rocky's word for oxygen: three long chords, each starting before the last
// one ends. The second slides down into place, the third flutters.
function oxygen(ctx: BaseAudioContext, out: AudioNode) {
  voice(ctx, out, 0, 263, 0.52, { gain: 0.3, hold: 0.36, pan: -0.15 })
  voice(ctx, out, 0, 1032, 0.6, { gain: 0.14, hold: 0.36, pan: 0.2 })
  voice(ctx, out, 0.36, 151, 0.64, { gain: 0.42, hold: 0.42, attack: 0.1 })
  voice(ctx, out, 0.36, 580, 0.62, { gain: 0.28, hold: 0.42, attack: 0.08, from: 650, slide: 0.13, pan: 0.2 })
  voice(ctx, out, 0.75, 166.5, 0.76, { gain: 0.6, hold: 0.5, attack: 0.1 })
  voice(ctx, out, 0.75, 332, 0.7, { gain: 0.66, hold: 0.5, attack: 0.1, from: 320, slide: 0.1, flutter: 16, pan: -0.15 })
  voice(ctx, out, 0.75, 672, 0.64, { gain: 0.2, hold: 0.5, attack: 0.08, pan: 0.2 })
}

export const DEFAULT_SOUND_ID = 'eridian'

// The approval sounds ask: the same note twice, then a step up that is left
// hanging (Eridian has Rocky's own call). 'done' climbs to a close instead.
export const SOUNDS: Sound[] = [
  {
    id: 'wood', label: 'Wood', room: 0.1,
    play: {
      approval: (ctx, out) => ([[0, 659.3], [0.12, 659.3], [0.3, 880]] as const).forEach(([at, pitch], i) => {
        knock(ctx, out, at, 0.22)
        note(ctx, out, at, pitch, WOOD, { gain: 0.85, pan: (i - 1) * 0.2 })
      }),
      notification: (ctx, out) => {
        knock(ctx, out, 0, 0.25)
        note(ctx, out, 0, 587.3, WOOD)
        note(ctx, out, 0.09, 784, WOOD, { gain: 0.8 })
      },
      done: (ctx, out) => [523.3, 659.3, 784].forEach((pitch, i) => {
        knock(ctx, out, i * 0.095, 0.2)
        note(ctx, out, i * 0.095, pitch, WOOD, { gain: 0.85 + i * 0.08, pan: (i - 1) * 0.2 })
      }),
    },
  },
  {
    id: 'glass', label: 'Glass', room: 0.22,
    play: {
      approval: (ctx, out) => {
        note(ctx, out, 0, 1174.7, GLASS, { gain: 0.6 })
        note(ctx, out, 0.14, 1174.7, GLASS, { gain: 0.6 })
        note(ctx, out, 0.34, 1568, GLASS, { gain: 0.75 })
      },
      notification: (ctx, out) => note(ctx, out, 0, 1318.5, GLASS, { gain: 0.8 }),
      done: (ctx, out) => {
        note(ctx, out, 0, 880, GLASS, { gain: 0.8, pan: -0.2 })
        note(ctx, out, 0.13, 1318.5, GLASS, { gain: 0.75, pan: 0.2 })
      },
    },
  },
  {
    id: 'felt', label: 'Felt', room: 0.28,
    play: {
      approval: (ctx, out) => {
        note(ctx, out, 0, 440, FELT, { attack: 0.008, gain: 0.7 })
        note(ctx, out, 0.17, 440, FELT, { attack: 0.008, gain: 0.7 })
        note(ctx, out, 0.4, 587.3, FELT, { attack: 0.008, gain: 0.8 })
      },
      notification: (ctx, out) => {
        note(ctx, out, 0, 392, FELT, { attack: 0.008 })
        note(ctx, out, 0.015, 587.3, FELT, { attack: 0.008, gain: 0.5 })
      },
      done: (ctx, out) => {
        [261.6, 392, 493.9].forEach((pitch, i) =>
          note(ctx, out, i * 0.02, pitch, FELT, { attack: 0.009, gain: 0.6, pan: (i - 1) * 0.25 }))
        note(ctx, out, 0.24, 659.3, FELT, { attack: 0.008, gain: 0.65 })
      },
    },
  },
  {
    // Three quick notes for the three arms of the emblem, then its core.
    id: 'hex', label: 'Hex', room: 0.16,
    play: {
      approval: (ctx, out) => {
        note(ctx, out, 0, 987.8, CHIP, { gain: 0.65, pan: -0.3 })
        note(ctx, out, 0.1, 987.8, CHIP, { gain: 0.65, pan: 0.3 })
        note(ctx, out, 0.26, 1318.5, CORE, { gain: 0.6, attack: 0.004 })
      },
      notification: (ctx, out) => {
        note(ctx, out, 0, 987.8, CHIP, { gain: 0.7, pan: -0.2 })
        note(ctx, out, 0.07, 1480, CHIP, { gain: 0.7, pan: 0.2 })
      },
      done: (ctx, out) => {
        [740, 987.8, 1108.7].forEach((pitch, i) =>
          note(ctx, out, i * 0.07, pitch, CHIP, { gain: 0.6, pan: [-0.4, 0.4, 0][i] }))
        ;[493.9, 740, 1480].forEach((pitch, i) =>
          note(ctx, out, 0.24, pitch, CORE, { gain: [0.6, 0.45, 0.35][i], attack: 0.004 }))
      },
    },
  },
  {
    // Lands and bounces, like the app bar's icons when a project opens.
    id: 'drop', label: 'Drop', room: 0.08,
    play: {
      approval: (ctx, out) => {
        note(ctx, out, 0, 554.4, DROP, { glide: 0.5 })
        note(ctx, out, 0.13, 554.4, DROP, { glide: 0.5 })
        note(ctx, out, 0.32, 740, DROP, { glide: 0.35 })
      },
      notification: (ctx, out) => {
        note(ctx, out, 0, 620, DROP, { glide: 0.5 })
        note(ctx, out, 0.11, 820, DROP, { glide: 0.6, gain: 0.45 })
      },
      done: (ctx, out) =>
        [[0, 440, 1], [0.1, 554.4, 0.95], [0.2, 659.3, 0.95], [0.3, 880, 1], [0.43, 880, 0.4], [0.51, 880, 0.18]]
          .forEach(([at, pitch, gain], i) =>
            note(ctx, out, at, pitch, DROP, { glide: 0.5, gain, pan: i < 4 ? (i - 1.5) * 0.15 : 0.2 })),
    },
  },
  {
    id: 'eridian', label: 'Eridian', room: 0.24,
    play: {
      approval: call,
      notification: (ctx, out) =>
        [293.7, 440, 554.4].forEach((pitch, i) => hum(ctx, out, 0, pitch, 0.42, 0.3, (i - 1) * 0.4)),
      done: oxygen,
    },
  },
]

export const soundById = (id: string | null) =>
  SOUNDS.find((sound) => sound.id === id) ?? SOUNDS.find((sound) => sound.id === DEFAULT_SOUND_ID)!

// Plays the sound into a buffer, at the same loudness as all others and
// without the silence after it.
async function record(sound: Sound, event: SoundEvent): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, RATE * MAX_SECONDS, RATE)
  const echo = ctx.createBuffer(2, RATE * 0.9, RATE)
  const next = noise(11)
  for (let channel = 0; channel < 2; channel++) {
    const data = echo.getChannelData(channel)
    let soft = 0
    for (let i = 0; i < data.length; i++) {
      soft += 0.35 * (next() - soft)
      data[i] = soft * Math.exp((-6.5 * i) / data.length)
    }
  }
  const mix = ctx.createGain()
  const convolver = ctx.createConvolver()
  const wet = ctx.createGain()
  convolver.buffer = echo
  wet.gain.value = sound.room
  mix.connect(ctx.destination)
  mix.connect(convolver).connect(wet).connect(ctx.destination)
  sound.play[event](ctx, mix)
  const full = await ctx.startRendering()

  const channels = [full.getChannelData(0), full.getChannelData(1)]
  // As loud as its loudest 50 ms; the peak must not clip.
  const span = Math.round(RATE * 0.05)
  let loudest = 0
  let peak = 0
  for (let start = 0; start + span < full.length; start += span >> 1) {
    let energy = 0
    for (let i = start; i < start + span; i++) {
      for (const data of channels) {
        energy += data[i] * data[i]
        peak = Math.max(peak, Math.abs(data[i]))
      }
    }
    loudest = Math.max(loudest, Math.sqrt(energy / span / 2))
  }
  const gain = Math.min(0.2 / loudest, 0.89 / peak)
  let end = 0
  for (const data of channels) {
    for (let i = 0; i < data.length; i++) {
      data[i] *= gain
      if (Math.abs(data[i]) > 0.004) end = Math.max(end, i)
    }
  }
  const length = Math.min(full.length, end + span)
  const trimmed = new AudioBuffer({ length, numberOfChannels: 2, sampleRate: RATE })
  channels.forEach((data, channel) => {
    const part = data.slice(0, length)
    for (let i = 0; i < span; i++) part[length - 1 - i] *= i / span
    trimmed.copyToChannel(part, channel)
  })
  return trimmed
}

const recordings = new Map<string, Promise<AudioBuffer>>()
let context: AudioContext | null = null
let playing: AudioBufferSourceNode | null = null
let latest = 0

// Plays one sound, cutting off the one before. `volume` is 0 to 100.
export async function playSound(soundId: string, event: SoundEvent, volume: number): Promise<void> {
  const turn = ++latest
  try {
    const sound = soundById(soundId)
    const key = `${sound.id}:${event}`
    let recording = recordings.get(key)
    if (!recording) {
      recording = record(sound, event)
      recordings.set(key, recording)
      recording.catch(() => recordings.delete(key))
    }
    const buffer = await recording
    if (turn !== latest) return
    context ??= new AudioContext()
    await context.resume()
    if (turn !== latest) return
    playing?.stop()
    const source = context.createBufferSource()
    const level = context.createGain()
    // Loudness is heard in steps, not straight: squared feels even.
    level.gain.value = (volume / 100) ** 2 * 1.6
    source.buffer = buffer
    source.connect(level).connect(context.destination)
    playing = source
    source.onended = () => {
      if (playing !== source) return
      playing = null
      // Or it would keep the audio device busy for nothing.
      if (turn === latest) void context?.suspend()
    }
    source.start()
  } catch {
    // No audio device, say: a sound is never worth an error.
  }
}
