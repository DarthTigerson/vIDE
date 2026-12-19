import { existsSync, readFileSync, realpathSync } from 'fs'
import { basename, isAbsolute, relative, resolve } from 'path'
import { tmpdir } from 'os'

// Keeps agents' web pages inside vIDE: decides whether a shell command would
// open a page in a window outside it. Every agent is checked by this same
// function: Claude through a PreToolUse hook (claude.ts → BrowserBridge's
// /guard-command), Bridge directly in run_command.
//
// It reads the command, not what the command goes on to do, so a window opened
// from inside a script or binary isn't caught. Anything it can't make sense of
// is allowed: a missed window is a nuisance, a wrongly blocked command stops
// the user's work.

const HOW_TO =
  "Open it in vIDE's browser instead: use the browser_* tools (browser_navigate, browser_screenshot), " +
  'or if they are unavailable run plain `open <url or .html file>`, which vIDE routes to its own browser.'

const HEADLESS_HINT =
  ' If you only need to render or measure something, run it without a visible window (`show: false` in Electron, `--headless` in a browser).'

const BROWSER_APPS =
  /^(google[ -]chrome|chrome|chromium|safari|firefox|microsoft[ -]edge|brave([ -]browser)?|arc|opera|vivaldi)([ -](stable|beta|dev|canary|browser|nightly|developer edition|technology preview))*(\.app)?$/i
