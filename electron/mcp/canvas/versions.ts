import type { CanvasFeature } from './context'
import { formatDate, optionalVersion, requireString, show } from './context'
import { isValidCanvasId, latestVersion, readMeta, restoreVersion, versionKind } from '../../canvas/store'

// vIDE Canvas: screenshots, version history and restore.
export const versions: CanvasFeature = {
  instructions:
    'After publishing something visual, call canvas_screenshot to check it renders as intended before telling the user ' +
    'it is done. canvas_versions lists a canvas\'s versions and canvas_restore brings an older one back as the newest.',
  tools: ({ dataDir, opener, main }) => [
    {
      name: 'canvas_screenshot',
      description:
        'Take a screenshot of a canvas page and see it. Use it after publishing to check the page renders as intended. ' +
        'On a board or deck name the `frame`. Size defaults to the frame\'s (or 1280x800), clamped to 200..2560.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Canvas id' },
          version: { type: 'integer', description: 'Version number; default the latest' },
          frame: { type: 'string', description: 'Frame name or slug (boards and decks)' },
          width: { type: 'integer', description: 'Viewport width in pixels' },
          height: { type: 'integer', description: 'Viewport height in pixels' },
        },
        required: ['id'],
      },
      handler: async (args) => {
        const id = requireString(args, 'id')
        if (!main) return 'Screenshots need a vIDE window; this session is not connected to one.'
        const payload: Record<string, unknown> = { id }
        const version = optionalVersion(args)
        if (version !== undefined) payload.version = version
        for (const key of ['frame', 'width', 'height']) if (args[key] !== undefined) payload[key] = args[key]
        const result = (await main.call('screenshot', payload)) as { png?: string }
        if (!result?.png) throw new Error('vIDE returned no screenshot')
        return {
          text: `Screenshot of canvas ${id}${version ? ` v${version}` : ''}${args.frame ? ` (${String(args.frame)})` : ''}.`,
          image: { data: result.png, mimeType: 'image/png' },
        }
      },
    },
    {
      name: 'canvas_versions',
      description: 'List a canvas\'s kept versions (number, date, kind, frame count), newest first.',
      inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'Canvas id' } }, required: ['id'] },
      handler: async (args) => {
        const id = requireString(args, 'id')
        const meta = isValidCanvasId(id) ? readMeta(dataDir, id) : null
        if (!meta) throw new Error(`No canvas ${id}`)
        const latest = latestVersion(meta)
        const lines = [...meta.versions].reverse().map((v) => {
          const kind = versionKind(v)
          const frames = kind === 'page' ? '' : `, ${v.frames?.length ?? 0} frames`
          return `v${v.n}${v.n === latest ? ' (latest)' : ''}: ${formatDate(v.created)}, ${kind}${frames}`
        })
        return `Canvas ${id} "${meta.title}", ${meta.versions.length} versions:\n${lines.join('\n')}`
      },
    },
    {
      name: 'canvas_restore',
      description: 'Bring an older version back: publishes a copy of it as the new latest version (history is kept).',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Canvas id' },
          version: { type: 'integer', description: 'Version number to restore' },
        },
        required: ['id', 'version'],
      },
      handler: async (args) => {
        const id = requireString(args, 'id')
        const version = optionalVersion(args)
        if (version === undefined) throw new Error('version is required')
        if (!isValidCanvasId(id)) throw new Error(`No canvas ${id}`)
        const n = restoreVersion(dataDir, id, version)
        const url = `vide-canvas://${id}/`
        return `Restored v${version} of canvas ${id} as version ${n}. ${await show(opener, url)}\n${url}`
      },
    },
  ],
}
