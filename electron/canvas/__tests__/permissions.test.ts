import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  planPermission, rememberedAnswer, readPermissions, rememberPermission, resetPermissions,
  registerCanvasPermissions, canvasIdFromUrl,
} from '../permissions'
import { publishCanvas, canvasDir } from '../store'

let dir: string
let id: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-perm-'))
  id = publishCanvas(dir, { title: 'Cam page', html: 'x' }).id
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('planPermission', () => {
  it('lets other origins through unchanged', () => {
    expect(planPermission('media', 'https://example.com/', ['video'])).toEqual({ kind: 'other-origin' })
    expect(planPermission('anything', undefined)).toEqual({ kind: 'other-origin' })
  })
  it('parses the canvas id and rejects non-id hosts', () => {
    expect(canvasIdFromUrl(`vide-canvas://${id}/x?y`)).toBe(id)
    expect(planPermission('geolocation', 'vide-canvas://gallery/')).toEqual({ kind: 'deny' })
    expect(planPermission('geolocation', 'vide-canvas://..%2f/')).toEqual({ kind: 'deny' })
  })
  it('prompts for device permissions, allows clipboard writes and fullscreen, denies the rest', () => {
    const url = `vide-canvas://${id}/`
    expect(planPermission('media', url, ['video', 'audio'])).toMatchObject({ kind: 'prompt', keys: ['camera', 'microphone'] })
    expect(planPermission('media', url, ['audio'])).toMatchObject({ kind: 'prompt', keys: ['microphone'] })
    expect(planPermission('media', url, [])).toEqual({ kind: 'deny' })
    for (const p of ['geolocation', 'notifications', 'clipboard-read', 'display-capture']) {
      expect(planPermission(p, url)).toMatchObject({ kind: 'prompt', id })
    }
    expect(planPermission('clipboard-sanitized-write', url)).toEqual({ kind: 'allow' })
    expect(planPermission('fullscreen', url)).toEqual({ kind: 'allow' })
    expect(planPermission('midi', url)).toEqual({ kind: 'deny' })
  })
  it('combines remembered answers', () => {
    expect(rememberedAnswer({}, ['camera'])).toBeUndefined()
    expect(rememberedAnswer({ camera: 'allow' }, ['camera', 'microphone'])).toBeUndefined()
    expect(rememberedAnswer({ camera: 'allow', microphone: 'deny' }, ['camera', 'microphone'])).toBe(false)
    expect(rememberedAnswer({ camera: 'allow', microphone: 'allow' }, ['camera', 'microphone'])).toBe(true)
  })
})

describe('registerCanvasPermissions', () => {
  function setup(answer: 'allow' | 'deny') {
    let request: any
    let check: any
    registerCanvasPermissions(
      { setPermissionRequestHandler: (h) => { request = h }, setPermissionCheckHandler: (h) => { check = h } },
      dir, vi.fn(async () => answer)
    )
    const ask = (permission: string, url: string, details: any = {}) =>
      new Promise<boolean>((resolve) => request(null, permission, resolve, { requestingUrl: url, ...details }))
    return { ask, check: (p: string, url: string, d: any = {}) => check(null, p, url, d) }
  }

  it('asks once, remembers, and the check handler reports it', async () => {
    const { ask, check } = setup('allow')
    const url = `vide-canvas://${id}/`
    expect(check('geolocation', url)).toBe(false)
    expect(await ask('geolocation', url)).toBe(true)
    expect(readPermissions(dir, id).geolocation).toBe('allow')
    expect(check('geolocation', url)).toBe(true)
  })
  it('remembers a refusal', async () => {
    const { ask, check } = setup('deny')
    const url = `vide-canvas://${id}/`
    expect(await ask('media', url, { mediaTypes: ['video'] })).toBe(false)
    expect(readPermissions(dir, id).camera).toBe('deny')
    expect(check('media', url, { mediaType: 'video' })).toBe(false)
  })
  it('keeps allowing other sites', async () => {
    const { ask, check } = setup('deny')
    expect(await ask('geolocation', 'https://example.com/')).toBe(true)
    expect(check('geolocation', 'https://example.com')).toBe(true)
  })
})

describe('resetPermissions', () => {
  it('clears one canvas or all', () => {
    const other = publishCanvas(dir, { title: 'B', html: 'y' }).id
    rememberPermission(dir, id, 'ask', 'allow')
    rememberPermission(dir, other, 'camera', 'deny')
    resetPermissions(dir, id)
    expect(existsSync(join(canvasDir(dir, id), 'permissions.json'))).toBe(false)
    expect(readPermissions(dir, other).camera).toBe('deny')
    resetPermissions(dir)
    expect(readPermissions(dir, other)).toEqual({})
    expect(() => resetPermissions(dir, '../x')).toThrow(/Invalid canvas id/)
  })
})
