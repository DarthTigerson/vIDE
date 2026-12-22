import { ipcMain } from 'electron'
import { deleteCanvas, isValidCanvasId, latestVersion, listCanvases } from './store'

export interface CanvasListItem {
  id: string
  title: string
  projectRoot: string
  updated: number
  versionCount: number
}

// Palette's Open/Delete Canvas. The MCP server writes canvases; main only
// lists and removes them.
export function registerCanvasHandlers(dataDir: string): void {
  ipcMain.handle('canvas:list', (): CanvasListItem[] =>
    listCanvases(dataDir).map((m) => ({
      id: m.id, title: m.title, projectRoot: m.projectRoot, updated: m.updated, versionCount: m.versions.length || latestVersion(m),
    }))
  )
  ipcMain.handle('canvas:delete', (_event, id: unknown): void => {
    if (!isValidCanvasId(id)) throw new Error('Invalid canvas id')
    deleteCanvas(dataDir, id)
  })
}
