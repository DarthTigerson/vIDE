import { existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { canvasDir, canvasRoot, isValidCanvasId, readMeta } from './store'

// Per-canvas permissions: asking Claude (ask.ts) and the device permissions a
// page can ask the browser for (camera, microphone, location, notifications,
// clipboard read, screen capture). The user decides once per canvas in a
// native dialog; the answer lives in userData/canvas/<id>/permissions.json.
// Pure logic and file access here; electron is only imported lazily so node
// tests can import this module.
//
// Downloads: the browser tabs' session has no will-download handler, so
// Electron's default (a save dialog with the page's suggested file name)
// already serves <a download href="blob:...">. Nothing to add.

export type PermissionKey =
  | 'ask' | 'camera' | 'microphone' | 'geolocation' | 'notifications' | 'clipboard-read' | 'display-capture'
export type Decision = 'allow' | 'deny'
export type CanvasPermissions = Partial<Record<PermissionKey, Decision>> & { updated?: number }

const KEYS: PermissionKey[] = ['ask', 'camera', 'microphone', 'geolocation', 'notifications', 'clipboard-read', 'display-capture']

function permissionsPath(dataDir: string, id: string): string {
  return join(canvasDir(dataDir, id), 'permissions.json')
}

export function readPermissions(dataDir: string, id: string): CanvasPermissions {
  try {
    const raw = JSON.parse(readFileSync(permissionsPath(dataDir, id), 'utf-8')) as Record<string, unknown>
    const out: CanvasPermissions = {}
    for (const key of KEYS) if (raw[key] === 'allow' || raw[key] === 'deny') out[key] = raw[key] as Decision
    if (typeof raw.updated === 'number') out.updated = raw.updated
    return out
  } catch {
    return {}
  }
}

export function rememberPermission(dataDir: string, id: string, key: PermissionKey, decision: Decision): void {
  if (!existsSync(canvasDir(dataDir, id))) return
  const next: CanvasPermissions = { ...readPermissions(dataDir, id), [key]: decision, updated: Date.now() }
  const path = permissionsPath(dataDir, id)
  writeFileSync(path + '.tmp', JSON.stringify(next, null, 2))
  renameSync(path + '.tmp', path)
}

// One canvas, or every canvas when id is omitted.
export function resetPermissions(dataDir: string, id?: string): void {
  const ids = id === undefined ? listIds(dataDir) : [id]
  for (const each of ids) {
    if (!isValidCanvasId(each)) throw new Error('Invalid canvas id')
    rmSync(permissionsPath(dataDir, each), { force: true })
  }
}

function listIds(dataDir: string): string[] {
  try {
    return readdirSync(canvasRoot(dataDir)).filter(isValidCanvasId)
  } catch {
    return []
  }
}

// The native question. 'once' only exists for the ask prompt.
export type PromptAnswer = 'allow' | 'once' | 'deny'
export type PermissionPrompter = (message: string, detail: string, allowOnce: boolean) => Promise<PromptAnswer>

export const nativePrompter: PermissionPrompter = async (message, detail, allowOnce) => {
  const { dialog, BrowserWindow } = await import('electron')
  const buttons = allowOnce ? ['Allow', 'Allow once', "Don't allow"] : ['Allow', "Don't allow"]
  const options = { type: 'question' as const, message, detail, buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true }
  const win = BrowserWindow.getFocusedWindow()
  const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
  if (response === buttons.length - 1) return 'deny'
  return allowOnce && response === 1 ? 'once' : 'allow'
}

export function canvasTitle(dataDir: string, id: string): string {
  return readMeta(dataDir, id)?.title || 'This canvas'
}

// One dialog per key at a time: a page that fires two requests gets one.
const pending = new Map<string, Promise<PromptAnswer>>()

export function promptOnce(key: string, run: () => Promise<PromptAnswer>): Promise<PromptAnswer> {
  const existing = pending.get(key)
  if (existing) return existing
  const p = run().finally(() => pending.delete(key))
  pending.set(key, p)
  return p
}

// ---- decision logic (pure) ----

export type PermissionPlan =
  // Not a canvas page: vIDE changes nothing for normal browsing, so these
  // keep Electron's default (everything allowed).
  | { kind: 'other-origin' }
  | { kind: 'allow' }
  | { kind: 'deny' }
  | { kind: 'prompt'; id: string; keys: PermissionKey[]; what: string }

function isCanvasUrl(url: string | undefined): boolean {
  return !!url && /^vide-canvas:\/\//i.test(url)
}

// `vide-canvas://<id>/...` -> id (valid canvas ids only), else null.
export function canvasIdFromUrl(url: string | undefined): string | null {
  if (!url) return null
  const m = /^vide-canvas:\/\/([^/?#]+)/i.exec(url)
  return m && isValidCanvasId(m[1]) ? m[1] : null
}

export function planPermission(permission: string, url: string | undefined, mediaTypes: readonly string[] = []): PermissionPlan {
  if (!isCanvasUrl(url)) return { kind: 'other-origin' }
  // vide-canvas://gallery/ and other non-id hosts get no device access.
  const id = canvasIdFromUrl(url)
  if (!id) return { kind: 'deny' }
  switch (permission) {
    case 'clipboard-sanitized-write':
    case 'fullscreen':
      return { kind: 'allow' }
    case 'media': {
      const keys: PermissionKey[] = []
      if (mediaTypes.includes('video')) keys.push('camera')
      if (mediaTypes.includes('audio')) keys.push('microphone')
      if (!keys.length) return { kind: 'deny' }
      const what = keys.length === 2 ? 'your camera and microphone' : keys[0] === 'camera' ? 'your camera' : 'your microphone'
      return { kind: 'prompt', id, keys, what }
    }
    case 'geolocation':
      return { kind: 'prompt', id, keys: ['geolocation'], what: 'your location' }
    case 'notifications':
      return { kind: 'prompt', id, keys: ['notifications'], what: 'to show notifications' }
    case 'clipboard-read':
      return { kind: 'prompt', id, keys: ['clipboard-read'], what: 'to read your clipboard' }
    case 'display-capture':
      return { kind: 'prompt', id, keys: ['display-capture'], what: 'to capture your screen' }
    default:
      return { kind: 'deny' }
  }
}

// The remembered answer for a plan: true only if every key is allowed.
export function rememberedAnswer(stored: CanvasPermissions, keys: PermissionKey[]): boolean | undefined {
  if (keys.some((k) => stored[k] === 'deny')) return false
  if (keys.every((k) => stored[k] === 'allow')) return true
  return undefined
}

function promptText(title: string, what: string): string {
  return what.startsWith('to ') ? `“${title}” wants ${what}` : `“${title}” wants to use ${what}`
}

interface PermissionSession {
  setPermissionRequestHandler(handler: (wc: any, permission: string, callback: (granted: boolean) => void, details: any) => void): void
  setPermissionCheckHandler(handler: (wc: any, permission: string, requestingOrigin: string, details: any) => boolean): void
}

export function registerCanvasPermissions(
  sess: PermissionSession, dataDir: string, prompter: PermissionPrompter = nativePrompter
): void {
  sess.setPermissionRequestHandler((_wc, permission, callback, details) => {
    const plan = planPermission(permission, details?.requestingUrl, details?.mediaTypes)
    if (plan.kind === 'other-origin' || plan.kind === 'allow') return callback(true)
    if (plan.kind === 'deny') return callback(false)
    const known = rememberedAnswer(readPermissions(dataDir, plan.id), plan.keys)
    if (known !== undefined) return callback(known)
    const detail = 'You can reset this with “Reset Canvas Permissions…” in the Action Palette.'
    void promptOnce(`${plan.id}:${plan.keys.join(',')}`, () =>
      prompter(promptText(canvasTitle(dataDir, plan.id), plan.what), detail, false)
    )
      .then((answer) => {
        const decision: Decision = answer === 'deny' ? 'deny' : 'allow'
        for (const key of plan.keys) rememberPermission(dataDir, plan.id, key, decision)
        callback(decision === 'allow')
      })
      .catch(() => callback(false))
  })
  sess.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) => {
    const url = details?.requestingUrl || requestingOrigin
    const mediaTypes = details?.mediaType === 'video' ? ['video'] : details?.mediaType === 'audio' ? ['audio'] : []
    const plan = planPermission(permission, url, mediaTypes)
    if (plan.kind === 'other-origin' || plan.kind === 'allow') return true
    if (plan.kind === 'deny') return false
    return rememberedAnswer(readPermissions(dataDir, plan.id), plan.keys) === true
  })
}
