import { ipcMain } from 'electron'
import { writeFile } from 'fs/promises'
import { exportCanvas, exportFileStem, isExportFormat } from './exportOp'
import { resetPermissions } from './permissions'
import { setCanvasTheme } from './theme'
import { snapshotPng } from './snapshots'
import { deleteCanvas, findVersion, isValidCanvasId, latestVersion, listCanvases, readMeta, restoreVersion, setPinned, versionKind } from './store'
import { listShares, shareCanvas, stopShare } from './share'

export interface CanvasListItem {
  id: string
  title: string
  projectRoot: string
  updated: number
  versionCount: number
  pinned: boolean
  // Of the latest version, for the Canvas panel's rows.
  kind: 'page' | 'board' | 'deck'
  latest: number
  frameCount: number
  // Slug of the first frame of a board or deck; null for a page.
  firstFrame: string | null
}

export interface CanvasVersionsInfo {
  title: string
  pinned: boolean
  latest: number
  // Newest first.
  versions: { n: number; created: number; kind: 'page' | 'board' | 'deck'; frameCount: number }[]
}

// Palette's Open/Delete Canvas. The MCP server writes canvases; main only
// lists and removes them.
export function registerCanvasHandlers(dataDir: string): void {
  ipcMain.on('canvas:theme', (_event, theme: unknown) => setCanvasTheme(theme))
  ipcMain.handle('canvas:list', (): CanvasListItem[] =>
    listCanvases(dataDir).map((m) => {
      const version = findVersion(m)
      return {
        id: m.id, title: m.title, projectRoot: m.projectRoot, updated: m.updated, versionCount: m.versions.length || latestVersion(m), pinned: !!m.pinned,
        kind: versionKind(version), latest: latestVersion(m), frameCount: version?.frames?.length ?? 0, firstFrame: version?.frames?.[0]?.slug ?? null,
      }
    })
  )
  // The Canvas panel's thumbnail of a version: a page's own snapshot, or a
  // board/deck's first frame, as a data URL (the panel's window cannot load
  // vide-canvas://). Rendered once per version, then read from disk.
  ipcMain.handle('canvas:thumbnail', async (_event, id: unknown, version: unknown): Promise<string | null> => {
    if (!isValidCanvasId(id) || !Number.isInteger(version)) return null
    const meta = readMeta(dataDir, id)
    const entry = meta && findVersion(meta, version as number)
    if (!entry) return null
    const slug = versionKind(entry) === 'page' ? 'index' : entry.frames?.[0]?.slug
    if (!slug) return null
    const png = await snapshotPng(dataDir, id, entry.n, slug).catch(() => null)
    return png ? `data:image/png;base64,${png.toString('base64')}` : null
  })
  ipcMain.handle('canvas:delete', (_event, id: unknown): void => {
    if (!isValidCanvasId(id)) throw new Error('Invalid canvas id')
    stopShare(id)
    deleteCanvas(dataDir, id)
  })
  // Palette's Reset Canvas Permissions: one canvas, or all when no id.
  ipcMain.handle('canvas:resetPermissions', (_event, id?: unknown): void => {
    if (id === undefined || id === null) return resetPermissions(dataDir)
    if (!isValidCanvasId(id)) throw new Error('Invalid canvas id')
    resetPermissions(dataDir, id)
  })
  // The canvas toolbar's version picker and Restore button.
  ipcMain.handle('canvas:versions', (_event, id: unknown): CanvasVersionsInfo | null => {
    if (!isValidCanvasId(id)) throw new Error('Invalid canvas id')
    const meta = readMeta(dataDir, id)
    if (!meta) return null
    return {
      title: meta.title,
      pinned: !!meta.pinned,
      latest: latestVersion(meta),
      versions: meta.versions
        .map((v) => ({ n: v.n, created: v.created, kind: versionKind(v), frameCount: v.frames?.length ?? 0 }))
        .reverse(),
    }
  })
  ipcMain.handle('canvas:pin', (_event, id: unknown, pinned: unknown): void => {
    if (!isValidCanvasId(id)) throw new Error('Invalid canvas id')
    setPinned(dataDir, id, pinned === true)
  })
  ipcMain.handle('canvas:share', (_event, id: unknown) => {
    if (!isValidCanvasId(id)) throw new Error('Invalid canvas id')
    return shareCanvas(id)
  })
  ipcMain.handle('canvas:unshare', (_event, id: unknown): void => {
    if (!isValidCanvasId(id)) throw new Error('Invalid canvas id')
    stopShare(id)
  })
  ipcMain.handle('canvas:shares', () => listShares())
  ipcMain.handle('canvas:restore', (_event, id: unknown, n: unknown): number => {
    if (!isValidCanvasId(id)) throw new Error('Invalid canvas id')
    if (!Number.isInteger(n)) throw new Error('Invalid version')
    return restoreVersion(dataDir, id, n as number)
  })
  // The toolbar's Export: asks where to save, renders, writes. Null when cancelled.
  ipcMain.handle('canvas:export', async (event, id: unknown, version: unknown, format: unknown): Promise<string | null> => {
    if (!isValidCanvasId(id)) throw new Error('Invalid canvas id')
    if (!isExportFormat(format)) throw new Error('Invalid export format')
    const { dialog, BrowserWindow } = await import('electron')
    const meta = readMeta(dataDir, id)
    if (!meta) throw new Error('No such canvas')
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = {
      title: `Export as ${format === 'pdf' ? 'PDF' : 'PowerPoint'}`,
      defaultPath: `${exportFileStem(meta.title)}.${format}`,
      filters: [{ name: format === 'pdf' ? 'PDF' : 'PowerPoint', extensions: [format] }],
    }
    const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return null
    const result = await exportCanvas(dataDir, id, version === null ? undefined : version, format)
    await writeFile(picked.filePath, result.bytes)
    return picked.filePath
  })
}
