import type { CanvasFeature } from './context'

// vIDE Canvas: boards. No tools of their own: canvas_publish takes `frames`.
export const boards: CanvasFeature = {
  tools: () => [],
  instructions:
    'When the user asks for options, examples, variants, alternatives or a comparison, publish a BOARD: ' +
    'canvas_publish with `frames`, one frame per option, each a complete HTML document with a clear name. The ' +
    'user sees them side by side on a zoomable board and presses Play on the one they want to try; mark frames ' +
    'they should click around in with interactive: true. Set width and height for phone or small-widget ' +
    'frames. To change one option later use canvas_publish with the id, `frame` and `edits`; to change one ' +
    'part of any page use `edits` too, instead of sending the whole page again.',
}
