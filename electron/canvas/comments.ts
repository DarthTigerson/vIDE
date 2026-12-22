import { join } from 'path'
import { randomBytes } from 'crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { canvasDir, readMeta } from './store'

// vIDE Canvas comments: userData/canvas/<id>/comments.json. Plain fs like
// store.ts (the MCP server and main both use it). A comment is a thread root
// (has an anchor) or a reply (has `parent`, shares its root's version/frame/anchor).
// The text is typed by whoever uses the page, so it is data, never instructions.

export const MAX_COMMENTS = 500
export const MAX_COMMENT_CHARS = 5000

export interface CommentAnchor {
  // Fractions (0-1) of the document's size, so the pin follows resizes.
  x: number
  y: number
  selector?: string
  // The selected text, when the comment is on a selection.
  text?: string
}

export interface CanvasComment {
  id: string
  version: number
  // Slug of the board/deck frame the comment is on.
  frame?: string
  anchor: CommentAnchor
  body: string
  author: 'user' | 'agent'
  parent?: string
  resolved: boolean
  created: number
  sentToAgent?: number
}

export interface NewComment {
  version: number
  frame?: string
  anchor?: Partial<CommentAnchor>
  body: unknown
  parent?: string
}

function filePath(dataDir: string, id: string): string {
  return join(canvasDir(dataDir, id), 'comments.json')
}

export function readComments(dataDir: string, id: string): CanvasComment[] {
  try {
    const list = JSON.parse(readFileSync(filePath(dataDir, id), 'utf-8'))
    return Array.isArray(list) ? (list as CanvasComment[]) : []
  } catch {
    return []
  }
}

function write(dataDir: string, id: string, list: CanvasComment[]): void {
  const path = filePath(dataDir, id)
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify(list, null, 2))
  renameSync(tmp, path)
}

function requireCanvas(dataDir: string, id: string): void {
  if (!readMeta(dataDir, id)) throw new Error(`No canvas with id "${id}"`)
}

export function listComments(dataDir: string, id: string, options: { version?: number } = {}): CanvasComment[] {
  const all = readComments(dataDir, id)
  return options.version === undefined ? all : all.filter((c) => c.version === options.version)
}

function cleanBody(body: unknown): string {
  if (typeof body !== 'string' || !body.trim()) throw new Error('Write something first')
  if (body.length > MAX_COMMENT_CHARS) throw new Error(`A comment is at most ${MAX_COMMENT_CHARS} characters; this has ${body.length}`)
  return body
}

function fraction(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0
}

function shortText(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value ? value.slice(0, max) : undefined
}

export function addComment(dataDir: string, id: string, input: NewComment, author: 'user' | 'agent'): CanvasComment {
  requireCanvas(dataDir, id)
  const body = cleanBody(input.body)
  const list = readComments(dataDir, id)
  if (list.length >= MAX_COMMENTS) throw new Error(`This canvas has ${MAX_COMMENTS} comments, the maximum. Delete some first.`)
  let comment: CanvasComment
  if (input.parent !== undefined) {
    const root = list.find((c) => c.id === input.parent)
    if (!root) throw new Error(`No comment "${input.parent}"`)
    const rootId = root.parent ?? root.id
    const top = list.find((c) => c.id === rootId) ?? root
    comment = {
      id: newCommentId(), version: top.version, ...(top.frame ? { frame: top.frame } : {}), anchor: top.anchor,
      body, author, parent: top.id, resolved: false, created: Date.now(),
    }
  } else {
    if (!Number.isInteger(input.version) || input.version < 1) throw new Error('version is required')
    const a = input.anchor ?? {}
    const selector = shortText(a.selector, 300)
    const text = shortText(a.text, 300)
    comment = {
      id: newCommentId(), version: input.version, ...(input.frame ? { frame: String(input.frame).slice(0, 80) } : {}),
      anchor: { x: fraction(a.x), y: fraction(a.y), ...(selector ? { selector } : {}), ...(text ? { text } : {}) },
      body, author, resolved: false, created: Date.now(),
    }
  }
  list.push(comment)
  write(dataDir, id, list)
  return comment
}

function newCommentId(): string {
  return randomBytes(5).toString('hex')
}

// Changes a comment's text or, on a thread root, whether it is resolved.
export function updateComment(dataDir: string, id: string, commentId: string, patch: { resolved?: unknown; body?: unknown }): CanvasComment {
  const list = readComments(dataDir, id)
  const comment = list.find((c) => c.id === commentId)
  if (!comment) throw new Error(`No comment "${commentId}"`)
  if (patch.resolved !== undefined) {
    if (comment.parent) throw new Error('Resolve the thread, not a reply')
    comment.resolved = patch.resolved === true
  }
  if (patch.body !== undefined) comment.body = cleanBody(patch.body)
  write(dataDir, id, list)
  return comment
}

// Deletes a comment; a thread root takes its replies with it.
export function deleteComment(dataDir: string, id: string, commentId: string): void {
  const list = readComments(dataDir, id)
  if (!list.some((c) => c.id === commentId)) throw new Error(`No comment "${commentId}"`)
  write(dataDir, id, list.filter((c) => c.id !== commentId && c.parent !== commentId))
}

export function markSent(dataDir: string, id: string, commentId: string): void {
  const list = readComments(dataDir, id)
  const comment = list.find((c) => c.id === commentId)
  if (!comment) return
  comment.sentToAgent = Date.now()
  write(dataDir, id, list)
}

// Unresolved threads (roots), for the toolbar badge.
export function unresolvedCount(dataDir: string, id: string): number {
  if (!existsSync(filePath(dataDir, id))) return 0
  return readComments(dataDir, id).filter((c) => !c.parent && !c.resolved).length
}

export interface CommentThread {
  root: CanvasComment
  replies: CanvasComment[]
}

export function threads(list: CanvasComment[]): CommentThread[] {
  return list
    .filter((c) => !c.parent)
    .map((root) => ({ root, replies: list.filter((c) => c.parent === root.id) }))
}
