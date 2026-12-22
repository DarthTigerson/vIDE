import { join } from 'path'
import { readFileSync } from 'fs'
import { registerCanvasApi, apiError } from './api'
import { canvasDir, isValidCanvasId, realFileInside } from './store'

// GET /_api/ds/<dsId>/tokens.css: the tokens of a design system canvas
// (template "design-system"), so any canvas can link them from its own origin:
//   <link rel="stylesheet" href="/_api/ds/<dsId>/tokens.css">
// Public: it is a stylesheet of design tokens, read from another origin.
export function registerDesignSystemRoute(): void {
  registerCanvasApi(
    'ds',
    (request, { dataDir }) => {
      const [dsId, file] = request.path
      if (request.path.length !== 2 || file !== 'tokens.css' || !isValidCanvasId(dsId)) return apiError('Not found', 404)
      const assets = join(canvasDir(dataDir, dsId), 'assets')
      const real = realFileInside(assets, join(assets, 'tokens.css'))
      // Only a design system has tokens.json next to it.
      const marker = realFileInside(assets, join(assets, 'tokens.json'))
      if (!real || !marker) return apiError('Not a design system', 404)
      return new Response(readFileSync(real), {
        headers: { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
      })
    },
    { public: true }
  )
}
