import { existsSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from 'fs'
import { dirname, extname, resolve, sep } from 'path'
import type { CanvasFeature } from './context'
import { optionalVersion, requireString } from './context'

// vIDE Canvas: decks (slides shown one at a time) and exporting a deck or
// board. The deck itself is published with canvas_publish (kind "deck").

// Where an export may be written: inside `cwd` (symlinks resolved), a file
// whose extension is the format's. Creates missing folders on the way.
export function exportTargetPath(cwd: string, path: string, format: 'pdf' | 'pptx'): string {
  if (extname(path).toLowerCase() !== `.${format}`) throw new Error(`path must end in .${format}`)
  let realCwd: string
  try {
    realCwd = realpathSync(cwd)
  } catch {
    throw new Error(`The working directory ${cwd} does not exist`)
  }
  const target = resolve(realCwd, path)
  if (!target.startsWith(realCwd + sep)) throw new Error(`path "${path}" is outside the working directory`)
  // Create folders only after the lexical check, then re-check with symlinks resolved.
  mkdirSync(dirname(target), { recursive: true })
  const realDir = realpathSync(dirname(target))
  if (realDir !== realCwd && !realDir.startsWith(realCwd + sep)) throw new Error(`path "${path}" is outside the working directory`)
  if (existsSync(target) && lstatSync(target).isSymbolicLink()) throw new Error(`path "${path}" is a symbolic link`)
  return target
}

export const decks: CanvasFeature = {
  instructions:
    'For a presentation, slides or a deck, publish with canvas_publish `frames` and kind "deck": one frame per ' +
    'slide, each a complete 1280x720 HTML document (slides are shown one at a time, scaled to fit, with arrow ' +
    'keys, fullscreen and a speaker-notes panel), `notes` on a frame for speaker notes. canvas_export writes a ' +
    'deck or board to a .pdf (or a deck to a .pptx) inside the project when the user wants a file.',
  tools: ({ cwd, main }) => [
    {
      name: 'canvas_export',
      description:
        'Export a deck or board canvas to a file inside the working directory: format "pdf" (every slide or frame ' +
        'one page) or "pptx" (decks only: one picture per slide, with speaker notes). `path` must be inside the ' +
        'project and end in .pdf or .pptx. Needs a vIDE window to render. Defaults to the latest version.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Canvas id' },
          format: { type: 'string', enum: ['pdf', 'pptx'] },
          path: { type: 'string', description: 'Where to write it, relative to the working directory, ending in .pdf or .pptx' },
          version: { type: 'number', description: 'Version to export (default: latest)' },
        },
        required: ['id', 'format', 'path'],
      },
      handler: async (args) => {
        const id = requireString(args, 'id')
        const format = requireString(args, 'format')
        if (format !== 'pdf' && format !== 'pptx') throw new Error('format must be "pdf" or "pptx"')
        const path = requireString(args, 'path')
        const version = optionalVersion(args)
        if (!main) throw new Error('Exporting needs a vIDE window to render the pages; this session is not connected to one.')
        // Validate the destination before the slow render.
        exportTargetPath(cwd, path, format)
        const result = (await main.call('export', { id, format, ...(version === undefined ? {} : { version }) })) as { base64?: string }
        if (typeof result?.base64 !== 'string') throw new Error('vIDE did not return the export')
        const bytes = Buffer.from(result.base64, 'base64')
        const target = exportTargetPath(cwd, path, format)
        writeFileSync(target, bytes)
        return `Exported to ${target} (${bytes.length} bytes).`
      },
    },
  ],
}
