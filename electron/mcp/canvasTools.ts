import type { McpToolDef } from './protocol'
import { publisherOf } from './canvas/context'
import type { CanvasMainClient } from '../canvas/ops'
import { CANVAS_FEATURES } from './canvas'
import {
  MB, formatDate, optionalVersion, readSourceFile, requireString, show, type CanvasOpener, type CanvasToolContext,
} from './canvas/context'
import {
  MAX_ASSET_BYTES, MAX_CANVAS_BYTES, MAX_FRAMES, MAX_HTML_BYTES, MAX_VERSIONS,
  listCanvases, readMeta, publishCanvas, publishEdits, readCanvasHtml, writeAsset, latestVersion, findVersion, versionKind,
  type CanvasFrameInput, type TextEdit,
} from '../canvas/store'
import { canvasUrl } from '../canvas/resolve'

// Shared by the vide-canvas MCP server (Claude) and Bridge's system prompt.
const CORE_INSTRUCTIONS =
  'vIDE Canvas shows the user a page in a vIDE browser tab: a report, chart, mock-up or small tool. Use it ' +
  'when the user wants something to look at or use rather than text. Prefer one self-contained HTML file: ' +
  'define colours as CSS variables with a dark-mode variant (prefers-color-scheme), make it work at phone ' +
  'width, and load scripts only from cdnjs.cloudflare.com, cdn.jsdelivr.net or unpkg.com with exact versions. ' +
  'Pages run apart from vIDE and cannot read the project; what a page can ask of vIDE (window.vide) is ' +
  'described below. To change a page, publish again with the ' +
  'same id (canvas_read gives its current HTML); each publish is a new version and reloads the open tab. ' +
  'Put images and other files in with canvas_add_asset and link them relatively (assets/logo.png). ' +
  "If Claude Code's own Artifact tool is available and the user asks for an artifact or a claude.ai link, " +
  'use Artifact, not vIDE Canvas. Without an Artifact tool, an artifact request is made with vIDE Canvas; ' +
  'say in one line that it is a vIDE Canvas page in a vIDE browser tab.'

export const CANVAS_INSTRUCTIONS = [CORE_INSTRUCTIONS, ...CANVAS_FEATURES.map((f) => f.instructions).filter(Boolean)].join(' ')

export type { CanvasOpener } from './canvas/context'

export interface CanvasToolOptions {
  // What source_path is resolved against and confined to (the session's
  // project folder). Defaults to the process's cwd.
  cwd?: string
  // How to reach vIDE's main process; null or absent outside a vIDE window.
  main?: CanvasMainClient | null
  // The vIDE session these tools serve (VIDE_INSTANCE_ID); canvases it publishes remember it so comments can be sent back.
  instanceId?: string
}

// `opener` is null when there is no window to show pages in.
export function buildCanvasTools(dataDir: string, opener: CanvasOpener | null, options: CanvasToolOptions = {}): McpToolDef[] {
  const cwd = options.cwd ?? process.cwd()
  const ctx: CanvasToolContext = { dataDir, opener, cwd, main: options.main ?? null, instanceId: options.instanceId }
  return [...coreTools(ctx), ...CANVAS_FEATURES.flatMap((feature) => feature.tools(ctx))]
}

