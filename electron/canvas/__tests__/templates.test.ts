import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { renderMarkdown, renderInline, safeUrl } from '../templates/markdown'
import { buildTemplate } from '../templates'
import { renderChart, niceTicks } from '../templates/charts'
import { serveCanvasRequest } from '../protocol'
import { registerCanvasFeatures } from '../features'
import { canvasDir } from '../store'
import { templates } from '../../mcp/canvas/templates'

describe('markdown', () => {
  const md = (s: string) => renderMarkdown(s).html

  it('converts the basic blocks', () => {
    expect(md('# Title\n\nHello **bold**, *it* and `code`.')).toBe('<h1 id="title">Title</h1>\n<p>Hello <strong>bold</strong>, <em>it</em> and <code>code</code>.</p>')
    expect(md('---')).toBe('<hr>')
    expect(md('> quoted')).toBe('<blockquote><p>quoted</p></blockquote>')
    expect(md('```js\nlet a = <b>1</b>\n```')).toBe('<pre><code class="language-js">let a = &lt;b&gt;1&lt;/b&gt;</code></pre>')
  })

  it('collects headings with unique ids', () => {
    const { headings } = renderMarkdown('## A b\n\n## A b\n\n### C')
    expect(headings.map((h) => h.id)).toEqual(['a-b', 'a-b-2', 'c'])
    expect(headings[2].level).toBe(3)
  })

  it('handles nested, ordered and task lists', () => {
    const html = md('- one\n  - nested\n- [x] done\n- [ ] todo\n\n3. a\n4. b')
    expect(html).toContain('<ul><li>one<ul><li>nested</li></ul></li>')
    expect(html).toContain('<li class="task"><input type="checkbox" disabled checked> done</li>')
    expect(html).toContain('<li class="task"><input type="checkbox" disabled> todo</li>')
    expect(html).toContain('<ol start="3"><li>a</li><li>b</li></ol>')
  })

  it('converts tables with alignment', () => {
    const html = md('| a | b |\n|:--|--:|\n| 1 | **2** |')
    expect(html).toContain('<th style="text-align:left">a</th>')
    expect(html).toContain('<td style="text-align:right"><strong>2</strong></td>')
  })

  it('escapes raw HTML everywhere', () => {
    expect(md('<script>alert(1)</script>')).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>')
    expect(md('# <img src=x onerror=alert(1)>')).not.toContain('<img')
    expect(renderInline('`<b>`')).toBe('<code>&lt;b&gt;</code>')
    expect(md('| <i>x</i> |\n|---|\n| <u>y</u> |')).not.toMatch(/<(i|u)>/)
  })

  it('only keeps http(s), mailto, relative and anchor links', () => {
    expect(renderInline('[a](https://x.dev/p?a=1&b=2)')).toBe('<a href="https://x.dev/p?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">a</a>')
    expect(renderInline('[a](mailto:me@x.dev)')).toContain('href="mailto:me@x.dev"')
    expect(renderInline('[a](#sec)')).toContain('href="#sec"')
    expect(renderInline('[a](docs/page.md)')).toContain('href="docs/page.md"')
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'vbscript:x', 'java\nscript:x', '//evil.test/x', 'file:///etc/passwd']) {
      expect(renderInline(`[a](${bad.replace('\n', '')})`)).not.toContain('<a')
    }
    expect(renderInline('[a](javascript&#58;alert(1))')).not.toContain('<a')
    expect(safeUrl('java\tscript:x')).toBe(false)
    expect(renderInline('![x](javascript:alert(1))')).not.toContain('<img')
    expect(renderInline('![x](mailto:a@b.c)')).not.toContain('<img')
    expect(renderInline('![pic](assets/p.png)')).toContain('<img src="assets/p.png" alt="pic"')
  })

  it('cannot break out of an attribute', () => {
    const html = renderInline('[a](https://x.dev/"onmouseover="alert(1))')
    expect(html).not.toContain('" onmouseover')
    expect(html).not.toMatch(/<a[^>]*"\s*onmouseover/)
  })
})

