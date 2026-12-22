import { escapeHtml, pageShell, type DesignSystemRef } from './base'
import { renderMarkdown } from './markdown'

export interface DocumentContent {
  markdown: string
  subtitle?: string
  author?: string
}

const CSS = `
.doc{display:block}
.doc-head{margin-bottom:28px;padding-bottom:20px;border-bottom:1px solid var(--border)}
.doc-head .by{color:var(--muted);font-size:.9rem;margin:.5rem 0 0}
.toc{font-size:.9rem}
.toc ol{list-style:none;margin:0;padding:0}
.toc li{margin:0}
.toc a{display:block;padding:3px 0;color:var(--muted);text-decoration:none}
.toc a:hover{color:var(--accent)}
.toc .l3{padding-left:14px}.toc .l4{padding-left:28px}
.toc-title{font-weight:600;font-size:.75rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:0 0 6px}
details.toc{margin:0 0 24px;border:1px solid var(--border);border-radius:var(--radius);padding:10px 14px;background:var(--surface)}
details.toc summary{cursor:pointer;font-weight:600}
aside.toc{display:none}
.prose{max-width:720px;font-size:1.0625rem;line-height:1.75}
.prose h1,.prose h2,.prose h3,.prose h4,.prose h5,.prose h6{line-height:1.25;margin:2em 0 .5em;letter-spacing:-.01em;scroll-margin-top:16px}
.prose h1{font-size:1.9rem}.prose h2{font-size:1.5rem;padding-bottom:.25em;border-bottom:1px solid var(--border)}.prose h3{font-size:1.2rem}.prose h4,.prose h5,.prose h6{font-size:1rem}
.prose>:first-child{margin-top:0}
.prose p,.prose ul,.prose ol,.prose pre,.prose blockquote{margin:1em 0}
.prose ul,.prose ol{padding-left:1.5em}
.prose li{margin:.25em 0}
.prose li>ul,.prose li>ol{margin:.25em 0}
.prose li.task{list-style:none;margin-left:-1.3em}
.prose li.task input{margin-right:.5em}
.prose blockquote{border-left:3px solid var(--accent);margin-left:0;padding:.1em 1em;color:var(--muted);background:var(--accent-soft);border-radius:0 var(--radius) var(--radius) 0}
.prose hr{border:0;border-top:1px solid var(--border);margin:2em 0}
.prose img{height:auto;border-radius:var(--radius)}
@media (min-width:1000px){
.doc{display:grid;grid-template-columns:minmax(0,720px) 240px;gap:56px;justify-content:center}
.doc-head{grid-column:1/-1}
details.toc{display:none}
aside.toc{display:block;position:sticky;top:24px;align-self:start;max-height:calc(100vh - 48px);overflow:auto;order:2}
.prose{order:1}
}
@media print{
body{background:#fff;color:#000}
.page{padding:0;max-width:none}
aside.toc,details.toc{display:none!important}
.doc{display:block}
.prose{max-width:none;font-size:11pt}
a{color:inherit;text-decoration:underline}
pre,blockquote,table,img{break-inside:avoid}
h1,h2,h3{break-after:avoid}
}
`

export function validateDocument(content: unknown): DocumentContent {
  if (!content || typeof content !== 'object') throw new Error('content must be an object like {"markdown": "# Title ..."}')
  const c = content as Record<string, unknown>
  if (typeof c.markdown !== 'string' || !c.markdown.trim()) throw new Error('content.markdown is required (a non-empty string)')
  for (const key of ['subtitle', 'author']) {
    if (c[key] !== undefined && typeof c[key] !== 'string') throw new Error(`content.${key} must be a string`)
  }
  return { markdown: c.markdown, subtitle: c.subtitle as string | undefined, author: c.author as string | undefined }
}

export function buildDocument(title: string, content: DocumentContent, ds?: DesignSystemRef | null): string {
  const { html, headings } = renderMarkdown(content.markdown)
  const toc = headings.filter((h) => h.level >= 2 && h.level <= 4)
  const items = toc.map((h) => `<li><a class="l${h.level}" href="#${h.id}">${escapeHtml(h.text)}</a></li>`).join('')
  const showToc = toc.length >= 3
  const head = `<header class="doc-head"><h1 class="title">${escapeHtml(title)}</h1>${
    content.subtitle ? `<p class="subtitle">${escapeHtml(content.subtitle)}</p>` : ''
  }${content.author ? `<p class="by">${escapeHtml(content.author)}</p>` : ''}</header>`
  const body = `<div class="page"><div class="doc">${head}${
    showToc ? `<details class="toc"><summary>Contents</summary><nav aria-label="Contents"><ol>${items}</ol></nav></details>` : ''
  }<article class="prose">${html}</article>${
    showToc ? `<aside class="toc"><p class="toc-title">Contents</p><nav aria-label="Contents"><ol>${items}</ol></nav></aside>` : ''
  }</div></div>`
  return pageShell({ title, css: CSS, body, ds })
}
