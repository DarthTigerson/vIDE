import { describe, it, expect } from 'vitest'
import { BAR_H, BORDER, GAP, JUMP_H, PAGE_H, PAGE_W, fitOne, gridRects, layoutTiles, pageScale, pinRects, singleRects } from '../meetLayout'
import type { Rect } from '../meetLayout'

const W = 1200
const H = 700

function inside(r: Rect) {
  expect(r.x).toBeGreaterThanOrEqual(-0.5)
  expect(r.y).toBeGreaterThanOrEqual(-0.5)
  expect(r.x + r.w).toBeLessThanOrEqual(W + 0.5)
  expect(r.y + r.h).toBeLessThanOrEqual(H + 0.5)
}

function overlap(a: Rect, b: Rect) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

describe('gridRects', () => {
  it.each([1, 2, 3, 4, 5, 6])('lays out %i equal 16:10 tiles inside the box without overlap', (k) => {
    const rects = gridRects(k, W, H)
    expect(rects).toHaveLength(k)
    for (const r of rects) {
      inside(r)
      expect(r.w).toBe(rects[0].w)
      expect(r.h).toBe(rects[0].h)
      // the page area is 16:10 (the height is rounded to a pixel)
      expect(Math.abs((r.w - BORDER) * (PAGE_H / PAGE_W) - (r.h - BAR_H - BORDER))).toBeLessThanOrEqual(0.5)
    }
    for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) expect(overlap(rects[i], rects[j])).toBe(false)
  })

  it('puts 3 as two on top and one centred below', () => {
    const [a, b, c] = gridRects(3, 800, 800)
    expect(a.y).toBe(b.y)
    expect(c.y).toBeGreaterThan(a.y)
    expect(a.x).toBeLessThan(b.x)
    expect(c.x + c.w / 2).toBeCloseTo(400)
  })

  it('has nothing to lay out for no tiles', () => {
    expect(gridRects(0, W, H)).toEqual([])
  })

  it('fills as much as the box allows (a wide box puts four in a row)', () => {
    const rects = gridRects(4, 3000, 400)
    expect(new Set(rects.map((r) => r.y)).size).toBe(1)
  })
})

describe('fitOne', () => {
  it('centres the biggest tile that fits', () => {
    const r = fitOne(1000, 500)
    inside({ ...r, x: r.x, y: r.y })
    expect(r.h).toBeLessThanOrEqual(500)
    expect(r.x + r.w / 2).toBeCloseTo(500)
    expect(r.y + r.h / 2).toBeCloseTo(250)
  })
})

describe('single', () => {
  it('shows only the current tile, above the jump bar', () => {
    const rects = singleRects(4, 2, W, H)
    expect(rects.map((r) => r !== null)).toEqual([false, false, true, false])
    const r = rects[2]!
    inside(r)
    expect(r.y + r.h).toBeLessThanOrEqual(H - JUMP_H + 0.5)
  })
})

describe('pin', () => {
  it('puts the pinned tile big on the left and the rest in a column on the right', () => {
    const rects = pinRects(4, 1, W, H)
    const big = rects[1]
    const others = rects.filter((_, i) => i !== 1)
    for (const r of rects) inside(r)
    for (const r of others) {
      expect(r.w).toBeLessThan(big.w)
      expect(r.x).toBeGreaterThanOrEqual(big.x + big.w)
      expect(r.w).toBe(others[0].w)
    }
    expect(others.map((r) => r.y)).toEqual([...others.map((r) => r.y)].sort((a, b) => a - b))
    expect(others[1].y - (others[0].y + others[0].h)).toBeCloseTo(GAP)
  })
})

describe('layoutTiles', () => {
  it('is a grid for grid mode and for a single page whatever the mode', () => {
    expect(layoutTiles('grid', 3, 0, W, H)).toEqual(gridRects(3, W, H))
    expect(layoutTiles('pin', 1, 0, W, H)).toEqual(gridRects(1, W, H))
    expect(layoutTiles('single', 1, 0, W, H)).toEqual(gridRects(1, W, H))
  })
  it('dispatches single and pin', () => {
    expect(layoutTiles('single', 3, 1, W, H)).toEqual(singleRects(3, 1, W, H))
    expect(layoutTiles('pin', 3, 1, W, H)).toEqual(pinRects(3, 1, W, H))
  })
})

describe('pageScale', () => {
  it('scales the page into the tile', () => {
    expect(pageScale(PAGE_W + BORDER)).toBe(1)
    expect(pageScale(640 + BORDER)).toBe(0.5)
  })
})
