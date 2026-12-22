import { useMeetStore } from '@/stores/meetStore'
import { useCoverNativeViews } from '@/lib/nativeViewCover'
import { Meet } from './Meet'

// The Meet filling the whole vIDE window (not OS fullscreen): a layer over the
// main layout, left with the Exit button or Esc. Rendered once by App.
export function MeetExpandedHost() {
  const id = useMeetStore((s) => s.expandedId)
  // A browser tab's native view would otherwise draw over it.
  useCoverNativeViews(!!id)
  if (!id) return null
  return (
    <div className="fixed inset-0 z-[150] bg-[#17181b]" role="dialog" aria-label="Agent Meet">
      <Meet sessionId={id} expanded />
    </div>
  )
}
