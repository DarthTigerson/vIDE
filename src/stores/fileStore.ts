import { create } from 'zustand'
import type { FileNode } from '@/types/index'
import { useEditorStore } from './editorStore'
import { useGitReposStore } from './gitReposStore'
import { useGitStore } from './gitStore'
import { useGitSettingsStore } from './gitSettingsStore'
import { findNodeByPath } from '@/components/Sidebar/treeUtils'
import { EMPTY_SELECTION, type Selection } from '@/lib/multiSelect'

function setNodeChildren(
  nodes: FileNode[],
  targetPath: string,
  children: FileNode[]
): FileNode[] {
  return nodes.map((node) => {
    if (node.path === targetPath) return { ...node, children }
    if (node.isDirectory && node.children) {
      return { ...node, children: setNodeChildren(node.children, targetPath, children) }
    }
    return node
  })
}

const LAST_ROOT_KEY = 'vide:lastProjectRoot'

interface FileState {
  projectRoot: string | null
  // False until launch has settled which project this window opens, if any:
  // until then a null projectRoot means "not known yet", not "none".
  rootResolved: boolean
  setRootResolved: () => void
  tree: FileNode[]
  selectedPath: string | null
  expandedPaths: Set<string>
  revealedPath: string | null
  // Cmd/Shift-click multi-selection (lib/multiSelect.ts); only acted on and
  // highlighted with two or more paths.
  treeSelection: Selection
  setTreeSelection: (selection: Selection) => void
  setRevealedPath: (path: string) => void
  clearRevealedPath: () => void
  restoreRoot: () => Promise<void>
  openFolder: () => Promise<void>
  openProjectAt: (root: string) => Promise<void>
  refreshTree: () => Promise<void>
  expandDir: (dirPath: string) => Promise<void>
  collapseDir: (dirPath: string) => void
  collapseAll: () => void
  select: (path: string) => void
  openRecentProject: (root: string) => Promise<void>
  rediscoverRepos: () => Promise<void>
  closeProject: () => void
}

