import { escapeHtml } from './markdown'

export { escapeHtml }

// Shared look of the generated pages (document, dashboard, design system):
// CSS variables with light and dark values, 16px gutters, nothing wider than
// the phone.

export const BASE_CSS = `
:root{color-scheme:light dark;--bg:#fafaf8;--surface:#ffffff;--text:#1d1d1f;--muted:#6b6b72;--border:#e4e4e0;--accent:#2f6fed;--accent-soft:#e8effd;--code-bg:#f2f2ee;--good:#1f8a5b;--bad:#c93a4b;
--c1:#2f6fed;--c2:#e0813a;--c3:#1f9d7a;--c4:#a05bd6;--c5:#d6475c;--c6:#7b8190;--radius:12px;--font:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
@media (prefers-color-scheme:dark){:root{--bg:#141416;--surface:#1c1c1f;--text:#ececee;--muted:#9a9aa3;--border:#2c2c31;--accent:#6c9bff;--accent-soft:#1f2a44;--code-bg:#242428;--good:#4cc38a;--bad:#ff7a88;
--c1:#6c9bff;--c2:#f0a060;--c3:#4cc9a0;--c4:#c08af0;--c5:#ff7a8c;--c6:#9aa1b0}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font-family:var(--font);line-height:1.6;overflow-wrap:anywhere}
.page{max-width:1120px;margin:0 auto;padding:32px 16px 64px}
a{color:var(--accent)}
img,svg{max-width:100%}
code,pre{font-family:var(--mono);font-size:.9em}
code{background:var(--code-bg);padding:.1em .35em;border-radius:5px}
pre{background:var(--code-bg);padding:14px 16px;border-radius:var(--radius);overflow-x:auto;line-height:1.5}
pre code{background:none;padding:0}
.subtitle{color:var(--muted);margin:.25rem 0 0}
h1.title{font-size:clamp(1.7rem,4vw,2.4rem);line-height:1.2;margin:0;letter-spacing:-.02em}
.table-wrap{overflow-x:auto;margin:1.2em 0}
table{border-collapse:collapse;width:100%;font-size:.95em}
th,td{text-align:left;padding:8px 12px;border-bottom:1px solid var(--border);vertical-align:top}
th{font-weight:600;color:var(--muted);font-size:.85em;text-transform:uppercase;letter-spacing:.04em}
.card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:16px}
.legend{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:.85rem;color:var(--muted);margin:8px 0 0}
.legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;vertical-align:baseline}
`

// Variable names a generated page uses, and the design-system colour names
// (lowercase) that may fill them.
const MAPPING: Array<[string, string[]]> = [
  ['--bg', ['background', 'bg', 'canvas', 'page', 'paper', 'base']],
  ['--surface', ['surface', 'card', 'panel', 'elevated', 'background-alt']],
  ['--text', ['text', 'foreground', 'fg', 'ink', 'on-background', 'body', 'text-primary']],
  ['--muted', ['muted', 'text-muted', 'text-secondary', 'subtle', 'secondary-text', 'gray', 'grey']],
  ['--border', ['border', 'line', 'divider', 'outline', 'stroke']],
  ['--accent', ['primary', 'accent', 'brand', 'main']],
  ['--good', ['success', 'positive', 'good', 'green']],
  ['--bad', ['danger', 'error', 'negative', 'bad', 'red']],
  ['--c2', ['secondary', 'accent-2', 'tertiary']],
  ['--c3', ['success', 'positive', 'green']],
  ['--c4', ['info', 'purple', 'accent-3']],
  ['--c5', ['danger', 'error', 'red']],
]

export interface DesignSystemRef {
  id: string
  // Colour names defined by the design system.
  colors: string[]
  fontFamily?: boolean
  radiusNames?: string[]
}

// CSS that points a page's own variables at the design system's --ds-* ones.
// Placed after BASE_CSS, with the same specificity, so it also wins in dark mode.
export function designSystemOverrides(ds: DesignSystemRef): string {
  const byLower = new Map(ds.colors.map((name) => [name.toLowerCase(), name]))
  const lines: string[] = []
  for (const [variable, candidates] of MAPPING) {
    const hit = candidates.find((c) => byLower.has(c))
    if (hit) lines.push(`${variable}:var(--ds-color-${byLower.get(hit)})`)
  }
  if (byLower.has('primary') && byLower.has('background')) {
    // Soft accent backgrounds follow the accent.
    lines.push('--accent-soft:color-mix(in srgb,var(--accent) 14%,var(--bg))')
  }
  if (ds.fontFamily) lines.push('--font:var(--ds-font-family)')
  const radius = ds.radiusNames?.find((n) => ['md', 'medium', 'default', 'base', 'lg'].includes(n.toLowerCase()))
  if (radius) lines.push(`--radius:var(--ds-radius-${radius})`)
  return lines.length ? `:root{${lines.join(';')}}` : ''
}

export interface ShellOptions {
  title: string
  css?: string
  body: string
  ds?: DesignSystemRef | null
  lang?: string
}

export function pageShell({ title, css = '', body, ds, lang = 'en' }: ShellOptions): string {
  const link = ds ? `<link rel="stylesheet" href="/_api/ds/${escapeHtml(ds.id)}/tokens.css">\n` : ''
  const override = ds ? designSystemOverrides(ds) : ''
  return `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
${link}<style>${BASE_CSS}${override}${css}</style>
</head>
<body>
${body}
</body>
</html>
`
}