describe('generators', () => {
  it('document: title, TOC, print css, escaping', () => {
    const { html } = buildTemplate('document', 'My <Doc>', { markdown: '## One\n\ntext\n\n## Two\n\n### Three\n', subtitle: 'sub', author: 'Me' })
    expect(html).toContain('<title>My &lt;Doc&gt;</title>')
    expect(html).toContain('href="#one"')
    expect(html).toContain('href="#three"')
    expect(html).toContain('@media print')
    expect(html).toContain('prefers-color-scheme:dark')
    expect(html).toContain('name="viewport"')
    expect(html).not.toContain('<script')
  })

  it('document: requires markdown', () => {
    expect(() => buildTemplate('document', 't', {})).toThrow(/markdown/)
  })

  it('dashboard: stats, charts and tables', () => {
    const { html } = buildTemplate('dashboard', 'Metrics', {
      stats: [{ label: 'Users', value: 120, delta: '-3%', trend: [1, 3, 2, 5] }],
      charts: [
        { title: 'Line', type: 'line', labels: ['a', 'b', 'c'], series: [{ name: 'S1', values: [1, 4, 2] }, { name: 'S2', values: [2, 2, 3] }] },
        { title: 'Bars', type: 'bar', labels: ['a', 'b'], series: [{ name: 'S', values: [3, 5] }] },
        { title: 'Pie', type: 'donut', labels: ['x', 'y'], series: [{ name: 'S', values: [1, 3] }] },
      ],
      tables: [{ title: 'T', columns: ['c'], rows: [['<b>']] }],
    })
    expect(html).toContain('class="spark"')
    expect(html).toContain('delta down')
    expect(html).toContain('<polyline')
    expect(html).toContain('<rect')
    expect(html).toContain('<title>S1, b: 4</title>')
    expect(html).toContain('stroke-dasharray')
    expect(html).toContain('&lt;b&gt;')
    expect(html).not.toContain('<script')
    expect(html).toContain('S1')
  })

  it('dashboard: rejects mismatched series and empty content', () => {
    expect(() => buildTemplate('dashboard', 't', { charts: [{ title: 'x', type: 'line', labels: ['a', 'b'], series: [{ name: 's', values: [1] }] }] })).toThrow(/labels/)
    expect(() => buildTemplate('dashboard', 't', {})).toThrow(/at least one/)
    expect(() => buildTemplate('dashboard', 't', { charts: [{ title: 'x', type: 'pie', labels: ['a'], series: [] }] })).toThrow(/type/)
  })

  it('charts: ticks and flat data', () => {
    expect(niceTicks(0, 97)).toEqual([0, 20, 40, 60, 80, 100])
    expect(renderChart({ type: 'area', labels: ['a', 'b'], series: [{ name: 's', values: [5, 5] }] })).toContain('<polygon')
  })

  it('design system: tokens as css and json, validation', () => {
    const { html, assets } = buildTemplate('design-system', 'DS', {
      colors: { primary: '#2f6fed', background: '#fff' },
      typography: { fontFamily: 'Inter, sans-serif', scale: { h1: '32px' } },
      spacing: { md: '16px' },
      radii: { md: '8px' },
      components: '<button>Mine</button>',
    })
    expect(assets['tokens.css']).toContain('--ds-color-primary: #2f6fed;')
    expect(assets['tokens.css']).toContain('--ds-font-family: Inter, sans-serif;')
    expect(assets['tokens.css']).toContain('--ds-type-h1: 32px;')
    expect(assets['tokens.css']).toContain('--ds-space-md: 16px;')
    expect(assets['tokens.css']).toContain('--ds-radius-md: 8px;')
    expect(JSON.parse(assets['tokens.json']).colors.primary).toBe('#2f6fed')
    expect(html).toContain('<button>Mine</button>')
    expect(html).toContain('var(--ds-color-primary)')
    expect(() => buildTemplate('design-system', 't', { colors: { a: 'red; } body { x' } })).toThrow(/plain CSS/)
    expect(() => buildTemplate('design-system', 't', { colors: { 'a b': 'red' } })).toThrow(/token name/)
    expect(() => buildTemplate('design-system', 't', {})).toThrow(/colors/)
  })

  it('pages with a design system link its tokens and map variables', () => {
    const ds = { id: 'abc', colors: ['Primary', 'background', 'text'], radiusNames: ['md'], fontFamily: true }
    const { html } = buildTemplate('document', 't', { markdown: '# x' }, ds)
    expect(html).toContain('<link rel="stylesheet" href="/_api/ds/abc/tokens.css">')
    expect(html).toContain('--accent:var(--ds-color-Primary)')
    expect(html).toContain('--bg:var(--ds-color-background)')
    expect(html).toContain('--font:var(--ds-font-family)')
    expect(html).toContain('--radius:var(--ds-radius-md)')
  })
})

