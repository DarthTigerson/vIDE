import { useEffect, useState } from 'react'
import { useFileStore } from '@/stores/fileStore'
import { useCoverNativeViews } from '@/lib/nativeViewCover'
import { playProjectOpen } from '@/lib/projectOpenTransition'

// Plays the opening animation whenever a project opens, however it was picked,
// while the "No project open" page is showing.
export function ProjectOpenTransition() {
  const [playing, setPlaying] = useState(false)
  // A restored browser tab would otherwise be drawn over all of it.
  useCoverNativeViews(playing)

  useEffect(() => {
    let stop: (() => void) | undefined
    const unsubscribe = useFileStore.subscribe((s, prev) => {
      if (prev.projectRoot || !s.projectRoot) return
      // Still on the page: stores notify before React renders the change.
      const home = document.querySelector<HTMLElement>('[data-editor-home]')
      if (!home?.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
      setPlaying(true)
      stop = playProjectOpen(home, s.projectRoot, () => setPlaying(false))
    })
    return () => { unsubscribe(); stop?.() }
  }, [])
  return null
}
