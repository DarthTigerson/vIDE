import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { blockedBrowserCommand, guardHookResponse, splitCommands } from '../browserGuard'

const blocked = (command: string, cwd = '/Users/me/project') => blockedBrowserCommand(command, cwd) !== null

describe('blockedBrowserCommand', () => {
  it.each([
    '/usr/bin/open https://example.com',
    'cd site && /usr/bin/open index.html',
    '/usr/bin/open -a "Google Chrome" http://localhost:3000',
    'open -a Safari',
    'open -na "Google Chrome"',
    '"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" https://example.com',
    'google-chrome --new-window https://example.com &',
    'DEBUG=1 nohup firefox https://example.com',
    `osascript -e 'tell application "Safari" to open location "https://example.com"'`,
    'python3 -m webbrowser https://example.com',
    'npx playwright open https://example.com',
    `bash -lc '/usr/bin/open https://example.com'`,
    'if true; then /usr/bin/open https://example.com; fi',
    'cat > page.html <<EOF\n<p>hi</p>\nEOF\n/usr/bin/open page.html',
  ])('blocks %s', (command) => expect(blocked(command)).toBe(true))

  it.each([
    'open https://example.com', // vIDE's own `open`
    'open -a Safari https://example.com',
    'open .',
    '/usr/bin/open .',
    '/usr/bin/open -R page.html',
    'open -a Slack',
    'npm run dev',
    'npx electron .',
    'electron-vite dev',
    'npx playwright test --headed',
    'google-chrome --headless --screenshot https://example.com',
    'firefox --version',
    'command -v firefox',
    'which google-chrome',
    'grep -rn "/usr/bin/open https://example.com" src',
    'git commit -m "Stop /usr/bin/open https://example.com; firefox https://x.com"',
    'cat > notes.md <<EOF\n/usr/bin/open https://example.com\nEOF\nls',
    '# /usr/bin/open https://example.com\nls',
    `osascript -e 'tell application "Finder" to activate'`,
    'npm test 2>&1 | tail -5',
    'echo "unterminated',
    '',
  ])('allows %s', (command) => expect(blocked(command)).toBe(false))

  it('allows anything that is not a string', () => {
    expect(blockedBrowserCommand(undefined, '/')).toBeNull()
  })

  describe('Electron on a throwaway script', () => {
    let dir: string
    beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'vide-guard-')) })
    afterEach(() => rmSync(dir, { recursive: true, force: true }))

    it('blocks a visible window, also through a variable', () => {
      writeFileSync(join(dir, 'shot.js'), 'new BrowserWindow({ width: 900 })')
      expect(blocked(`npx electron ${dir}/shot.js`)).toBe(true)
      expect(blocked(`S=${dir}; (npx electron $S/shot.js 2>&1 & sleep 8)`)).toBe(true)
    })

    it('allows a hidden window, in the file or written by the same command', () => {
      writeFileSync(join(dir, 'shot.js'), 'new BrowserWindow({ show: false })')
      expect(blocked(`npx electron ${dir}/shot.js`)).toBe(false)
      expect(blocked(`cat > ${dir}/new.js <<E\nnew BrowserWindow({show:false})\nE\nnpx electron ${dir}/new.js`)).toBe(false)
    })

    it('allows a script inside the project, even when the project is in a temp folder', () => {
      writeFileSync(join(dir, 'main.js'), 'new BrowserWindow()')
      expect(blocked('electron main.js', dir)).toBe(false)
    })
  })
})

describe('splitCommands', () => {
  it('keeps redirects out of the command separators', () => {
    expect(splitCommands('a 2>&1 | b && c')).toEqual([['a', '2>', '1'], ['b'], ['c']])
  })
})

describe('guardHookResponse', () => {
  it('denies with a reason that names the alternative', () => {
    const out = guardHookResponse(JSON.stringify({ cwd: '/p', tool_input: { command: '/usr/bin/open https://example.com' } }))
    expect(out).toMatchObject({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' } })
    expect(JSON.stringify(out)).toContain('browser_navigate')
  })

  it('has no opinion on ordinary commands or a broken payload', () => {
    expect(guardHookResponse(JSON.stringify({ cwd: '/p', tool_input: { command: 'ls' } }))).toEqual({})
    expect(guardHookResponse('nope')).toEqual({})
    expect(guardHookResponse('null')).toEqual({})
  })
})
