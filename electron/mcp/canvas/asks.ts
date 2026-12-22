import type { CanvasFeature } from './context'

// vIDE Canvas: a page asking Claude (window.vide.ask). No tools: it is a
// capability of the page itself.
export const asks: CanvasFeature = {
  tools: () => [],
  instructions:
    'A page can have Claude answer from the page: window.vide.ask(prompt, {system}) returns a promise of the answer ' +
    '(window.claude.complete(prompt) is the same). vIDE asks the user once per canvas, and every question uses their ' +
    'Claude account, so keep prompts small (20,000 characters at most, 20 per minute) and handle a rejected promise.',
}
