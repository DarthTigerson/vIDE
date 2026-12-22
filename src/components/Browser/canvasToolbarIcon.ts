import { createElement, type ReactNode } from 'react'

// The browser tab chrome's icon look (BrowserTab.tsx): 13px, 24-unit box, 1.8 stroke.
export function toolbarIcon(...children: ReactNode[]): ReactNode {
  return createElement(
    'svg',
    { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    ...children
  )
}
