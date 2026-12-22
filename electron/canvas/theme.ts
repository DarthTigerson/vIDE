// vIDE's current theme colours, so built-in canvas UI (the comments panel,
// viewers) looks like the app. The renderer sends them on every theme change
// (themeStore); the runtime script hands them to the page as
// window.__videTheme. Only known keys with plain colour values are kept: they
// end up inside a script and CSS.

const KEYS = ['bg', 'popover', 'tabBar', 'border', 'accent', 'fg', 'fgMuted', 'fgSubtle'] as const
export type CanvasTheme = Partial<Record<(typeof KEYS)[number], string>> & { dark?: boolean }

const COLOUR = /^(#[0-9a-f]{3,8}|rgba?\([0-9.,\s%]+\))$/i

let theme: CanvasTheme = {}

export function setCanvasTheme(next: unknown): void {
  if (!next || typeof next !== 'object') return
  const input = next as Record<string, unknown>
  const clean: CanvasTheme = { dark: input.dark === true }
  for (const key of KEYS) {
    const value = input[key]
    if (typeof value === 'string' && COLOUR.test(value.trim())) clean[key] = value.trim()
  }
  theme = clean
}

export function canvasTheme(): CanvasTheme {
  return theme
}
