import { escapeHtml } from './base'

// Server-side SVG charts: line, area, bar and donut, plus sparklines. Plain
// strings, no scripts; tooltips are <title> elements.

export interface ChartSeries {
  name: string
  values: number[]
}

export interface ChartInput {
  type: 'line' | 'bar' | 'area' | 'donut'
  labels: string[]
  series: ChartSeries[]
}

const W = 640
const H = 280
const PAD = { top: 12, right: 16, bottom: 30, left: 48 }

export function seriesColor(i: number): string {
  return `var(--c${(i % 6) + 1})`
}

export function formatNumber(n: number): string {
  const abs = Math.abs(n)
  if (abs >= 1e9) return `${trim(n / 1e9)}B`
  if (abs >= 1e6) return `${trim(n / 1e6)}M`
  if (abs >= 1e4) return `${trim(n / 1e3)}k`
  return trim(n)
}

function trim(n: number): string {
  return String(Math.round(n * 100) / 100)
}

// Round tick values spanning [min, max], zero included for bars and areas.
export function niceTicks(min: number, max: number, target = 5): number[] {
  if (min === max) {
    if (max === 0) return [0, 1]
    min = Math.min(min, 0)
    max = Math.max(max, 0)
  }
  const span = max - min
  const rough = span / target
  const pow = 10 ** Math.floor(Math.log10(rough))
  const frac = rough / pow
  const step = (frac < 1.5 ? 1 : frac < 3 ? 2 : frac < 7 ? 5 : 10) * pow
  const start = Math.floor(min / step) * step
  const end = Math.ceil(max / step) * step
  const ticks: number[] = []
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Math.round(v / step) * step)
  return ticks
}

function pt(n: number): string {
  return String(Math.round(n * 10) / 10)
}

export function renderLegend(input: ChartInput): string {
  const items = input.type === 'donut' ? input.labels.map((l, i) => [l, i] as const) : input.series.map((s, i) => [s.name, i] as const)
  if (items.length < 2 && input.type !== 'donut') return ''
  return `<div class="legend">${items.map(([name, i]) => `<span><i style="background:${seriesColor(i)}"></i>${escapeHtml(name)}</span>`).join('')}</div>`
}

export function renderChart(input: ChartInput): string {
  const svg = input.type === 'donut' ? donut(input) : cartesian(input)
  return svg + renderLegend(input)
}

function cartesian(input: ChartInput): string {
  const { type, labels, series } = input
  const all = series.flatMap((s) => s.values)
  const zeroBased = type !== 'line'
  let lo = Math.min(...all)
  let hi = Math.max(...all)
  if (zeroBased) {
    lo = Math.min(lo, 0)
    hi = Math.max(hi, 0)
  }
  const ticks = niceTicks(lo, hi)
  const min = ticks[0]
  const max = ticks[ticks.length - 1]
  const plotW = W - PAD.left - PAD.right
  const plotH = H - PAD.top - PAD.bottom
  const y = (v: number): number => PAD.top + plotH - ((v - min) / (max - min || 1)) * plotH
  const n = labels.length
  const bandW = plotW / Math.max(n, 1)
  const x = (i: number): number => (type === 'bar' ? PAD.left + bandW * (i + 0.5) : PAD.left + (n > 1 ? (plotW * i) / (n - 1) : plotW / 2))

  const out: string[] = []
  for (const t of ticks) {
    out.push(`<line x1="${PAD.left}" x2="${W - PAD.right}" y1="${pt(y(t))}" y2="${pt(y(t))}" stroke="var(--border)" stroke-width="1"/>`)
    out.push(`<text x="${PAD.left - 8}" y="${pt(y(t) + 4)}" text-anchor="end" font-size="11" fill="var(--muted)">${formatNumber(t)}</text>`)
  }
  // Show at most ~8 x labels.
  const every = Math.max(1, Math.ceil(n / 8))
  labels.forEach((label, i) => {
    if (i % every === 0) out.push(`<text x="${pt(x(i))}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--muted)">${escapeHtml(label)}</text>`)
  })

  if (type === 'bar') {
    const group = bandW * 0.7
    const barW = group / series.length
    series.forEach((s, si) => {
      s.values.forEach((v, i) => {
        const x0 = PAD.left + bandW * i + (bandW - group) / 2 + barW * si
        const top = y(Math.max(v, 0))
        const height = Math.abs(y(v) - y(0))
        out.push(
          `<rect x="${pt(x0)}" y="${pt(top)}" width="${pt(Math.max(barW - 2, 1))}" height="${pt(Math.max(height, 1))}" rx="3" fill="${seriesColor(si)}"><title>${escapeHtml(`${s.name}, ${labels[i]}: ${formatNumber(v)}`)}</title></rect>`
        )
      })
    })
  } else {
    series.forEach((s, si) => {
      const color = seriesColor(si)
      const points = s.values.map((v, i) => `${pt(x(i))},${pt(y(v))}`)
      if (type === 'area') {
        const base = pt(y(Math.max(min, 0)))
        out.push(`<polygon points="${pt(x(0))},${base} ${points.join(' ')} ${pt(x(n - 1))},${base}" fill="${color}" fill-opacity="0.16"/>`)
      }
      out.push(`<polyline points="${points.join(' ')}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`)
      s.values.forEach((v, i) => {
        out.push(
          `<circle cx="${pt(x(i))}" cy="${pt(y(v))}" r="${n > 30 ? 2.5 : 4}" fill="var(--surface)" stroke="${color}" stroke-width="2"><title>${escapeHtml(`${s.name}, ${labels[i]}: ${formatNumber(v)}`)}</title></circle>`
        )
      })
    })
  }
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(series.map((s) => s.name).join(', '))} chart" width="100%" style="display:block;height:auto">${out.join('')}</svg>`
}

function donut(input: ChartInput): string {
  const values = (input.series[0]?.values ?? []).map((v) => Math.max(v, 0))
  const total = values.reduce((a, b) => a + b, 0)
  const r = 70
  const c = 2 * Math.PI * r
  let offset = 0
  const out: string[] = [`<circle cx="100" cy="100" r="${r}" fill="none" stroke="var(--border)" stroke-width="28"/>`]
  values.forEach((v, i) => {
    if (!total || !v) return
    const len = (v / total) * c
    const label = input.labels[i] ?? ''
    out.push(
      `<circle cx="100" cy="100" r="${r}" fill="none" stroke="${seriesColor(i)}" stroke-width="28" stroke-dasharray="${pt(len)} ${pt(c - len)}" stroke-dashoffset="${pt(-offset)}" transform="rotate(-90 100 100)"><title>${escapeHtml(`${label}: ${formatNumber(v)} (${Math.round((v / total) * 100)}%)`)}</title></circle>`
    )
    offset += len
  })
  out.push(`<text x="100" y="106" text-anchor="middle" font-size="20" font-weight="600" fill="var(--text)">${formatNumber(total)}</text>`)
  return `<svg viewBox="0 0 200 200" role="img" aria-label="${escapeHtml(input.series[0]?.name ?? 'Donut chart')}" style="display:block;margin:0 auto;width:min(100%,260px);height:auto">${out.join('')}</svg>`
}

export function sparkline(values: number[]): string {
  if (values.length < 2) return ''
  const w = 100
  const h = 28
  const min = Math.min(...values)
  const max = Math.max(...values)
  const pts = values.map((v, i) => `${pt((i / (values.length - 1)) * w)},${pt(h - 3 - ((v - min) / (max - min || 1)) * (h - 6))}`)
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts.join(' ')}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`
}
