import { registerCanvasApi, json, apiError, readJson, type CanvasApiRequest } from './api'
import { addComment, deleteComment, listComments, readComments, updateComment } from './comments'
import { RelayError, relayComment, SESSION_CLOSED } from './relay'
import { latestVersion, readMeta } from './store'

// The page side of the comment overlay (web/runtime/40-comments.js):
// GET comments[?version=n]; POST comments (new thread or {parent} reply);
// PATCH comments/<cid> {resolved?, body?}; DELETE comments/<cid>;
// POST comments/<cid>/send (relay.ts). Everything the page writes is
// author 'user': only agents (canvas_comment_reply) write 'agent'.
export function registerCommentRoutes(): void {
  registerCanvasApi('comments', async (request, { dataDir }) => {
    try {
      return await route(request, dataDir)
    } catch (err) {
      if (err instanceof RelayError) return json({ error: err.message, code: err.message === SESSION_CLOSED ? 'session-closed' : undefined }, err.status)
      return apiError(err instanceof Error ? err.message : String(err))
    }
  })
}

async function route(request: CanvasApiRequest, dataDir: string): Promise<Response> {
  const { id, method, path } = request
  const [commentId, action] = path

  if (commentId === undefined) {
    if (method === 'GET') {
      const v = request.query.get('version')
      return json({ comments: listComments(dataDir, id, v === null ? {} : { version: Number(v) }) })
    }
    if (method === 'POST') {
      const body = readJson(request)
      if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Error('Body must be a JSON object')
      const input = body as Record<string, unknown>
      const meta = readMeta(dataDir, id)
      const fallback = request.version === 'latest' ? (meta ? latestVersion(meta) : 0) : request.version
      const comment = addComment(dataDir, id, {
        version: Number.isInteger(input.version) ? (input.version as number) : fallback,
        frame: typeof input.frame === 'string' ? input.frame : undefined,
        anchor: typeof input.anchor === 'object' && input.anchor !== null ? (input.anchor as Record<string, number>) : undefined,
        body: input.body,
        parent: typeof input.parent === 'string' ? input.parent : undefined,
      }, 'user')
      return json({ comment })
    }
    return apiError('Method not allowed', 405)
  }

  const existing = readComments(dataDir, id).find((c) => c.id === commentId)
  if (!existing) return apiError('No such comment', 404)

  if (action === 'send') {
    if (method !== 'POST') return apiError('Method not allowed', 405)
    await relayComment(dataDir, id, commentId)
    return json({ ok: true })
  }
  if (action !== undefined) return apiError('Not found', 404)

  if (method === 'PATCH') {
    const body = readJson(request) as { resolved?: unknown; body?: unknown } | undefined
    if (existing.author !== 'user' && body?.body !== undefined) return apiError("An agent's reply cannot be edited", 403)
    return json({ comment: updateComment(dataDir, id, commentId, body ?? {}) })
  }
  if (method === 'DELETE') {
    if (existing.author !== 'user') return apiError("An agent's reply cannot be deleted", 403)
    deleteComment(dataDir, id, commentId)
    return json({ ok: true })
  }
  return apiError('Method not allowed', 405)
}
