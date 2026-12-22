import { escapeHtml, pageShell, type DesignSystemRef } from './base'
import { renderChart, sparkline, type ChartInput } from './charts'

export interface DashboardContent {
  subtitle?: string
  stats?: Array<{ label: string; value: string | number; delta?: string | number; trend?: number[] }>
  charts?: Array<ChartInput & { title: string }>
  tables?: Array<{ title: string; columns: string[]; rows: Array<Array<string | number>> }>
}

const CSS = `
.dash-head{margin-bottom:24px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:20px}
.stat{display:flex;flex-direction:column;gap:2px;min-width:0}
.stat .label{color:var(--muted);font-size:.85rem}
.stat .value{font-size:1.8rem;font-weight:650;letter-spacing:-.02em;line-height:1.2}
.stat .delta{font-size:.85rem;font-weight:600;color:var(--muted)}
.stat .delta.up{color:var(--good)}.stat .delta.down{color:var(--bad)}
.stat .spark{width:100%;height:28px;margin-top:6px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:16px;margin-bottom:16px}
.panel h2{font-size:1rem;margin:0 0 12px;font-weight:600}
.panel .table-wrap{margin:0}
.panel.wide{grid-column:1/-1}
@media print{body{background:#fff}.card{break-inside:avoid}}
`

function isNumberArray(v: unknown): v is number[] {
  return Array.isArray(v) && v.every((n) => typeof n === 'number' && Number.isFinite(n))
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function validateDashboard(content: unknown): DashboardContent {
  if (!isObj(content)) throw new Error('content must be an object with stats, charts and/or tables')
  const out: DashboardContent = {}
  if (content.subtitle !== undefined) {
    if (typeof content.subtitle !== 'string') throw new Error('content.subtitle must be a string')
    out.subtitle = content.subtitle
  }
  if (content.stats !== undefined) {
    if (!Array.isArray(content.stats)) throw new Error('content.stats must be an array')
    out.stats = content.stats.map((s, i) => {
      if (!isObj(s) || typeof s.label !== 'string' || !(typeof s.value === 'string' || typeof s.value === 'number')) {
        throw new Error(`content.stats[${i}] needs a label (string) and a value (string or number)`)
      }
      if (s.delta !== undefined && typeof s.delta !== 'string' && typeof s.delta !== 'number') throw new Error(`content.stats[${i}].delta must be a string or number`)
      if (s.trend !== undefined && !isNumberArray(s.trend)) throw new Error(`content.stats[${i}].trend must be an array of numbers`)
      return { label: s.label, value: s.value, delta: s.delta as string | number | undefined, trend: s.trend as number[] | undefined }
    })
  }
  if (content.charts !== undefined) {
    if (!Array.isArray(content.charts)) throw new Error('content.charts must be an array')
    out.charts = content.charts.map((c, i) => {
      if (!isObj(c) || typeof c.title !== 'string') throw new Error(`content.charts[${i}].title is required`)
      if (c.type !== 'line' && c.type !== 'bar' && c.type !== 'area' && c.type !== 'donut') throw new Error(`content.charts[${i}].type must be line, bar, area or donut`)
      if (!Array.isArray(c.labels) || !c.labels.length || !c.labels.every((l) => typeof l === 'string' || typeof l === 'number')) {
        throw new Error(`content.charts[${i}].labels must be a non-empty array of strings`)
      }
      if (!Array.isArray(c.series) || !c.series.length) throw new Error(`content.charts[${i}].series must be a non-empty array`)
      const labels = c.labels.map(String)
      const series = c.series.map((s, j) => {
        if (!isObj(s) || typeof s.name !== 'string' || !isNumberArray(s.values) || s.values.length === 0) {
          throw new Error(`content.charts[${i}].series[${j}] needs a name and a non-empty values array of numbers`)
        }
        if (s.values.length !== labels.length) throw new Error(`content.charts[${i}].series[${j}].values has ${s.values.length} numbers but there are ${labels.length} labels`)
        return { name: s.name, values: s.values }
      })
      return { title: c.title, type: c.type, labels, series: c.type === 'donut' ? series.slice(0, 1) : series }
    })
  }
  if (content.tables !== undefined) {
    if (!Array.isArray(content.tables)) throw new Error('content.tables must be an array')
    out.tables = content.tables.map((t, i) => {
      if (!isObj(t) || typeof t.title !== 'string') throw new Error(`content.tables[${i}].title is required`)
      if (!Array.isArray(t.columns) || !t.columns.every((c) => typeof c === 'string')) throw new Error(`content.tables[${i}].columns must be an array of strings`)
      if (!Array.isArray(t.rows) || !t.rows.every((r) => Array.isArray(r) && r.every((v) => typeof v === 'string' || typeof v === 'number'))) {
        throw new Error(`content.tables[${i}].rows must be an array of arrays of strings or numbers`)
      }
      return { title: t.title, columns: t.columns as string[], rows: t.rows as Array<Array<string | number>> }
    })
  }
  if (!out.stats?.length && !out.charts?.length && !out.tables?.length) throw new Error('A dashboard needs at least one of stats, charts or tables')
  return out
}

function deltaClass(delta: string | number): string {
  const s = String(delta).trim()
  if (s.startsWith('-') || s.startsWith('−')) return 'down'
  if (s.startsWith('+') || (typeof delta === 'number' && delta > 0)) return 'up'
  return ''
}

export function buildDashboard(title: string, content: DashboardContent, ds?: DesignSystemRef | null): string {
  const parts: string[] = [
    `<header class="dash-head"><h1 class="title">${escapeHtml(title)}</h1>${content.subtitle ? `<p class="subtitle">${escapeHtml(content.subtitle)}</p>` : ''}</header>`,
  ]
  if (content.stats?.length) {
    parts.push(
      `<section class="stats" aria-label="Key figures">${content.stats
        .map((s) => {
          const delta = s.delta !== undefined ? String(s.delta) : ''
          const cls = s.delta !== undefined ? deltaClass(s.delta) : ''
          const shown = typeof s.delta === 'number' && s.delta > 0 ? `+${delta}` : delta
          return `<div class="card stat"><span class="label">${escapeHtml(s.label)}</span><span class="value">${escapeHtml(String(s.value))}</span>${
            delta ? `<span class="delta ${cls}">${escapeHtml(cls === 'up' ? '▲ ' : cls === 'down' ? '▼ ' : '')}${escapeHtml(shown)}</span>` : ''
          }${s.trend ? sparkline(s.trend) : ''}</div>`
        })
        .join('')}</section>`
    )
  }
  if (content.charts?.length) {
    parts.push(`<section class="grid">${content.charts.map((c) => `<div class="card panel"><h2>${escapeHtml(c.title)}</h2>${renderChart(c)}</div>`).join('')}</section>`)
  }
  if (content.tables?.length) {
    parts.push(
      `<section class="grid">${content.tables
        .map(
          (t) =>
            `<div class="card panel wide"><h2>${escapeHtml(t.title)}</h2><div class="table-wrap"><table><thead><tr>${t.columns
              .map((c) => `<th>${escapeHtml(c)}</th>`)
              .join('')}</tr></thead><tbody>${t.rows.map((r) => `<tr>${r.map((v) => `<td>${escapeHtml(String(v))}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`
        )
        .join('')}</section>`
    )
  }
  return pageShell({ title, css: CSS, body: `<div class="page">${parts.join('\n')}</div>`, ds })
}
