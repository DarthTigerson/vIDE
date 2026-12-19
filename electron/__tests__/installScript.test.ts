import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

// Runs the real install.sh with stand-in commands, and with /Applications
// rewritten to a temp folder so it can't touch an installed vIDE.
const SCRIPT = readFileSync(join(__dirname, '../../install.sh'), 'utf8')

let dir: string
let apps: string

const stub = (name: string, body: string) => {
  const file = join(dir, 'bin', name)
  writeFileSync(file, `#!/bin/bash\n${body}\n`)
  chmodSync(file, 0o755)
}

// curl: a redirect then a 1000-byte file for the size request; the download
// itself arrives in two halves.
const CURL = `
for a in "$@"; do case "$a" in -fsSIL) printf 'content-length: 0\\r\\nContent-Length: 1000\\r\\n'; exit 0;; esac; done
out="\${@: -1}"
head -c 500 /dev/zero >"$out"; sleep 1; head -c 500 /dev/zero >>"$out"`

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vide-install-'))
  apps = join(dir, 'Applications')
  mkdirSync(join(dir, 'bin'))
  mkdirSync(join(apps, 'vIDE.app'), { recursive: true })
  writeFileSync(join(apps, 'vIDE.app/version'), 'old')
  stub('uname', '[ "$1" = -s ] && echo Darwin || echo arm64')
  stub('curl', CURL)
  stub('unzip', 'mkdir -p "$4/vIDE.app"; echo new >"$4/vIDE.app/version"')
  stub('xattr', 'exit 0')
  stub('open', `echo opened >"${dir}/opened"`)
})

afterEach(() => {
  chmodSync(apps, 0o755)
  rmSync(dir, { recursive: true, force: true })
})

function install(env: Record<string, string> = { VIDE_NO_LAUNCH: '1', VIDE_PROGRESS: '1' }) {
  const script = SCRIPT.replaceAll('/Applications', apps)
  const result = spawnSync('/bin/bash', [], {
    input: script,
    encoding: 'utf8',
    env: { PATH: `${join(dir, 'bin')}:/usr/bin:/bin`, HOME: dir, TMPDIR: dir, ...env },
  })
  return { code: result.status, lines: result.stdout.trim().split('\n').map((l) => l.replaceAll(apps, '/Applications')), err: result.stderr }
}
const installed = () => readFileSync(join(apps, 'vIDE.app/version'), 'utf8').trim()

describe('install.sh', () => {
  it('reports the percentage and each stage, and leaves launching to vIDE', () => {
    const { code, lines, err } = install()
    expect(err).toBe('')
    expect(code).toBe(0)
    expect(lines.filter((l) => !l.startsWith('Progress'))).toEqual([
      'Downloading vIDE...', 'Unpacking vIDE...', 'Installing to /Applications...', 'vIDE installed.',
    ])
    expect(lines).toContain('Progress: 50%')
    expect(lines[lines.indexOf('Unpacking vIDE...') - 1]).toBe('Progress: 100%')
    expect(installed()).toBe('new')
    expect(existsSync(join(dir, 'opened'))).toBe(false)
  })

  it('prints no percentages in a plain terminal install, and opens the app', () => {
    const { code, lines } = install({})
    expect(code).toBe(0)
    expect(lines.some((l) => l.startsWith('Progress'))).toBe(false)
    expect(existsSync(join(dir, 'opened'))).toBe(true)
  })

  it('still downloads when the size cannot be read', () => {
    stub('curl', 'for a in "$@"; do [ "$a" = -fsSIL ] && exit 22; done; echo x >"${@: -1}"')
    const { code, lines } = install()
    expect(code).toBe(0)
    expect(lines.some((l) => l.startsWith('Progress'))).toBe(false)
    expect(installed()).toBe('new')
  })

  it('fails without touching the installed app when the download fails', () => {
    stub('curl', 'for a in "$@"; do [ "$a" = -fsSIL ] && { echo "content-length: 1000"; exit 0; }; done; exit 22')
    const { code, lines } = install()
    expect(code).toBe(22)
    expect(lines).not.toContain('Progress: 100%')
    expect(lines).not.toContain('Unpacking vIDE...')
    expect(installed()).toBe('old')
  })

  it('reports Installing only once the password is accepted', () => {
    chmodSync(apps, 0o555)
    // Stands in for macOS: asks, then runs the swap with the needed rights.
    stub('osascript', `sleep 0.3; chmod 755 "${apps}"; cmd="\${2#do shell script \\"}"; eval "\${cmd%\\" with*}"; sleep 0.4`)
    const { code, lines } = install()
    expect(code).toBe(0)
    expect(lines.slice(-3)).toEqual([
      'Administrator rights are required to update vIDE in /Applications.', 'Installing to /Applications...', 'vIDE installed.',
    ])
    expect(installed()).toBe('new')
  })

  it('leaves the installed app alone when the password is declined', () => {
    chmodSync(apps, 0o555)
    stub('osascript', 'exit 1')
    const { code, lines, err } = install()
    expect(code).toBe(1)
    expect(lines).not.toContain('Installing to /Applications...')
    expect(err).toContain('Update cancelled: administrator rights are required.')
    expect(installed()).toBe('old')
  })
})
