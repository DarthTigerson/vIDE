import { useMeetStore } from '@/stores/meetStore'
import { Meet } from './Meet'

// The Meet's browser panel tab. While the Meet fills the window the pages show
// there instead, so they are not drawn (and streamed) twice.
export function MeetPage({ sessionId }: { sessionId: string }) {
  const expanded = useMeetStore((s) => s.expandedId === sessionId)
  if (expanded) {
    return (
      <div className="flex h-full items-center justify-center bg-[#17181b] text-sm text-[#9a9ca3]">
        <button type="button" className="underline hover:text-[#e7e7e9]" onClick={() => useMeetStore.getState().setExpanded(null)}>
          This Meet fills the window. Bring it back here.
        </button>
      </div>
    )
  }
  return <Meet sessionId={sessionId} />
}
