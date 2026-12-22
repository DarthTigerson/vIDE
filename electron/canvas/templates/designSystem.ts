import { escapeHtml, pageShell, designSystemOverrides } from './base'

export interface DesignSystemContent {
  colors: Record<string, string>
  typography?: { fontFamily?: string; scale?: Record<string, string> }
  spacing?: Record<string, string>
  radii?: Record<string, string>
  components?: string
}

const NAME = /^[A-Za-z0-9_-]{1,40}$/
// A CSS value that cannot break out of a declaration or a <style> element.
const VALUE = /^[^;{}<>\\@]{1,200}$/

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function tokenMap(group: string, raw: unknown, required = false): Record<string, string> | undefined {
  if (raw === undefined) {
    if (required) throw new Error(`content.${group} is required`)
    return undefined
  }
  if (!isObj(raw)) throw new Error(`content.${group} must be an object of name: value`)
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(raw)) {
    if (!NAME.test(name)) throw new Error(`content.${group}: "${name}" is not a valid token name (letters, digits, - and _)`)
    if (typeof value !== 'string' && typeof value !== 'number') throw new Error(`content.${group}.${name} must be a string`)
    const v = String(value).trim()
    if (!VALUE.test(v) || /url\s*\(|expression\s*\(|\/\*|<\/?style/i.test(v)) throw new Error(`content.${group}.${name}: "${v}" is not a plain CSS value`)
    out[name] = v
  }
  if (required && !Object.keys(out).length) throw new Error(`content.${group} needs at least one entry`)
  return out
}

export function validateDesignSystem(content: unknown): DesignSystemContent {
  if (!isObj(content)) throw new Error('content must be an object with at least {"colors": {"primary": "#2f6fed"}}')
  const colors = tokenMap('colors', content.colors, true)!
  let typography: DesignSystemContent['typography']
  if (content.typography !== undefined) {
    if (!isObj(content.typography)) throw new Error('content.typography must be an object')
    typography = {}
    if (content.typography.fontFamily !== undefined) {
      const f = tokenMap('typography', { fontFamily: content.typography.fontFamily })
      typography.fontFamily = f!.fontFamily
    }
    typography.scale = tokenMap('typography.scale', content.typography.scale)
  }
  if (content.components !== undefined && typeof content.components !== 'string') throw new Error('content.components must be an HTML string')
  return {
    colors,
    typography,
    spacing: tokenMap('spacing', content.spacing),
    radii: tokenMap('radii', content.radii),
    components: content.components as string | undefined,
  }
}

export function tokensCss(c: DesignSystemContent): string {
  const lines: string[] = []
  for (const [k, v] of Object.entries(c.colors)) lines.push(`  --ds-color-${k}: ${v};`)
  if (c.typography?.fontFamily) lines.push(`  --ds-font-family: ${c.typography.fontFamily};`)
  for (const [k, v] of Object.entries(c.typography?.scale ?? {})) lines.push(`  --ds-type-${k}: ${v};`)
  for (const [k, v] of Object.entries(c.spacing ?? {})) lines.push(`  --ds-space-${k}: ${v};`)
  for (const [k, v] of Object.entries(c.radii ?? {})) lines.push(`  --ds-radius-${k}: ${v};`)
  return `/* vIDE Canvas design system tokens */\n:root {\n${lines.join('\n')}\n}\n`
}

export function tokensJson(c: DesignSystemContent): string {
  return JSON.stringify({ colors: c.colors, typography: c.typography ?? {}, spacing: c.spacing ?? {}, radii: c.radii ?? {} }, null, 2) + '\n'
}

const CSS = `
section.ds{margin:40px 0}
section.ds>h2{font-size:1.25rem;margin:0 0 4px}
section.ds>p.note{color:var(--muted);margin:0 0 16px;font-size:.9rem}
.swatches{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}
.swatch{padding:0;overflow:hidden}
.swatch .chip{height:72px;border-bottom:1px solid var(--border)}
.swatch .meta{padding:8px 12px;font-size:.85rem}
.swatch .meta b{display:block}
.swatch .meta code{font-size:.78rem;background:none;padding:0;color:var(--muted)}
.type-row{display:flex;align-items:baseline;gap:16px;padding:10px 0;border-bottom:1px solid var(--border)}
.type-row .tag{flex:0 0 120px;color:var(--muted);font-size:.8rem;font-family:var(--mono)}
.type-row .sample{min-width:0;line-height:1.2}
.space-row{display:flex;align-items:center;gap:16px;margin:8px 0}
.space-row .tag{flex:0 0 140px;color:var(--muted);font-size:.8rem;font-family:var(--mono)}
.space-row .bar{height:16px;background:var(--accent);border-radius:3px;max-width:100%}
.radii{display:flex;flex-wrap:wrap;gap:16px}
.radius-box{width:96px;height:72px;background:var(--accent-soft);border:2px solid var(--accent)}
.radius-item{font-size:.8rem;color:var(--muted);font-family:var(--mono)}
.preview{display:flex;flex-direction:column;gap:16px}
.demo-row{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.btn{font:inherit;border:1px solid transparent;border-radius:var(--radius);padding:8px 16px;cursor:pointer;background:var(--accent);color:var(--bg)}
.btn.secondary{background:transparent;color:var(--accent);border-color:var(--accent)}
.badge{display:inline-block;padding:2px 10px;border-radius:999px;background:var(--accent-soft);color:var(--accent);font-size:.8rem;font-weight:600}
.field{font:inherit;padding:8px 12px;border-radius:var(--radius);border:1px solid var(--border);background:var(--surface);color:var(--text);min-width:0;width:min(100%,260px)}
`

function section(title: string, note: string, inner: string): string {
  return `<section class="ds"><h2>${escapeHtml(title)}</h2>${note ? `<p class="note">${escapeHtml(note)}</p>` : ''}${inner}</section>`
}

export function buildDesignSystem(title: string, c: DesignSystemContent): string {
  const sections: string[] = []
  sections.push(
    section(
      'Colors',
      `${Object.keys(c.colors).length} tokens, as --ds-color-<name>`,
      `<div class="swatches">${Object.entries(c.colors)
        .map(
          ([k, v]) =>
            `<div class="card swatch"><div class="chip" style="background:var(--ds-color-${k})"></div><div class="meta"><b>${escapeHtml(k)}</b><code>${escapeHtml(v)}</code></div></div>`
        )
        .join('')}</div>`
    )
  )
  const scale = c.typography?.scale
  if (c.typography?.fontFamily || scale) {
    const rows = Object.entries(scale ?? {})
      .map(
        ([k, v]) =>
          `<div class="type-row"><span class="tag">${escapeHtml(k)} · ${escapeHtml(v)}</span><span class="sample" style="font-size:var(--ds-type-${k})">The quick brown fox jumps over the lazy dog</span></div>`
      )
      .join('')
    sections.push(
      section(
        'Typography',
        c.typography?.fontFamily ? `Font family: ${c.typography.fontFamily}` : '',
        `<div style="${c.typography?.fontFamily ? 'font-family:var(--ds-font-family)' : ''}">${rows}</div>`
      )
    )
  }
  if (c.spacing && Object.keys(c.spacing).length) {
    sections.push(
      section(
        'Spacing',
        'as --ds-space-<name>',
        Object.entries(c.spacing)
          .map(([k, v]) => `<div class="space-row"><span class="tag">${escapeHtml(k)} · ${escapeHtml(v)}</span><span class="bar" style="width:var(--ds-space-${k})"></span></div>`)
          .join('')
      )
    )
  }
  if (c.radii && Object.keys(c.radii).length) {
    sections.push(
      section(
        'Radii',
        'as --ds-radius-<name>',
        `<div class="radii">${Object.entries(c.radii)
          .map(([k, v]) => `<div><div class="radius-box" style="border-radius:var(--ds-radius-${k})"></div><div class="radius-item">${escapeHtml(k)} · ${escapeHtml(v)}</div></div>`)
          .join('')}</div>`
      )
    )
  }
  const demo = `<div class="card"><div class="demo-row"><button class="btn">Primary</button><button class="btn secondary">Secondary</button><span class="badge">Badge</span></div><div class="demo-row" style="margin-top:12px"><input class="field" placeholder="Text field" aria-label="Text field"></div><p style="margin:12px 0 0">Body text with a <a href="#">link</a>, and <span style="color:var(--muted)">muted text</span>.</p></div>`
  sections.push(section('Components', 'built from the tokens above', `<div class="preview">${demo}${c.components ? `<div class="card">${c.components}</div>` : ''}</div>`))

  const colorNames = Object.keys(c.colors)
  const overrides = designSystemOverrides({
    id: '',
    colors: colorNames,
    fontFamily: !!c.typography?.fontFamily,
    radiusNames: Object.keys(c.radii ?? {}),
  })
  const body = `<div class="page"><header><h1 class="title">${escapeHtml(title)}</h1><p class="subtitle">Design system</p></header>${sections.join('')}</div>`
  return pageShell({ title, css: `${tokensCss(c).replace(/\/\*.*?\*\/\n/, '')}${overrides}${CSS}`, body })
}