function coreTools({ dataDir, opener, cwd, instanceId }: CanvasToolContext): McpToolDef[] {
  return [
    {
      name: 'canvas_publish',
      description:
        'Publish a page or a board as a vIDE Canvas and show it in a vIDE browser tab. Give exactly one of: ' +
        '`html` (the full document), `source_path` (a file inside the working directory, read for you; good for ' +
        'large pages), `frames` (a board), or `edits` (a small change to the latest version). Use a BOARD (`frames`) ' +
        'whenever the user asks for options, examples, variants, alternatives or a comparison: one frame per ' +
        'option, each a full HTML document with a clear `name`, shown side by side on a zoomable board. Set ' +
        '`interactive: true` on frames the user should try (they get a "Try it" button; others a Play button); ' +
        'give `width`/`height` (200-4000) when a frame is not desktop-sized. Use `edits` for small changes ' +
        '(requires `id`; each old_str must occur exactly once, all-or-nothing; on a board name the `frame`): it ' +
        'saves resending the whole page. Without `id` a new canvas is created; with the `id` of an existing one it ' +
        `becomes its next version and the tab showing it reloads. Limits: ${MAX_HTML_BYTES / MB} MB of HTML per ` +
        `page, ${MAX_FRAMES.board} frames per board, ${MAX_VERSIONS} versions kept. Returns the canvas id, version ` +
        'number and vide-canvas:// URL. For a presentation, slides or a deck use `frames` with kind "deck": one frame ' +
        'per slide, a full HTML document at 1280x720 (the default), and `notes` on a frame for speaker notes; up to ' +
        `${MAX_FRAMES.deck} slides. canvas_export saves a deck or board as PDF (and a deck as PowerPoint).`,
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short name shown in lists (optional with edits)' },
          html: { type: 'string', description: 'The full HTML document of a single page.' },
          source_path: { type: 'string', description: 'Path of an HTML file inside the working directory.' },
          frames: {
            type: 'array',
            description: 'A board: one frame per option or example, shown side by side.',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: 'Label shown above the frame' },
                html: { type: 'string', description: 'The full HTML document of this frame' },
                width: { type: 'number', description: 'Frame width in px (default 1280)' },
                height: { type: 'number', description: 'Frame height in px (default 800)' },
                interactive: { type: 'boolean', description: 'The user is meant to click around in it' },
                notes: { type: 'string', description: 'Speaker notes for this slide (decks), up to 5000 characters' },
              },
              required: ['name', 'html'],
            },
          },
          kind: { type: 'string', enum: ['board', 'deck'], description: 'With frames: board (default; options side by side) or deck (slides shown one at a time)' },
          edits: {
            type: 'array',
            description: 'Replace text in the latest version instead of resending it. Needs id.',
            items: {
              type: 'object',
              properties: { old_str: { type: 'string' }, new_str: { type: 'string' } },
              required: ['old_str', 'new_str'],
            },
          },
          frame: { type: 'string', description: 'With edits on a board: the name of the frame to edit' },
          id: { type: 'string', description: 'Existing canvas id, to publish a new version of it' },
        },
        required: [],
      },
      handler: async (args) => {
        const hasHtml = typeof args.html === 'string'
        const hasSource = typeof args.source_path === 'string' && args.source_path !== ''
        const hasFrames = args.frames !== undefined && args.frames !== null
        const hasEdits = args.edits !== undefined && args.edits !== null
        if ([hasHtml, hasSource, hasFrames, hasEdits].filter(Boolean).length !== 1) {
          throw new Error('Give exactly one of html, source_path, frames or edits')
        }
        const id = args.id === undefined || args.id === null || args.id === '' ? undefined : String(args.id)
        const title = String(args.title ?? '')
        let result: { id: string; version: number; created: boolean }
        if (hasEdits) {
          if (!id) throw new Error('edits needs the id of the canvas to change')
          if (!Array.isArray(args.edits)) throw new Error('edits must be a list of {old_str, new_str}')
          const frame = typeof args.frame === 'string' && args.frame ? args.frame : undefined
          result = publishEdits(dataDir, { id, edits: args.edits as TextEdit[], frame, title, publisher: publisherOf(instanceId) })
        } else if (hasFrames) {
          if (!Array.isArray(args.frames)) throw new Error('frames must be a list of {name, html, ...}')
          result = publishCanvas(dataDir, { title, frames: args.frames as CanvasFrameInput[], kind: args.kind === 'deck' ? 'deck' : 'board', id, projectRoot: cwd, publisher: publisherOf(instanceId) })
        } else {
          const html = hasHtml ? (args.html as string) : readSourceFile(cwd, args.source_path as string)
          result = publishCanvas(dataDir, { title, html, id, projectRoot: cwd, publisher: publisherOf(instanceId) })
        }
        const { id: canvasId, version, created } = result
        const url = canvasUrl(canvasId)
        return [
          `${created ? 'Created' : 'Updated'} canvas ${canvasId}, version ${version}.`,
          `URL: ${url}`,
          await show(opener, url),
          `Publish again with id "${canvasId}" to change it${hasFrames ? ' (edits with `frame` change one option)' : ''}.`,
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
        "Read a canvas page's HTML (the latest version, or a given one), to edit it and publish again with the " +
        'same id. For a board, without `frame` it lists the frames; give `frame` (its name) to read one.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' }, version: { type: 'number' }, frame: { type: 'string', description: 'Board frame name' } },
        required: ['id'],
      },
      handler: async (args) => {
        const id = requireString(args, 'id')
        const version = optionalVersion(args)
        const frame = typeof args.frame === 'string' && args.frame ? args.frame : undefined
        if (!frame) {
          // A board has no single page: list its frames instead of failing.
          const meta = readMeta(dataDir, id)
          const entry = meta && findVersion(meta, version)
          if (meta && entry && versionKind(entry) !== 'page') {
            const list = (entry.frames ?? []).map((f) => `- "${f.name}" ${f.width}x${f.height}${f.interactive ? ' (interactive)' : ''}`)
            return `Canvas ${meta.id} "${meta.title}", version ${entry.n} is a ${versionKind(entry)} of ${list.length} frame(s):\n${list.join('\n')}\nCall canvas_read again with \`frame\` set to a name to get its HTML.`
          }
        }
        const { html, version: n, meta, frame: found } = readCanvasHtml(dataDir, id, version, frame)
        return `Canvas ${meta.id} "${meta.title}", version ${n}${found ? `, frame "${found.name}"` : ''}:\n\n${html}`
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