const BROWSER_BUNDLE_IDS = /^(com\.google\.chrome|com\.apple\.safari|org\.mozilla\.firefox|com\.microsoft\.edgemac|com\.brave\.browser|company\.thebrowser\.browser)/i
const PAGE = /^(https?:\/\/|localhost(:\d+)?(\/|$))|\.x?html?([?#].*)?$/i
const NO_WINDOW_FLAG = /^--?(headless(=.*)?|version|help)$/i

const isBrowser = (name: string): boolean => BROWSER_APPS.test(name) || BROWSER_BUNDLE_IDS.test(name)

// Splits a shell command line into simple commands of unquoted words. Only as
// much shell as the check needs: quotes, escapes, comments, separators and
// heredocs (whose bodies are data, not commands).
export function splitCommands(input: string): string[][] {
  const commands: string[][] = []
  let words: string[] = []
  let word: string | null = null
  const heredocs: { end: string; stripTabs: boolean }[] = []
  let heredocNext: { stripTabs: boolean } | null = null
  const endWord = () => {
    if (word === null) return
    if (heredocNext) heredocs.push({ end: word, stripTabs: heredocNext.stripTabs })
    else words.push(word)
    heredocNext = null
    word = null
  }
  const endCommand = () => {
    endWord()
    if (words.length) commands.push(words)
    words = []
  }
  for (let i = 0; i < input.length; i++) {
    const c = input[i]
    if (c === '\\') {
      i++
      if (input[i] !== '\n') word = (word ?? '') + (input[i] ?? '')
    } else if (c === "'") {
      const end = input.indexOf("'", i + 1)
      word = (word ?? '') + input.slice(i + 1, end === -1 ? undefined : end)
      if (end === -1) break
      i = end
    } else if (c === '"') {
      word = word ?? ''
      for (i++; i < input.length && input[i] !== '"'; i++) {
        if (input[i] === '\\' && /["\\$`\n]/.test(input[i + 1] ?? '')) i++
        word += input[i]
      }
    } else if (c === '#' && word === null) {
      while (i + 1 < input.length && input[i + 1] !== '\n') i++
    } else if (input.startsWith('<<<', i)) {
      endWord()
      i += 2
    } else if (input.startsWith('<<', i)) {
      endWord()
      i++
      const stripTabs = input[i + 1] === '-'
      if (stripTabs) i++
      heredocNext = { stripTabs }
    } else if (c === '\n') {
      endCommand()
      for (const { end, stripTabs } of heredocs.splice(0)) {
        while (i < input.length) {
          const eol = input.indexOf('\n', i + 1)
          const line = input.slice(i + 1, eol === -1 ? undefined : eol)
          i = eol === -1 ? input.length : eol
          if ((stripTabs ? line.replace(/^\t+/, '') : line) === end) break
        }
      }
    } else if (c === '&' && (input[i + 1] === '>' || input[i - 1] === '>')) {
      endWord() // part of a redirect (&>, 2>&1), not a separator
    } else if (/[;&|()`]/.test(c)) {
      endCommand()
    } else if (/\s/.test(c)) {
      endWord()
    } else {
      word = (word ?? '') + c
    }
  }
  endCommand()
  return commands
}

// Words that run the command after them, with the flags that take a value.
const WRAPPERS: Record<string, RegExp> = {
  env: /^-[uCS]$/, sudo: /^-[ugpC]$/, nohup: /^$/, time: /^$/, exec: /^-a$/, command: /^$/, nice: /^-n$/,
  timeout: /^-[ks]$/, gtimeout: /^-[ks]$/, caffeinate: /^-[tw]$/, npx: /^(-p|--package)$/, bunx: /^$/, pnpx: /^$/,
  if: /^$/, then: /^$/, else: /^$/, do: /^$/, while: /^$/, until: /^$/, '!': /^$/, '{': /^$/,
}
const ASSIGNMENT = /^([A-Za-z_]\w*)=([\s\S]*)$/

function unwrap(words: string[], vars: Map<string, string>): string[] {
  let rest = words
  for (;;) {
    const assignment = rest[0]?.match(ASSIGNMENT)
    if (assignment) {
      vars.set(assignment[1], assignment[2])
      rest = rest.slice(1)
      continue
    }
    const name = rest[0] ?? ''
    if (name === 'export') {
      rest = rest.slice(1)
      continue
    }
    if ((name === 'npm' || name === 'pnpm' || name === 'yarn') && (rest[1] === 'exec' || rest[1] === 'dlx')) {
      rest = rest.slice(rest[2] === '--' ? 3 : 2)
      continue
    }
    const base = basename(name)
    if (!Object.hasOwn(WRAPPERS, base)) return rest
    // `command -v open` asks where a program is; it doesn't run it.
    if (base === 'command' && /^-[vV]$/.test(rest[1] ?? '')) return []
    const takesValue = WRAPPERS[base]
    rest = rest.slice(1)
    while (rest[0]?.startsWith('-')) rest = rest.slice(takesValue.test(rest[0]) ? 2 : 1)
    if (base.endsWith('timeout')) rest = rest.slice(1)
  }
}

const expand = (word: string, vars: Map<string, string>): string =>
  word.replace(/\$(?:\{(\w+)\}|(\w+))/g, (whole, a, b) => vars.get(a ?? b) ?? whole)

const realPath = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

const isInside = (path: string, dir: string): boolean => {
  const rel = relative(realPath(dir), realPath(path))
  return !rel.startsWith('..') && !isAbsolute(rel)
}

// Electron on a script outside the project is a throwaway preview window.
// Running the project itself (`electron .`) is ordinary development.
function isPreviewScript(args: string[], cwd: string, fullCommand: string): boolean {
  const target = args.find((a) => !a.startsWith('-'))
  if (!target || target.includes('$')) return false
  const path = resolve(cwd, target)
  const inTemp = [tmpdir(), '/tmp', '/private/tmp'].some((dir) => isInside(path, dir))
  if (isInside(path, cwd) || !inTemp) return false
  // Already windowless? The script may be written by this same command.
  const source = existsSync(path) && /\.[cm]?js$/.test(path) ? readFileSync(path, 'utf8') : ''
  return !/\bshow\s*:\s*(false|!1)\b/.test(source + fullCommand)
}

function check(command: string, cwd: string, vars: Map<string, string>, depth: number): string | null {
  for (const raw of splitCommands(command)) {
    const [program, ...args] = unwrap(raw, vars).map((w) => expand(w, vars))
    if (!program) continue
    const name = basename(program)

    if (/^(ba|z|da)?sh$/.test(name)) {
      const flag = args.findIndex((a) => /^-[a-z]*c$/.test(a))
      const nested = flag !== -1 && depth < 3 ? check(args[flag + 1] ?? '', cwd, vars, depth + 1) : null
      if (nested) return nested
    } else if (name === 'open' || name === 'xdg-open') {
      const appFlag = args.findIndex((a) => /^-[a-zA-Z]*[ab]$/.test(a))
      const app = appFlag === -1 ? null : basename(args[appFlag + 1] ?? '')
      const opensPage = args.some((a) => PAGE.test(a))
      const revealsOrEdits = args.some((a) => /^-[Rte]$/.test(a))
      if (args.some((a) => NO_WINDOW_FLAG.test(a)) || revealsOrEdits) continue
      // vIDE's own `open` (first on PATH) already routes pages, so only a call
      // that goes around it, or starts a browser with no page, gets out.
      const aroundShim = program.startsWith('/') && !program.includes('/vIDE')
      if (app !== null && isBrowser(app) && (aroundShim || !opensPage)) return `This opens ${app} outside vIDE. ${HOW_TO}`
      if (app === null && aroundShim && opensPage) return `This opens a page outside vIDE. ${HOW_TO}`
    } else if (isBrowser(name)) {
      if (!args.some((a) => NO_WINDOW_FLAG.test(a))) return `This opens ${name} outside vIDE. ${HOW_TO}${HEADLESS_HINT}`
    } else if (name === 'osascript') {
      const script = args.join('\n')
      const app = script.match(/\btell app(?:lication)? "([^"]+)"/i)?.[1]
      if (/\bopen location\b/i.test(script) || (app && isBrowser(app) && /\b(activate|open|make new)\b/i.test(script))) {
        return `This opens a page outside vIDE. ${HOW_TO}`
      }
    } else if (/^python[\d.]*$/.test(name)) {
      if (args[0] === '-m' && args[1] === 'webbrowser') return `This opens a page outside vIDE. ${HOW_TO}`
    } else if (name === 'playwright') {
      if (/^(open|cr|ff|wk)$/.test(args[0] ?? '')) return `This opens a page outside vIDE. ${HOW_TO}`
    } else if (/^electron(@.+)?$/i.test(name)) {
      if (isPreviewScript(args, cwd, command)) return `This opens an Electron window outside vIDE. ${HOW_TO}${HEADLESS_HINT}`
    }
  }
  return null
}

// The reason to give the agent when `command` must not run, or null to allow it.
export function blockedBrowserCommand(command: unknown, cwd: string): string | null {
  if (typeof command !== 'string') return null
  try {
    return check(command, cwd, new Map(), 0)
  } catch {
    return null
  }
}

// Claude Code's PreToolUse payload in, its "deny" answer out ({} = no opinion,
// so the user's own permission rules still apply).
export function guardHookResponse(payload: string): object {
  let input: { cwd?: unknown; tool_input?: { command?: unknown } }
  try {
    input = JSON.parse(payload)
  } catch {
    return {}
  }
  const reason = blockedBrowserCommand(input?.tool_input?.command, typeof input?.cwd === 'string' ? input.cwd : '/')
  if (!reason) return {}
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }
}
