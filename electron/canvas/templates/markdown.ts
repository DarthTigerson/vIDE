// A small, safe Markdown converter for the document template. Everything in
// the source is HTML-escaped (no raw HTML passes through) and links only keep
// http(s), mailto, relative and #anchor targets. Pure, no dependencies.

export interface MarkdownHeading {
  level: number
  text: string
  id: string
}

export interface MarkdownResult {
  html: string
  headings: MarkdownHeading[]
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

// Whether a link target may be used. `allowMail` is false for images.
export function safeUrl(raw: string, allowMail = true): boolean {
  // Browsers ignore control characters and spaces inside a scheme.
  const url = raw.replace(/[\u0000- \u007f-\u009f]/g, '')
  if (!url) return false
  if (url.startsWith('//')) return false
  // An entity before the first path character could spell a scheme.
  if (/^[^/?#]*&#?\w+;/.test(url)) return false
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)
  if (scheme) {
    const s = scheme[1].toLowerCase()
    return s === 'http' || s === 'https' || (allowMail && s === 'mailto')
  }
  return true
}

const PLACEHOLDER = '\u0000'

export function renderInline(source: string): string {
  const stash: string[] = []
  const hold = (html: string): string => {
    stash.push(html)
    return `${PLACEHOLDER}${stash.length - 1}${PLACEHOLDER}`
  }
  // Code spans first, so their content is left alone.
  let text = source.replace(/\u0000/g, '').replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_m, _ticks, code: string) => hold(`<code>${escapeHtml(code.trim())}</code>`))
  text = escapeHtml(text)

  const unescapeAmp = (s: string): string => s.replace(/&amp;/g, '&')
  // Images, then links. The target was escaped with the rest of the text.
  text = text.replace(/!\[([^\]]*)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?:\s+&quot;(.*?)&quot;)?\)/g, (_m, alt: string, url: string, title?: string) => {
    if (!safeUrl(unescapeAmp(url), false)) return alt
    return hold(`<img src="${url}" alt="${alt}"${title ? ` title="${title}"` : ''} loading="lazy">`)
  })
  text = text.replace(/\[([^\]]+)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?:\s+&quot;(.*?)&quot;)?\)/g, (_m, label: string, url: string, title?: string) => {
    if (!safeUrl(unescapeAmp(url))) return label
    const external = /^https?:/i.test(url.replace(/[\u0000- ]/g, ''))
    return hold(`<a href="${url}"${title ? ` title="${title}"` : ''}${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${label}</a>`)
  })
  text = text.replace(/&lt;((?:https?:\/\/|mailto:)[^\s&]+)&gt;/gi, (_m, url: string) => hold(`<a href="${url}">${url}</a>`))

  text = text
    .replace(/\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(?<![\w_])__(?=\S)([\s\S]+?)(?<=\S)__(?![\w_])/g, '<strong>$1</strong>')
    .replace(/(?<![*\w])\*(?=[^\s*])([\s\S]+?)(?<=[^\s*])\*(?![*\w])/g, '<em>$1</em>')
    .replace(/(?<![\w_])_(?=[^\s_])([\s\S]+?)(?<=[^\s_])_(?![\w_])/g, '<em>$1</em>')
    .replace(/~~(?=\S)([\s\S]+?)(?<=\S)~~/g, '<del>$1</del>')
    .replace(/ {2,}\n/g, '<br>\n')

  return text.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => stash[Number(i)] ?? '')
}

// Plain text of a line of Markdown, for table-of-contents entries.
function plainText(source: string): string {
  return source
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~]/g, '')
    .trim()
}

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section'
  )
}

interface State {
  headings: MarkdownHeading[]
  used: Map<string, number>
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)[^\n]*$/
const HR = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/
const TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/

function splitRow(line: string): string[] {
  let row = line.trim()
  if (row.startsWith('|')) row = row.slice(1)
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1)
  return row.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'))
}

function startsBlock(line: string, next: string | undefined): boolean {
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    HR.test(line) ||
    /^ {0,3}>/.test(line) ||
    LIST_ITEM.test(line) ||
    (line.includes('|') && next !== undefined && next.includes('-') && TABLE_SEP.test(next))
  )
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length
}

