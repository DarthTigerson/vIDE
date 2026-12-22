import { describe, it, expect } from 'vitest'
import { FrameGate, IDLE_FPS, MAX_WATCH_FPS } from '../meetFrames'

describe('FrameGate', () => {
  it('sends nothing until watched, and idles the page', () => {
    const gate = new FrameGate()
    expect(gate.shouldSend(0)).toBe(false)
    expect(gate.paintFps).toBe(IDLE_FPS)
  })

  it('sends at most fps frames per second', () => {
    const gate = new FrameGate()
    gate.watch(10)
    expect(gate.paintFps).toBe(10)
    const sent = []
    for (let t = 0; t < 1000; t += 5) if (gate.shouldSend(t)) sent.push(t)
    expect(sent.length).toBe(10)
    expect(sent[0]).toBe(0)
  })

  it('sends the first frame at once when it starts being watched again', () => {
    const gate = new FrameGate()
    gate.watch(1)
    expect(gate.shouldSend(100)).toBe(true)
    expect(gate.shouldSend(150)).toBe(false)
    gate.unwatch()
    expect(gate.shouldSend(5000)).toBe(false)
    gate.watch(1)
    expect(gate.shouldSend(5001)).toBe(true)
  })

  it('clamps the rate', () => {
    const gate = new FrameGate()
    gate.watch(500)
    expect(gate.paintFps).toBe(MAX_WATCH_FPS)
    gate.watch(0)
    expect(gate.paintFps).toBe(1)
    gate.watch(NaN)
    expect(gate.paintFps).toBe(IDLE_FPS)
  })
})

describe('FrameGate.msUntilNext', () => {
  it('is 0 before anything was sent and counts down after a send', () => {
    const gate = new FrameGate()
    gate.watch(10)
    expect(gate.msUntilNext(0)).toBe(0)
    expect(gate.shouldSend(1000)).toBe(true)
    expect(gate.msUntilNext(1000)).toBe(99)
    expect(gate.msUntilNext(1050)).toBe(49)
    expect(gate.msUntilNext(1200)).toBe(0)
  })
})
