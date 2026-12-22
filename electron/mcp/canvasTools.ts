import { readFileSync, realpathSync, statSync } from 'fs'
import { resolve, sep } from 'path'
import type { McpToolDef } from './protocol'
import {
  MAX_ASSET_BYTES, MAX_CANVAS_BYTES, MAX_HTML_BYTES, MAX_VERSIONS,
  listCanvases, publishCanvas, readCanvasHtml, writeAsset, latestVersion,
} from '../canvas/store'
import { canvasUrl } from '../canvas/resolve'

// Shared by the vide-canvas MCP server (Claude) and Bridge's system prompt.
export const CANVAS_INSTRUCTIONS =
  'vIDE Canvas shows the user a page in a vIDE browser tab: a report, chart, mock-up or small tool. Use it ' +
  'when the user wants something to look at or use rather than text. Prefer one self-contained HTML file: ' +
  'define colours as CSS variables with a dark-mode variant (prefers-color-scheme), make it work at phone ' +
  'width, and load scripts only from cdnjs.cloudflare.com, cdn.jsdelivr.net or unpkg.com with exact versions. ' +
  'Pages are sandboxed: they cannot call vIDE or read the project. To change a page, publish again with the ' +
  'same id (canvas_read gives its current HTML); each publish is a new version and reloads the open tab. ' +
  'Put images and other files in with canvas_add_asset and link them relatively (assets/logo.png). ' +
  "If Claude Code's own Artifact tool is available and the user asks for an artifact or a claude.ai link, " +
  'use Artifact, not vIDE Canvas. Without an Artifact tool, an artifact request is made with vIDE Canvas; ' +
  'say in one line that it is a vIDE Canvas page in a vIDE browser tab.'

// Shows a canvas URL to the user. Rejects when it cannot.
export type CanvasOpener = (url: string) => Promise<void>

export interface CanvasToolOptions {
  // What source_path is resolved against and confined to (the session's
  // project folder). Defaults to the process's cwd.
  cwd?: string
}

const MB = 1024 * 1024

function requireString(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  if (typeof value !== 'string' || !value) throw new Error(`${key} is required`)
  return value
}

function optionalVersion(args: Record<string, unknown>): number | undefined {
  if (args.version === undefined || args.version === null) return undefined
  const n = Number(args.version)
  if (!Number.isInteger(n) || n < 1) throw new Error('version must be a positive whole number')
  return n
}

// Reads a file the agent named, only if it is inside `cwd` once symlinks are
// resolved.
function readSourceFile(cwd: string, sourcePath: string): string {
  let realCwd: string
  let real: string
  try {
    realCwd = realpathSync(cwd)
    real = realpathSync(resolve(realCwd, sourcePath))
  } catch {
    throw new Error(`source_path "${sourcePath}" does not exist (relative paths are resolved against ${cwd})`)
  }
  if (!real.startsWith(realCwd + sep)) throw new Error(`source_path "${sourcePath}" is outside the working directory`)
  const stat = statSync(real)
  if (!stat.isFile()) throw new Error(`source_path "${sourcePath}" is not a file`)
  if (stat.size > MAX_HTML_BYTES) {
    throw new Error(`source_path "${sourcePath}" is ${(stat.size / MB).toFixed(1)} MB; the limit is ${MAX_HTML_BYTES / MB} MB per version`)
  }
  return readFileSync(real, 'utf-8')
}

async function show(opener: CanvasOpener | null, url: string): Promise<string> {
  if (!opener) return 'Not opened: this session is not connected to a vIDE window. Tell the user the address.'
  try {
    await opener(url)
    return 'Opened in a vIDE browser tab.'
  } catch (err) {
    return `Could not open it (${err instanceof Error ? err.message : String(err)}). Tell the user the address.`
  }
}

function formatDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + 'Z'
}