describe('design system route and tools', () => {
  let dataDir: string
  const webDir = join(__dirname, '..', 'web')
  const get = (url: string, init?: RequestInit) => serveCanvasRequest(new Request(url, init), { dataDir, webDir })
  const tool = (name: string, opened: string[] = []) =>
    templates.tools({ dataDir, opener: async (u) => void opened.push(u), cwd: dataDir, main: null }).find((t) => t.name === name)!

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), 'canvas-templates-'))
    registerCanvasFeatures({ dataDir, webDir })
  })
  afterEach(() => rmSync(dataDir, { recursive: true, force: true }))

  const idOf = (text: string) => /canvas ([a-z0-9-]+),/.exec(text)![1]

  it('canvas_templates describes every template', async () => {
    const text = await tool('canvas_templates').handler({})
    for (const name of ['document', 'dashboard', 'design-system']) expect(text).toContain(`${name}:`)
  })

  it('creates, opens and versions a document', async () => {
    const opened: string[] = []
    const first = await tool('canvas_from_template', opened).handler({ template: 'document', title: 'Doc', content: { markdown: '# Hi' } })
    const id = idOf(first as string)
    expect(opened).toEqual([`vide-canvas://${id}/`])
    expect(first).toContain('version 1')
    const again = await tool('canvas_from_template').handler({ template: 'document', title: 'Doc', id, content: { markdown: '# Hi 2' } })
    expect(again).toContain('version 2')
    expect(await get(`vide-canvas://${id}/`).then((r) => r.text())).toContain('Hi 2')
  })

  it('validates tool arguments', async () => {
    const t = tool('canvas_from_template')
    await expect(t.handler({ template: 'poster', title: 't', content: {} })).rejects.toThrow(/template must be/)
    await expect(t.handler({ template: 'document', title: 't', content: { markdown: '# a' }, design_system: 'nope' })).rejects.toThrow(/design system|canvas id/)
    await expect(t.handler({ template: 'document', title: 't', content: '{"markdown":"# a"}' })).resolves.toContain('Created')
  })

  it('serves tokens.css of a design system to any origin, 404 otherwise', async () => {
    const made = await tool('canvas_from_template').handler({
      template: 'design-system',
      title: 'DS',
      content: { colors: { primary: '#123456', background: '#ffffff' } },
    })
    const dsId = idOf(made as string)
    expect(existsSync(join(canvasDir(dataDir, dsId), 'assets', 'tokens.json'))).toBe(true)
    expect(readFileSync(join(canvasDir(dataDir, dsId), 'assets', 'tokens.css'), 'utf-8')).toContain('--ds-color-primary: #123456;')

    const other = idOf((await tool('canvas_from_template').handler({ template: 'dashboard', title: 'D', design_system: dsId, content: { stats: [{ label: 'a', value: 1 }] } })) as string)
    const res = await get(`vide-canvas://${dsId}/_api/ds/${dsId}/tokens.css`, { headers: { Origin: `vide-canvas://${other}` } })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/css')
    expect(await res.text()).toContain('--ds-color-primary: #123456;')

    const page = await get(`vide-canvas://${other}/`).then((r) => r.text())
    expect(page).toContain(`/_api/ds/${dsId}/tokens.css`)
    expect(page).toContain('--accent:var(--ds-color-primary)')

    // Not a design system, not a valid id, wrong file.
    expect((await get(`vide-canvas://${other}/_api/ds/${other}/tokens.css`)).status).toBe(404)
    expect((await get(`vide-canvas://${other}/_api/ds/..%2Fx/tokens.css`)).status).toBe(404)
    expect((await get(`vide-canvas://${other}/_api/ds/${dsId}/tokens.json`)).status).toBe(404)
  })
})
