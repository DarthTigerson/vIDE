import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { isTrustedFolder } from '../claudeTrust'

let dir: string
const before = process.env.CLAUDE_CONFIG_DIR
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'trust-'))
  process.env.CLAUDE_CONFIG_DIR = dir
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = before
})

it('trusts a folder the user accepted, and the ones in it', async () => {
  writeFileSync(join(dir, '.claude.json'), JSON.stringify({ projects: { '/a/b': { hasTrustDialogAccepted: true }, '/a/c': { hasTrustDialogAccepted: false } } }))
  expect(await isTrustedFolder('/a/b')).toBe(true)
  expect(await isTrustedFolder('/a/b/deep')).toBe(true)
  expect(await isTrustedFolder('/a/c')).toBe(false)
  expect(await isTrustedFolder('/a')).toBe(false)
})

it('trusts nothing when Claude has no settings yet', async () => {
  expect(await isTrustedFolder('/a/b')).toBe(false)
})
