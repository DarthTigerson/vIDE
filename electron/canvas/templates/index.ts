import { readFileSync } from 'fs'
import { join } from 'path'
import { canvasDir, isValidCanvasId, realFileInside } from '../store'
import type { DesignSystemRef } from './base'
import { buildDashboard, validateDashboard } from './dashboard'
import { buildDesignSystem, tokensCss, tokensJson, validateDesignSystem } from './designSystem'
import { buildDocument, validateDocument } from './document'

export type TemplateName = 'document' | 'dashboard' | 'design-system'
export const TEMPLATE_NAMES: TemplateName[] = ['document', 'dashboard', 'design-system']

export interface BuiltTemplate {
  html: string
  // Files for the canvas's assets/ (path -> text).
  assets: Record<string, string>
}

export function isTemplateName(v: unknown): v is TemplateName {
  return typeof v === 'string' && (TEMPLATE_NAMES as string[]).includes(v)
}

export const TEMPLATE_DOCS: Record<TemplateName, { summary: string; shape: string; example: unknown }> = {
  document: {
    summary: 'Long-form write-up from Markdown: readable typography, a table of contents from the headings, print-friendly.',
    shape: '{ markdown: string, subtitle?: string, author?: string }. Markdown supports headings, bold/italic/code, links, images, lists (nested, task), blockquotes, fenced code, tables, rules. Raw HTML is escaped.',
    example: { markdown: '## Summary\n\nThings went **well**.\n\n- [x] Shipped\n- [ ] Documented', subtitle: 'Q4 review', author: 'Claude' },
  },
  dashboard: {
    summary: 'Metrics page: stat tiles with sparklines, inline SVG charts and tables in a responsive grid. The data is embedded.',
    shape:
      '{ subtitle?, stats?: [{label, value, delta?, trend?: number[]}], charts?: [{title, type: "line"|"bar"|"area"|"donut", labels: string[], series: [{name, values: number[]}]}], tables?: [{title, columns: string[], rows: (string|number)[][]}] }. Each series needs one value per label; a donut uses only the first series.',
    example: {
      stats: [{ label: 'Visitors', value: '12.4k', delta: '+8%', trend: [3, 5, 4, 7, 9] }],
      charts: [{ title: 'Signups', type: 'line', labels: ['Mon', 'Tue', 'Wed'], series: [{ name: 'Web', values: [4, 7, 6] }] }],
      tables: [{ title: 'Top pages', columns: ['Page', 'Views'], rows: [['/home', 900]] }],
    },
  },
  'design-system': {
    summary: 'Design tokens shown as swatches, type scale, spacing, radii and a component preview. Other canvases use it with design_system: <this canvas id>.',
    shape:
      '{ colors: {name: cssColor}, typography?: {fontFamily?, scale?: {name: size}}, spacing?: {name: size}, radii?: {name: size}, components?: string (HTML snippet) }. Name colors background, surface, text, muted, border, primary (and success, danger) so pages built on it can map to them. Stores assets/tokens.json and assets/tokens.css (--ds-color-<name>, --ds-type-<name>, --ds-space-<name>, --ds-radius-<name>, --ds-font-family).',
    example: {
      colors: { background: '#fafaf8', surface: '#ffffff', text: '#1d1d1f', primary: '#2f6fed' },
      typography: { fontFamily: 'system-ui, sans-serif', scale: { body: '16px', h1: '32px' } },
      spacing: { sm: '8px', md: '16px' },
      radii: { md: '10px' },
    },
  },
}

// The design system another canvas names, read from its assets/tokens.json.
// Throws when it is not one.
export function loadDesignSystemRef(dataDir: string, id: string): DesignSystemRef {
  if (!isValidCanvasId(id)) throw new Error(`design_system "${id}" is not a canvas id`)
  const dir = canvasDir(dataDir, id)
  const file = realFileInside(join(dir, 'assets'), join(dir, 'assets', 'tokens.json'))
  if (!file) throw new Error(`Canvas ${id} is not a design system (no assets/tokens.json). Make one with canvas_from_template template "design-system".`)
  let tokens: { colors?: Record<string, string>; typography?: { fontFamily?: string }; radii?: Record<string, string> }
  try {
    tokens = JSON.parse(readFileSync(file, 'utf-8'))
  } catch {
    throw new Error(`Canvas ${id} has an unreadable assets/tokens.json`)
  }
  return { id, colors: Object.keys(tokens.colors ?? {}), fontFamily: !!tokens.typography?.fontFamily, radiusNames: Object.keys(tokens.radii ?? {}) }
}

export function buildTemplate(template: TemplateName, title: string, content: unknown, ds?: DesignSystemRef | null): BuiltTemplate {
  if (template === 'document') return { html: buildDocument(title, validateDocument(content), ds), assets: {} }
  if (template === 'dashboard') return { html: buildDashboard(title, validateDashboard(content), ds), assets: {} }
  const c = validateDesignSystem(content)
  return { html: buildDesignSystem(title, c), assets: { 'tokens.json': tokensJson(c), 'tokens.css': tokensCss(c) } }
}
