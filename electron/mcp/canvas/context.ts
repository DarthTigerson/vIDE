import { readFileSync, realpathSync, statSync } from 'fs'
import { resolve, sep } from 'path'
import { MAX_HTML_BYTES } from '../../canvas/store'
import type { CanvasMainClient } from '../../canvas/ops'

// What every vIDE Canvas tool module (this folder) gets from buildCanvasTools.

// Shows a canvas URL to the user. Rejects when it cannot.
export type CanvasOpener = (url: string) => Promise<void>

export interface CanvasToolContext {
  dataDir: string
  // Null when there is no window to show pages in.
  opener: CanvasOpener | null
  // What source_path is resolved against and confined to.
  cwd: string
  // Main-process work (rendering, relaying); null outside a vIDE window.
  main: CanvasMainClient | null
  // The session these tools serve, when known.
  instanceId?: string
}

export function publisherOf(instanceId: string | undefined): { instanceId: string } | undefined {
  return instanceId ? { instanceId } : undefined
}

// A feature's tools plus the line it adds to CANVAS_INSTRUCTIONS.
export interface CanvasFeature {
  tools: (ctx: CanvasToolContext) => import('../protocol').McpToolDef[]
  instructions?: string
}

export const MB = 1024 * 1024

export function requireString(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  if (typeof value !== 'string' || !value) throw new Error(`${key} is required`)
  return value
}

export function optionalVersion(args: Record<string, unknown>): number | undefined {
  if (args.version === undefined || args.version === null) return undefined
  const n = Number(args.version)
  if (!Number.isInteger(n) || n < 1) throw new Error('version must be a positive whole number')
  return n
}

// Reads a file the agent named, only if it is inside `cwd` once symlinks are
// resolved.
export function readSourceFile(cwd: string, sourcePath: string): string {
  let realCwd: string
  let real: string
  try {
    realCwd = realpathSync(cwd)
    real = realpathSync(resolve(realCwd, sourcePath))
  } catch {
    throw new Error(`source_path "${sourcePath}" does not exist (relative paths are resolved against ${cwd})`)
  }
  if (!real.startsWith(realCwd + sep)) throw new Error(`source_path "${sourcePath}" is outside the working directory`)
  const stat = statSync(real)
  if (!stat.isFile()) throw new Error(`source_path "${sourcePath}" is not a file`)
  if (stat.size > MAX_HTML_BYTES) {
    throw new Error(`source_path "${sourcePath}" is ${(stat.size / MB).toFixed(1)} MB; the limit is ${MAX_HTML_BYTES / MB} MB per version`)
  }
  return readFileSync(real, 'utf-8')
}

export async function show(opener: CanvasOpener | null, url: string): Promise<string> {
  if (!opener) return 'Not opened: this session is not connected to a vIDE window. Tell the user the address.'
  try {
    await opener(url)
    return 'Opened in a vIDE browser tab.'
  } catch (err) {
    return `Could not open it (${err instanceof Error ? err.message : String(err)}). Tell the user the address.`
  }
}

export function formatDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + 'Z'
}

