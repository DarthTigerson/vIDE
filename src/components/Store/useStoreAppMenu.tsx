import { useState } from 'react'
import { useAppContribStore } from '@/apps/appContribStore'
import { useStoreStore, findStoreApp } from '@/stores/storeStore'
import { useEditorStore } from '@/stores/editorStore'
import { usePeekEventStore } from '@/stores/peekEventStore'
import { hasUpdate } from '@/lib/storeUpdates'
import { buildStoreAppPath } from '@/components/Settings/paths'
import { UninstallAppConfirm } from './UninstallAppConfirm'

// Store failures have no place of their own on the Settings surfaces.
export function peekStoreError(appId: string): void {
  const error = useStoreStore.getState().errors[appId]
  if (error) usePeekEventStore.getState().show(error, 'info')
}

// The Open in Store / Update / Uninstall items for an installed app, shared by
// the Settings panel and Agent Tooling. Each is undefined when it can't apply:
// not in the catalog, no update, a dev app, or a request running. Render
// `confirm` next to the menu: it is the uninstall question.
export function useStoreAppMenu(appId: string, name: string) {
  const installed = useAppContribStore((s) => s.apps.find((a) => a.id === appId))
  const listing = useStoreStore((s) => findStoreApp(s.registry, appId))
  const busy = useStoreStore((s) => !!s.busy[appId])
  const [confirming, setConfirming] = useState(false)

  const canUpdate = !busy && hasUpdate(listing ?? undefined, installed)
  const canUninstall = !busy && !!installed && installed.source !== 'dev'

  return {
    listing,
    actions: {
      onOpenInStore: listing
        ? () => useEditorStore.getState().openTab({ path: buildStoreAppPath(appId), content: '', dirty: false })
        : undefined,
      onUpdate: canUpdate
        ? () => void useStoreStore.getState().install(appId).then(() => peekStoreError(appId))
        : undefined,
      onUninstall: canUninstall ? () => setConfirming(true) : undefined,
    },
    confirm: confirming && (
      <UninstallAppConfirm
        appId={appId}
        name={installed?.name ?? name}
        onError={() => peekStoreError(appId)}
        onClose={() => setConfirming(false)}
      />
    ),
  }
}
