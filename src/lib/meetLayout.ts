// Tile geometry for the Meet (VIDE-180). Every tile is a 26px title bar over a
// 16:10 area showing a 1280x800 page, inside a 2px border on each side.

export const PAGE_W = 1280
export const PAGE_H = 800
export const BAR_H = 26
export const BORDER = 4 // 2px each side
export const GAP = 10
// Room the jump bar takes at the bottom of the One page view.
export const JUMP_H = 44
export const MAX_TILES = 6

export type MeetMode = 'grid' | 'single' | 'pin'

export interface Rect { x: number; y: number; w: number; h: number }

// A tile's outer size for a page area `w` wide.
function tileSize(w: number): { w: number; h: number } {
  return { w: w + BORDER, h: Math.round((w * PAGE_H) / PAGE_W) + BAR_H + BORDER }
}

// Biggest page width that fits one tile in a W x H box.
function fitWidth(W: number, H: number): number {
  return Math.max(0, Math.floor(Math.min(W - BORDER, ((H - BAR_H - BORDER) * PAGE_W) / PAGE_H)))
}

// Biggest equal tiles for k pages in a W x H box; a partial last row is centred.
export function gridRects(k: number, W: number, H: number): Rect[] {
  if (k <= 0) return []
  let best = { w: -1, cols: 1, rows: k }
  for (let cols = 1; cols <= k; cols++) {
    const rows = Math.ceil(k / cols)
    const w = Math.floor(
      Math.min((W - GAP * (cols - 1)) / cols - BORDER, (((H - GAP * (rows - 1)) / rows - BAR_H - BORDER) * PAGE_W) / PAGE_H),
    )
    if (w > best.w) best = { w, cols, rows }
  }
  const t = tileSize(Math.max(0, best.w))
  const totalH = best.rows * t.h + (best.rows - 1) * GAP
  const out: Rect[] = []
  for (let i = 0; i < k; i++) {
    const r = Math.floor(i / best.cols)
    const inRow = Math.min(best.cols, k - r * best.cols)
    const c = i - r * best.cols
    const rowW = inRow * t.w + (inRow - 1) * GAP
    out.push({ x: (W - rowW) / 2 + c * (t.w + GAP), y: (H - totalH) / 2 + r * (t.h + GAP), w: t.w, h: t.h })
  }
  return out
}

// One tile, as big as fits, centred in the box at (x0, y0).
export function fitOne(W: number, H: number, x0 = 0, y0 = 0): Rect {
  const t = tileSize(fitWidth(W, H))
  return { x: x0 + (W - t.w) / 2, y: y0 + (H - t.h) / 2, w: t.w, h: t.h }
}

// One tile per page: the current one fitted above the jump bar, null for the rest.
export function singleRects(k: number, current: number, W: number, H: number): (Rect | null)[] {
  return Array.from({ length: k }, (_, i) => (i === current ? fitOne(W, H - JUMP_H) : null))
}

// The current page large on the left, the others stacked in a right column.
export function pinRects(k: number, current: number, W: number, H: number): Rect[] {
  const stripW = Math.max(110, Math.min(240, W * 0.2))
  const others = k - 1
  const sh = (H - GAP * (others - 1)) / others
  const sw = Math.max(0, Math.floor(Math.min(stripW - BORDER, ((sh - BAR_H - BORDER) * PAGE_W) / PAGE_H)))
  const t = tileSize(sw)
  const totalH = others * t.h + (others - 1) * GAP
  let n = 0
  return Array.from({ length: k }, (_, i) => {
    if (i === current) return fitOne(W - stripW - GAP, H)
    const r = { x: W - t.w, y: (H - totalH) / 2 + n * (t.h + GAP), w: t.w, h: t.h }
    n++
    return r
  })
}

// Where each of k tiles goes in a W x H box (null: not shown). One page alone
// is just a grid of one, and Pin needs a second page to be different.
export function layoutTiles(mode: MeetMode, k: number, current: number, W: number, H: number): (Rect | null)[] {
  if (k <= 0) return []
  if (mode === 'grid' || k === 1) return gridRects(k, W, H)
  return mode === 'single' ? singleRects(k, current, W, H) : pinRects(k, current, W, H)
}

// The scale from page pixels to a tile's page area.
export function pageScale(tileW: number): number {
  return (tileW - BORDER) / PAGE_W
}
