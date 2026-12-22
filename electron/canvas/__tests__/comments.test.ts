import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { serveCanvasRequest } from '../protocol'
import { publishCanvas, readMeta } from '../store'
import { registerCanvasFeatures } from '../features'
import {
  MAX_COMMENTS, addComment, deleteComment, listComments, unresolvedCount, updateComment,
} from '../comments'
import { RelayError, SESSION_CLOSED, buildCommentMessage, relayComment } from '../relay'

const webDir = join(__dirname, '..', 'web')
let dataDir: string
let id: string
const ctx = () => ({ dataDir, webDir })

function call(path: string, method = 'GET', body?: unknown, origin = `vide-canvas://${id}`) {
  return serveCanvasRequest(
    new Request(`vide-canvas://${id}/_api/comments${path}`, {
      method,
      headers: { Origin: origin, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    ctx()
  )
}

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'canvas-comments-'))
  registerCanvasFeatures(ctx())
  id = publishCanvas(dataDir, { title: 'Page', html: '<p>x</p>', publisher: { instanceId: 'inst-1' } }).id
})
afterEach(() => rmSync(dataDir, { recursive: true, force: true }))

describe('comments store', () => {
  it('adds threads and replies, resolves, deletes with replies', () => {
    const root = addComment(dataDir, id, { version: 1, anchor: { x: 2, y: 0.5, selector: 'p', text: 'hi' }, body: 'Fix this' }, 'user')
    expect(root.anchor).toEqual({ x: 1, y: 0.5, selector: 'p', text: 'hi' })
    const reply = addComment(dataDir, id, { version: 0, parent: root.id, body: 'Done' }, 'agent')
    expect(reply).toMatchObject({ parent: root.id, version: 1, author: 'agent' })
    expect(unresolvedCount(dataDir, id)).toBe(1)
    updateComment(dataDir, id, root.id, { resolved: true })
    expect(unresolvedCount(dataDir, id)).toBe(0)
    expect(() => updateComment(dataDir, id, reply.id, { resolved: true })).toThrow(/thread/)
    deleteComment(dataDir, id, root.id)
    expect(listComments(dataDir, id)).toEqual([])
  })

  it('enforces the limits and filters by version', () => {
    expect(() => addComment(dataDir, id, { version: 1, body: 'x'.repeat(5001) }, 'user')).toThrow(/5000/)
    expect(() => addComment(dataDir, id, { version: 1, body: '  ' }, 'user')).toThrow()
    addComment(dataDir, id, { version: 1, body: 'a' }, 'user')
    addComment(dataDir, id, { version: 2, body: 'b' }, 'user')
    expect(listComments(dataDir, id, { version: 2 }).map((c) => c.body)).toEqual(['b'])
    while (listComments(dataDir, id).length < MAX_COMMENTS) addComment(dataDir, id, { version: 1, body: 'n' }, 'user')
    expect(() => addComment(dataDir, id, { version: 1, body: 'n' }, 'user')).toThrow(/maximum/)
  })
})

describe('/_api/comments', () => {
  it('serves only the canvas own origin', async () => {
    expect((await call('', 'GET', undefined, 'vide-canvas://zzzzzzzzzzzz')).status).toBe(403)
  })

  it('creates, lists, patches, replies and deletes', async () => {
    const created = await (await call('', 'POST', { anchor: { x: 0.1, y: 0.2 }, body: 'Hello' })).json()
    expect(created.comment).toMatchObject({ author: 'user', version: 1, resolved: false })
    const cid = created.comment.id
    await call('', 'POST', { parent: cid, body: 'again' })
    expect((await (await call('?version=1')).json()).comments).toHaveLength(2)
    expect((await (await call('?version=2')).json()).comments).toHaveLength(0)
    expect((await (await call(`/${cid}`, 'PATCH', { resolved: true })).json()).comment.resolved).toBe(true)
    expect((await call('', 'POST', { body: '' })).status).toBe(400)
    expect((await call(`/nope`, 'DELETE')).status).toBe(404)
    expect((await call(`/${cid}`, 'DELETE')).status).toBe(200)
    expect(listComments(dataDir, id)).toEqual([])
  })

  it("will not delete or edit an agent's reply", async () => {
    const root = addComment(dataDir, id, { version: 1, body: 'q' }, 'user')
    const reply = addComment(dataDir, id, { version: 1, parent: root.id, body: 'a' }, 'agent')
    expect((await call(`/${reply.id}`, 'DELETE')).status).toBe(403)
    expect((await call(`/${reply.id}`, 'PATCH', { body: 'x' })).status).toBe(403)
  })

  it('answers send with a readable error when no session can take it', async () => {
    const root = addComment(dataDir, id, { version: 1, body: 'q' }, 'user')
    const res = await call(`/${root.id}/send`, 'POST')
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe(SESSION_CLOSED)
  })
})

describe('relay', () => {
  it('builds the message', () => {
    const c = { id: 'abc', version: 3, frame: 'opt-a', anchor: { x: 0.5, y: 0.25, selector: '#hero', text: 'Buy' }, body: 'Make it\nbigger', author: 'user', resolved: false, created: 0 } as const
    const text = buildCommentMessage({ id: 'canv', title: 'Landing' }, c, 'Option A')
    expect(text).toContain('Comment on canvas "Landing" (canv, v3, frame Option A)')
    expect(text).toContain('the selected text "Buy", the element #hero')
    expect(text).toContain('"Make it bigger"')
    expect(text).toContain('canvas_comment_reply(id, comment_id, body)')
    expect(buildCommentMessage({ id: 'c', title: 'T' }, { ...c, frame: undefined, anchor: { x: 0.5, y: 0.25 } }))
      .toContain('50% across and 25% down')
  })

  it('delivers to the publishing session and marks the comment sent', async () => {
    const root = addComment(dataDir, id, { version: 1, body: 'q' }, 'user')
    const sent: [string, string][] = []
    await relayComment(dataDir, id, root.id, (instance, text) => { sent.push([instance, text]); return true })
    expect(sent[0][0]).toBe('inst-1')
    expect(sent[0][1]).toContain(`comment_id "${root.id}"`)
    expect(listComments(dataDir, id)[0].sentToAgent).toBeGreaterThan(0)
  })

  it('fails when the session is gone or unknown', async () => {
    const root = addComment(dataDir, id, { version: 1, body: 'q' }, 'user')
    await expect(relayComment(dataDir, id, root.id, () => false)).rejects.toThrow(RelayError)
    await expect(relayComment(dataDir, id, root.id, () => 'declined')).rejects.toThrow('Not sent.')
    const other = publishCanvas(dataDir, { title: 'No publisher', html: 'x' }).id
    const c2 = addComment(dataDir, other, { version: 1, body: 'q' }, 'user')
    await expect(relayComment(dataDir, other, c2.id, () => true)).rejects.toThrow(SESSION_CLOSED)
  })
})

describe('publisher', () => {
  it('is recorded on create and updated on later publishes', () => {
    expect(readMeta(dataDir, id)!.publisher).toEqual({ instanceId: 'inst-1' })
    publishCanvas(dataDir, { title: 'Page', html: 'y', id, publisher: { instanceId: 'inst-2' } })
    expect(readMeta(dataDir, id)!.publisher).toEqual({ instanceId: 'inst-2' })
    publishCanvas(dataDir, { title: 'Page', html: 'z', id })
    expect(readMeta(dataDir, id)!.publisher).toEqual({ instanceId: 'inst-2' })
  })
})
