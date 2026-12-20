import type { FileNode } from '@/types/index'

export function findNodeByPath(nodes: FileNode[], path: string): FileNode | null {
  for (const node of nodes) {
    if (node.path === path) return node
    if (node.children) {
      const found = findNodeByPath(node.children, path)
      if (found) return found
    }
  }
  return null
}

export function isExternalFileDrag(dataTransfer: DataTransfer | null | undefined): boolean {
  return !!dataTransfer && Array.from(dataTransfer.types ?? []).includes('Files')
}

// A drag of a multi-selection carries every path as a JSON array; a single
// row's drag carries just its path as text/plain.
export const TREE_PATHS_DRAG_TYPE = 'application/x-vide-paths'

export function readDraggedTreePaths(dataTransfer: DataTransfer): string[] {
  if (Array.from(dataTransfer.types ?? []).includes(TREE_PATHS_DRAG_TYPE)) {
    try {
      const paths: unknown = JSON.parse(dataTransfer.getData(TREE_PATHS_DRAG_TYPE))
      if (Array.isArray(paths)) return paths.filter((p): p is string => typeof p === 'string')
    } catch {
      // Fall through to the single path.
    }
  }
  const path = dataTransfer.getData('text/plain')
  return path ? [path] : []
}
