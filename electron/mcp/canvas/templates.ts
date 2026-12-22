import type { CanvasFeature } from './context'
import { publisherOf, requireString, show } from './context'
import { canvasUrl } from '../../canvas/resolve'
import { publishCanvas, writeAsset } from '../../canvas/store'
import { TEMPLATE_DOCS, TEMPLATE_NAMES, buildTemplate, isTemplateName, loadDesignSystemRef } from '../../canvas/templates'

// vIDE Canvas: ready-made canvas types (document, dashboard, design system)
// generated from structured content by pure Node code.
export const templates: CanvasFeature = {
  instructions:
    'When the user asks for a document or report write-up, a dashboard or metrics page, or a design system, prefer canvas_from_template ' +
    '(canvas_templates lists the content each takes) over hand-writing the HTML. To keep a project\'s canvases consistent, make a design-system ' +
    'canvas once and pass its id as design_system to later canvas_from_template calls; a hand-written page can use it too with ' +
    '<link rel="stylesheet" href="/_api/ds/<design system id>/tokens.css"> and the --ds-color-<name>, --ds-space-<name>, --ds-radius-<name>, --ds-type-<name> variables.',
  tools: ({ dataDir, opener, cwd, instanceId }) => [
    {
      name: 'canvas_templates',
      description: 'List the ready-made canvas types canvas_from_template can build, with the exact content shape each expects and a small example.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () =>
        TEMPLATE_NAMES.map((name) => {
          const t = TEMPLATE_DOCS[name]
          return `${name}: ${t.summary}\ncontent: ${t.shape}\nexample: ${JSON.stringify(t.example)}`
        }).join('\n\n'),
    },
    {
      name: 'canvas_from_template',
      description:
        'Build a canvas from structured content and show it in a vIDE browser tab: a "document" (Markdown with a table of contents), a "dashboard" ' +
        '(stat tiles, charts, tables) or a "design-system" (colour, type, spacing and radius tokens other canvases can use). Without `id` a new canvas ' +
        'is created; with the id of an existing one it becomes its next version. `design_system` is the id of a design-system canvas whose tokens a ' +
        'document or dashboard should follow. See canvas_templates for each content shape.',
      inputSchema: {
        type: 'object',
        properties: {
          template: { type: 'string', enum: TEMPLATE_NAMES },
          title: { type: 'string', description: 'Page title and canvas name' },
          content: { type: 'object', description: 'Structured content; the shape depends on the template (see canvas_templates)' },
          id: { type: 'string', description: 'Existing canvas id, to publish a new version of it' },
          design_system: { type: 'string', description: 'Id of a design-system canvas to style a document or dashboard with' },
        },
        required: ['template', 'title', 'content'],
      },
      handler: async (args) => {
        const template = requireString(args, 'template')
        if (!isTemplateName(template)) throw new Error(`template must be one of: ${TEMPLATE_NAMES.join(', ')}`)
        const title = requireString(args, 'title')
        let content = args.content
        // Some clients send nested objects as a JSON string.
        if (typeof content === 'string') {
          try {
            content = JSON.parse(content)
          } catch {
            throw new Error('content must be an object (got text that is not JSON)')
          }
        }
        const dsId = typeof args.design_system === 'string' && args.design_system ? args.design_system : undefined
        if (dsId && template === 'design-system') throw new Error('design_system does not apply to a design-system canvas')
        const ds = dsId ? loadDesignSystemRef(dataDir, dsId) : null
        const built = buildTemplate(template, title, content, ds)
        const id = args.id === undefined || args.id === null || args.id === '' ? undefined : String(args.id)
        const { id: canvasId, version, created } = publishCanvas(dataDir, { title, html: built.html, id, projectRoot: cwd, publisher: publisherOf(instanceId) })
        for (const [path, text] of Object.entries(built.assets)) {
          writeAsset(dataDir, canvasId, path, Buffer.from(text, 'utf-8').toString('base64'), false)
        }
        const url = canvasUrl(canvasId)
        const lines = [`${created ? 'Created' : 'Updated'} ${template} canvas ${canvasId}, version ${version}.`, `URL: ${url}`, await show(opener, url)]
        if (template === 'design-system') {
          lines.push(`Use it: pass design_system "${canvasId}" to canvas_from_template, or link /_api/ds/${canvasId}/tokens.css from any canvas.`)
        }
        lines.push(`Publish again with id "${canvasId}" to change it.`)
        return lines.join('\n')
      },
    },
  ],
}