export const useFileStore = create<FileState>((set, get) => {
  // Shared by openFolder (root chosen via dialog) and openRecentProject (root
  // chosen from the Recent Projects palette) — both replace this window's
  // project the same way: fresh tree, tabs reset, root persisted/watched.
  const switchToProject = async (root: string) => {
    const tree = await window.api.readDir(root)
    const previousRoot = get().projectRoot
    localStorage.setItem(LAST_ROOT_KEY, root)
    set({ projectRoot: root, tree, expandedPaths: new Set(), treeSelection: EMPTY_SELECTION })
    // Straight after the root changes, before anything awaits: the new
    // project's tabs are restored once its session loads (lib/editorSession.ts),
    // which a later reset would wipe — and resetting while the old root is
    // still current would save the empty editor over the old project's tabs.
    if (previousRoot !== null && previousRoot !== root) {
      useEditorStore.getState().resetForNewProject()
    }
    await discoverAndWatchRepos(root)
    window.api.fsWatchRoot(root)
    window.api.recentProjectsAdd(root)
    window.api.setWindowTitle(root)
  }

  // Shared by every place a project root gets set (dialog pick, recent
  // project, restore-on-launch, "open in new window"): discovers the repo
  // set for the new root (recursively, per the configured scan depth),
  // tells gitReposStore about it (which auto-selects), points the git file
  // watcher at whichever repo ends up selected instead of always the
  // project root, and fetches just that one repo up front. The rest stay
  // unloaded (name-only) until something actually needs them — the Git
  // panel's accordion sections and RepoPalette each refresh their repo
  // on mount — so merely opening a project with many nested repos doesn't
  // fire a git status/branch call per repo.
  const discoverAndWatchRepos = async (root: string) => {
    const depth = useGitSettingsStore.getState().repoScanDepth
    const repos = await window.api.gitDiscoverRepos(root, depth)
    useGitReposStore.getState().setRepos(repos)
    const selected = useGitReposStore.getState().selectedRepo
    window.api.gitWatchRoot(selected)
    if (selected) await useGitStore.getState().refresh(selected)
  }

  return {
  projectRoot: null,
  rootResolved: false,
  setRootResolved: () => set({ rootResolved: true }),
  tree: [],
  selectedPath: null,
  expandedPaths: new Set(),
  revealedPath: null,
  treeSelection: EMPTY_SELECTION,
  setTreeSelection: (selection) => set({ treeSelection: selection }),

  restoreRoot: async () => {
    const lastRoot = localStorage.getItem(LAST_ROOT_KEY)
    if (!lastRoot) return
    try {
      const tree = await window.api.readDir(lastRoot)
      set({ projectRoot: lastRoot, tree, expandedPaths: new Set(), treeSelection: EMPTY_SELECTION })
      await discoverAndWatchRepos(lastRoot)
      window.api.fsWatchRoot(lastRoot)
      window.api.setWindowTitle(lastRoot)
    } catch {
      localStorage.removeItem(LAST_ROOT_KEY)
    }
  },

  // Re-fetches the root listing and every currently-expanded directory, so a
  // change anywhere in the tree (including ones made outside the app) shows
  // up without collapsing folders the user already had open. Directories
  // that no longer exist are silently dropped from the expanded set.
  refreshTree: async () => {
    if (!get().projectRoot) return
    // The directory reads below are async, so the user can expand/collapse a
    // folder (or select a file, which expands its ancestors) while they're in
    // flight. Committing the result then would overwrite that with the
    // snapshot this pass started from, so a pass only commits if the expanded
    // set is still the one it read; otherwise it goes again with the new one.
    for (let attempt = 0; ; attempt++) {
      const { projectRoot, expandedPaths } = get()
      if (!projectRoot) return
      let tree = await window.api.readDir(projectRoot)

      const stillExpanded = new Set<string>()
      const byDepth = Array.from(expandedPaths).sort((a, b) => a.length - b.length)
      for (const dirPath of byDepth) {
        try {
          const children = await window.api.readDir(dirPath)
          tree = setNodeChildren(tree, dirPath, children)
          stillExpanded.add(dirPath)
        } catch {
          // directory was deleted/renamed externally — drop it
        }
      }
      if (get().expandedPaths === expandedPaths || attempt >= 2) {
        set({ tree, expandedPaths: stillExpanded })
        return
      }
    }
  },

  openFolder: async () => {
    const root = await window.api.openFolder()
    if (!root) return
    await switchToProject(root)
  },

  openRecentProject: async (root: string) => {
    await switchToProject(root)
  },

  openProjectAt: async (root: string) => {
    const tree = await window.api.readDir(root)
    set({ projectRoot: root, tree, expandedPaths: new Set(), treeSelection: EMPTY_SELECTION })
    await discoverAndWatchRepos(root)
    window.api.fsWatchRoot(root)
    window.api.setWindowTitle(root)
  },

  // Re-scan the current project for repos without resetting the window: picks
  // up a repo cloned after the project was opened. Updates the repo list
  // non-destructively (keeps the open set and selection) — see
  // gitReposStore.updateRepoList. The Show All Repos palette calls this on open.
  rediscoverRepos: async () => {
    const root = get().projectRoot
    if (!root) return
    try {
      const depth = useGitSettingsStore.getState().repoScanDepth
      const repos = await window.api.gitDiscoverRepos(root, depth)
      useGitReposStore.getState().updateRepoList(repos)
    } catch { /* transient scan failure — keep the current list */ }
  },

  // Also run for folders that are already open (Reveal in File Tree and
  // selecting a file both expand every ancestor). A fresh listing has no
  // `children` on its directories, so the subfolders the user already had
  // open under it carry their loaded children over, or they would stay in
  // expandedPaths but render empty.
  expandDir: async (dirPath: string) => {
    const listing = await window.api.readDir(dirPath)
    set((state) => {
      const previous = findNodeByPath(state.tree, dirPath)?.children
      const children = previous
        ? listing.map((node) => {
            const old = node.isDirectory ? previous.find((p) => p.path === node.path) : undefined
            return old?.children ? { ...node, children: old.children } : node
          })
        : listing
      return {
        tree: setNodeChildren(state.tree, dirPath, children),
        expandedPaths: new Set(state.expandedPaths).add(dirPath),
      }
    })
  },

  // Collapsing a folder also collapses every folder that was expanded inside
  // it. Otherwise reopening it re-fetches its children as fresh, unexpanded
  // nodes while the nested folder is still in expandedPaths — it would render
  // as open (chevron + icon) with nothing under it.
  collapseDir: (dirPath: string) => {
    set((state) => {
      const nestedPrefix = `${dirPath}/`
      const next = new Set<string>()
      for (const path of state.expandedPaths) {
        if (path !== dirPath && !path.startsWith(nestedPrefix)) next.add(path)
      }
      return { expandedPaths: next }
    })
  },

  collapseAll: () => set({ expandedPaths: new Set() }),

  select: (path: string) => set({ selectedPath: path }),

  // Purpose-built for "Reveal in File Tree" — deliberately separate from
  // selectedPath (dead state, never read) and from FileTree's activeFilePath
  // highlight (tracks the open editor tab): this just marks a location to
  // flash a ring around once its ancestor directories are expanded, cleared
  // the moment the user next interacts with the tree.
  setRevealedPath: (path: string) => set({ revealedPath: path }),
  clearRevealedPath: () => set({ revealedPath: null }),

  // "Soft" reset — drops back to the Select-a-project screen for this
  // window only. Deliberately leaves LAST_ROOT_KEY untouched, so a normal
  // relaunch still restores whatever project was open; this is just for
  // things like re-running the setup wizard against a clean slate.
  closeProject: () => {
    window.api.setWindowTitle('')
    window.api.fsWatchRoot(null)
    window.api.gitWatchRoot(null)
    useGitReposStore.getState().setRepos([])
    // Root cleared first so the reset isn't saved as this project's tabs.
    set({ projectRoot: null, tree: [], selectedPath: null, expandedPaths: new Set(), revealedPath: null, treeSelection: EMPTY_SELECTION })
    useEditorStore.getState().resetForNewProject()
  },
  }
})
