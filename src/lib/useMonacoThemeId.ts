import { useThemeStore, MONACO_THEMES } from '@/stores/themeStore'
import { useCustomThemeStore } from '@/stores/customThemeStore'
import { useDisplayStore } from '@/stores/displayStore'
import {
  glassMonacoThemeId, highContrastMonacoThemeId, glassHighContrastMonacoThemeId, MARIO_MODE_THEME_ID,
  CUSTOM_HIGH_CONTRAST_THEME_ID, CUSTOM_DEFAULT_THEME_ID, CUSTOM_TOKENS_THEME_ID,
} from '@/monacoThemes'

// The Monaco theme the editor uses, shared with anything else Monaco colours
// (code blocks in Claude's chat) so both follow the user's palette.
//
// Mario Mode always wins over Glass — ignoring the active theme (and its
// panel style) entirely is the whole point of turning it on. Default and
// Theme Colour Match ('high-contrast') both still follow Glass, and both
// use a CUSTOM_*_THEME_ID (kept up to date by the effects in Editor())
// instead of the per-family id when a custom theme is active, so the
// editor's background (Default) or derived syntax colours (Theme Colour
// Match) reflect that theme's own colours.
export function useMonacoThemeId(): string {
  const themeId = useThemeStore((s) => s.theme)
  const panelStyle = useDisplayStore((s) => s.panelStyle)
  const editorColorScheme = useDisplayStore((s) => s.editorColorScheme)
  const activeCustomId = useCustomThemeStore((s) => s.activeId)
  return editorColorScheme === 'mario-mode'
    ? MARIO_MODE_THEME_ID
    : editorColorScheme === 'custom'
    ? CUSTOM_TOKENS_THEME_ID
    : editorColorScheme === 'high-contrast'
    ? (activeCustomId ? CUSTOM_HIGH_CONTRAST_THEME_ID : (panelStyle === 'glass' ? glassHighContrastMonacoThemeId(themeId) : highContrastMonacoThemeId(themeId)))
    : activeCustomId
    ? CUSTOM_DEFAULT_THEME_ID
    : panelStyle === 'glass' ? glassMonacoThemeId(themeId) : MONACO_THEMES[themeId]
}