// `opener` is null when there is no window to show pages in.
export function buildCanvasTools(dataDir: string, opener: CanvasOpener | null, options: CanvasToolOptions = {}): McpToolDef[] {
  const cwd = options.cwd ?? process.cwd()
  return [
    {
      name: 'canvas_publish',
      description:
        'Publish an HTML page as a vIDE Canvas and show it to the user in a vIDE browser tab. Give the page either ' +
        'as `html` (the full document) or as `source_path` (a file inside the working directory, read for you; ' +
        'good for large pages). Without `id` a new canvas is created; with the `id` of an existing one it becomes ' +
        `its next version and the tab showing it reloads. Limits: ${MAX_HTML_BYTES / MB} MB of HTML per version, ` +
        `${MAX_VERSIONS} versions kept. Returns the canvas id, version number and vide-canvas:// URL.`,
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short name shown in lists' },
          html: { type: 'string', description: 'The full HTML document. Use this or source_path.' },
          source_path: { type: 'string', description: 'Path of an HTML file inside the working directory. Use this or html.' },
          id: { type: 'string', description: 'Existing canvas id, to publish a new version of it' },
        },
        required: ['title'],
      },
      handler: async (args) => {
        const hasHtml = typeof args.html === 'string'
        const hasSource = typeof args.source_path === 'string' && args.source_path !== ''
        if (hasHtml === hasSource) throw new Error('Give exactly one of html or source_path')
        const html = hasHtml ? (args.html as string) : readSourceFile(cwd, args.source_path as string)
        const id = args.id === undefined || args.id === null || args.id === '' ? undefined : String(args.id)
        const { id: canvasId, version, created } = publishCanvas(dataDir, {
          title: String(args.title ?? ''),
          html,
          id,
          projectRoot: cwd,
        })
        const url = canvasUrl(canvasId)
        return [
          `${created ? 'Created' : 'Updated'} canvas ${canvasId}, version ${version}.`,
          `URL: ${url}`,
          await show(opener, url),
          `Publish again with id "${canvasId}" to change it.`,
        ].join('\n')
      },
    },
    {
      name: 'canvas_add_asset',
      description:
        'Add a file (image, font, script, data) to a canvas so its pages can use it. Send the bytes as base64 in ' +
        '`content_base64`. `path` is relative, like img/logo.png. Adding the same path again replaces it. ' +
        `Assets are shared by all versions of the canvas. Limit ${MAX_ASSET_BYTES / MB} MB per asset and ` +
        `${MAX_CANVAS_BYTES / MB} MB per canvas; send a large file in chunks (each a whole number of base64 ` +
        'quads, so a multiple of 4 characters) with append=true on every chunk after the first. Link it from the ' +
        'page as a relative URL, assets/<path>. Then publish a version that uses it.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          path: { type: 'string', description: 'Relative path, e.g. img/logo.png' },
          content_base64: { type: 'string' },
          append: { type: 'boolean', description: 'Add to the end of the file instead of replacing it (chunked upload)' },
        },
        required: ['id', 'path', 'content_base64'],
      },
      handler: async (args) => {
        const id = requireString(args, 'id')
        const path = requireString(args, 'path')
        if (typeof args.content_base64 !== 'string') throw new Error('content_base64 is required')
        const { bytes } = writeAsset(dataDir, id, path, args.content_base64, args.append === true)
        return `Stored assets/${path} (${bytes} bytes so far).\nUse it from the page as: assets/${path}\nFull URL: ${canvasUrl(id)}assets/${path}`
      },
    },
    {
      name: 'canvas_list',
      description:
        'List vIDE Canvases, newest first, with id, title, last update and number of versions. `query` keeps ' +
        'only those whose title contains it.',
      inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
      handler: async (args) => {
        const query = typeof args.query === 'string' ? args.query : undefined
        const metas = listCanvases(dataDir, query)
        if (!metas.length) return query ? `No canvases match "${query}".` : 'No canvases yet.'
        return metas
          .map((m) => `${m.id}  "${m.title}"  updated ${formatDate(m.updated)}  ${m.versions.length} version(s), latest v${latestVersion(m)}`)
          .join('\n')
      },
    },
    {
      name: 'canvas_read',
      description:
        "Read a canvas page's HTML (the latest version, or a given one), to edit it and publish again with the same id.",
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' }, version: { type: 'number' } },
        required: ['id'],
      },
      handler: async (args) => {
        const { html, version, meta } = readCanvasHtml(dataDir, requireString(args, 'id'), optionalVersion(args))
        return `Canvas ${meta.id} "${meta.title}", version ${version}:\n\n${html}`
      },
    },
    {
      name: 'canvas_open',
      description:
        'Show an existing canvas to the user in a vIDE browser tab (the latest version, or a given one). If a ' +
        'tab already shows it, that tab is reloaded and focused.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' }, version: { type: 'number' } },
        required: ['id'],
      },
      handler: async (args) => {
        const id = requireString(args, 'id')
        const version = optionalVersion(args)
        // Validates the id and the version.
        const { version: shown, meta } = readCanvasHtml(dataDir, id, version)
        const url = canvasUrl(id, version)
        return `Canvas ${meta.id} "${meta.title}", version ${shown}.\nURL: ${url}\n${await show(opener, url)}`
      },
    },
  ]
}