function renderBlocks(lines: string[], state: State, depth: number): string {
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }
    const fence = FENCE.exec(line)
    if (fence) {
      const marker = fence[1]
      const body: string[] = []
      i++
      while (i < lines.length && !new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`).test(lines[i])) body.push(lines[i++])
      i++
      const lang = fence[2] ? ` class="language-${escapeHtml(fence[2])}"` : ''
      out.push(`<pre><code${lang}>${escapeHtml(body.join('\n'))}</code></pre>`)
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      const level = heading[1].length
      const text = plainText(heading[2])
      const base = slugify(text)
      const seen = state.used.get(base) ?? 0
      state.used.set(base, seen + 1)
      const id = seen ? `${base}-${seen + 1}` : base
      state.headings.push({ level, text, id })
      out.push(`<h${level} id="${id}">${renderInline(heading[2])}</h${level}>`)
      i++
      continue
    }
    if (HR.test(line)) {
      out.push('<hr>')
      i++
      continue
    }
    if (/^ {0,3}>/.test(line)) {
      const quote: string[] = []
      while (i < lines.length && lines[i].trim() && (/^ {0,3}>/.test(lines[i]) || !startsBlock(lines[i], lines[i + 1]))) {
        quote.push(lines[i].replace(/^ {0,3}> ?/, ''))
        i++
      }
      out.push(`<blockquote>${depth < 8 ? renderBlocks(quote, state, depth + 1) : escapeHtml(quote.join('\n'))}</blockquote>`)
      continue
    }
    if (line.includes('|') && i + 1 < lines.length && lines[i + 1].includes('-') && TABLE_SEP.test(lines[i + 1])) {
      const head = splitRow(line)
      const aligns = splitRow(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : ''))
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(splitRow(lines[i++]))
      const cell = (tag: string, text: string, n: number): string =>
        `<${tag}${aligns[n] ? ` style="text-align:${aligns[n]}"` : ''}>${renderInline(text)}</${tag}>`
      out.push(
        `<div class="table-wrap"><table><thead><tr>${head.map((c, n) => cell('th', c, n)).join('')}</tr></thead><tbody>${rows
          .map((r) => `<tr>${head.map((_c, n) => cell('td', r[n] ?? '', n)).join('')}</tr>`)
          .join('')}</tbody></table></div>`
      )
      continue
    }
    const item = LIST_ITEM.exec(line)
    if (item) {
      const base = item[1].length
      const ordered = /\d/.test(item[2])
      const start = ordered ? Number.parseInt(item[2], 10) : 1
      const items: string[][] = []
      while (i < lines.length) {
        const l = lines[i]
        if (!l.trim()) {
          // A blank line continues the list only when an item or an indented line follows.
          let j = i
          while (j < lines.length && !lines[j].trim()) j++
          const nextItem = LIST_ITEM.exec(lines[j] ?? '')
          if (nextItem && nextItem[1].length === base && /\d/.test(nextItem[2]) !== ordered) break
          if (j < lines.length && (LIST_ITEM.test(lines[j]) || indentOf(lines[j]) > base) && indentOf(lines[j]) >= base) {
            items[items.length - 1]?.push('')
            i++
            continue
          }
          break
        }
        const m = LIST_ITEM.exec(l)
        if (m && m[1].length === base && /\d/.test(m[2]) !== ordered) break
        if (m && m[1].length === base) {
          items.push([m[3]])
          i++
        } else if (indentOf(l) > base || (!m && !startsBlock(l, lines[i + 1]) && items.length)) {
          items[items.length - 1].push(l)
          i++
        } else break
      }
      const tag = ordered ? 'ol' : 'ul'
      const lis = items.map((parts) => {
        let first = parts[0]
        let task = ''
        const t = /^\[([ xX])\]\s+/.exec(first)
        if (t) {
          task = `<input type="checkbox" disabled${t[1] === ' ' ? '' : ' checked'}> `
          first = first.slice(t[0].length)
        }
        const rest = parts.slice(1)
        const strip = Math.min(...rest.filter((r) => r.trim()).map(indentOf), Infinity)
        const dedented = rest.map((r) => (r.trim() ? r.slice(Number.isFinite(strip) ? strip : 0) : ''))
        let inner = depth < 8 ? renderBlocks([first, ...dedented], state, depth + 1) : escapeHtml(first)
        if (/^<p>/.test(inner) && inner.indexOf('<p>', 1) === -1 && !/<\/p>[\s\S]+<\/p>/.test(inner)) inner = inner.replace(/^<p>([\s\S]*?)<\/p>/, '$1')
        else if (/^<p>[\s\S]*?<\/p>(?=<(ul|ol)\b)/.test(inner)) inner = inner.replace(/^<p>([\s\S]*?)<\/p>/, '$1')
        inner = inner.replace(/\n(?=<[uo]l)/g, '')
        return `<li${task ? ' class="task"' : ''}>${task}${inner}</li>`
      })
      out.push(`<${tag}${ordered && start !== 1 ? ` start="${start}"` : ''}>${lis.join('')}</${tag}>`)
      continue
    }
    const para: string[] = [line.trim()]
    i++
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1])) para.push(lines[i++].trim())
    out.push(`<p>${renderInline(para.join('\n'))}</p>`)
  }
  return out.join('\n')
}

export function renderMarkdown(source: string): MarkdownResult {
  const state: State = { headings: [], used: new Map() }
  const lines = source.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n')
  const html = renderBlocks(lines, state, 0)
  return { html, headings: state.headings }
}
