import { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { clampToViewport } from '@/components/ui/clampToViewport'
import { MenuButton, MenuDivider } from '@/components/ui/MenuItems'
import { useCoverNativeViews } from '@/lib/nativeViewCover'

// Right-click menu on an All Apps row: put the app on the bar or take it off,
// open its settings page, and turn it off (omitted for apps without an Enable
// switch) or, on a Disabled row, back on. Also the menu of a store app's row in
// the Settings panel (open in Store, update, uninstall).
export function AllAppsContextMenu({ x, y, favorite, onToggleFavorite, onSettings, onOpenInStore, onUpdate, onDisable, onUninstall, onEnable, onClose }: {
  x: number
  y: number
  // Omitted on Disabled rows, which can't go on the bar.
  favorite?: boolean
  onToggleFavorite?: () => void
  // Omitted for an app with no settings page.
  onSettings?: () => void
  onOpenInStore?: () => void
  // Omitted when the app has no update.
  onUpdate?: () => void
  onDisable?: () => void
  onUninstall?: () => void
  onEnable?: () => void
  onClose: () => void
}) {
  useCoverNativeViews()
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const close = () => onClose()
    const closeOnEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('click', close)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [onClose])

  useLayoutEffect(() => {
    if (!menuRef.current) return
    const rect = menuRef.current.getBoundingClientRect()
    const clamped = clampToViewport(x, y, rect.width, rect.height)
    menuRef.current.style.left = `${clamped.x}px`
    menuRef.current.style.top = `${clamped.y}px`
  }, [x, y])

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      className="fixed z-[200] w-40 rounded-sm border border-border bg-popover p-1 shadow-2xl shadow-black/50"
      style={{ left: x, top: y }}
      onClick={(e) => e.stopPropagation()}
    >
      {onToggleFavorite && (
        <MenuButton onClick={() => { onToggleFavorite(); onClose() }}>{favorite ? 'Unfavorite' : 'Favorite'}</MenuButton>
      )}
      {onEnable && <MenuButton onClick={() => { onEnable(); onClose() }}>Enable</MenuButton>}
      {onSettings && <MenuButton onClick={() => { onSettings(); onClose() }}>Settings</MenuButton>}
      {onOpenInStore && <MenuButton onClick={() => { onOpenInStore(); onClose() }}>Open in Store</MenuButton>}
      {onUpdate && <MenuButton onClick={() => { onUpdate(); onClose() }}>Update</MenuButton>}
      {onDisable && (
        <>
          <MenuDivider />
          <MenuButton danger onClick={() => { onDisable(); onClose() }}>Disable</MenuButton>
        </>
      )}
      {onUninstall && (
        <>
          <MenuDivider />
          <MenuButton danger onClick={() => { onUninstall(); onClose() }}>Uninstall</MenuButton>
        </>
      )}
    </div>,
    document.body
  )
}
