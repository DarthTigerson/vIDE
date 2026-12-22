import { registerCanvasApi, json, apiError, type CanvasApiContext } from './api'
import { registerDataRoutes } from './dataRoutes'
import { registerCommentRoutes } from './commentRoutes'
import { registerDesignSystemRoute } from './designSystems'
import { registerSnapshotRoute } from './snapshots'
import { registerGalleryHost } from './gallery'
import { configureShare } from './share'
import { registerScreenshotOp } from './screenshotOp'
import { registerAskRoute } from './ask'
import { registerExportOp } from './exportOp'
import { findVersion, latestVersion, readMeta, versionKind } from './store'

// Main-side wiring for vIDE Canvas features: /_api routes (api.ts), canvas
// ops (ops.ts) and IPC. main.ts calls registerCanvasFeatures once; a feature
// adds its own register function here.
export function registerCanvasFeatures(ctx: CanvasApiContext): void {
  registerManifestRoute()
  registerDataRoutes()
  registerCommentRoutes()
  registerDesignSystemRoute()
  registerSnapshotRoute()
  registerScreenshotOp(ctx.dataDir)
  registerGalleryHost()
  configureShare(ctx)
  registerAskRoute(ctx.dataDir)
  registerExportOp(ctx.dataDir)
  void ctx
}

// GET /_api/manifest?v=<n>: what the viewers and runtime need to know.
function registerManifestRoute(): void {
  registerCanvasApi('manifest', (request, { dataDir }) => {
    const meta = readMeta(dataDir, request.id)!
    const asked = Number(request.query.get('v')) || (request.version === 'latest' ? undefined : request.version)
    const entry = findVersion(meta, asked)
    if (!entry) return apiError('No such version', 404)
    return json({
      id: meta.id,
      title: meta.title,
      version: entry.n,
      latest: latestVersion(meta),
      kind: versionKind(entry),
      frames: entry.frames ?? [],
      versions: meta.versions.map((v) => ({ n: v.n, created: v.created, kind: versionKind(v) })),
    })
  })
}
