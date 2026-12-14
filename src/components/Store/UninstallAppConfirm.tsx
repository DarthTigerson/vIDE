import { ConfirmActionModal } from '@/components/Git/ConfirmActionModal'
import { useStoreStore } from '@/stores/storeStore'

// The one "Uninstall X?" confirm for a store app, shared by the Store row,
// its right-click menu, the app page and the Settings panel. `onError` is for
// callers that don't already show storeStore's error for the app.
export function UninstallAppConfirm({ appId, name, onError, onClose }: {
  appId: string
  name: string
  onError?: (error: string) => void
  onClose: () => void
}) {
  const uninstall = useStoreStore((s) => s.uninstall)
  return (
    <ConfirmActionModal
      title={`Uninstall ${name}?`}
      message="Its settings stay, so reinstalling brings them back."
      confirmLabel="Uninstall"
      onConfirm={() => void uninstall(appId).then(() => {
        const error = useStoreStore.getState().errors[appId]
        if (error) onError?.(error)
      })}
      onClose={onClose}
    />
  )
}
