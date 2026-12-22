import { markSent, readComments, type CanvasComment } from './comments'
import { readMeta } from './store'

// "Send to agent": a comment typed on a canvas page is typed into the session
// that published it, as if the user had written the message. main.ts gives us
// the delivery (it owns the sessions); everything else here is pure.

// True when the text was delivered, false when the session no longer exists.
// 'declined' when the user said no to sending it (main asks first: a page's
// script can call the route, and must not type into a session unasked).
export type CommentDelivery = (instanceId: string, text: string) => boolean | 'declined' | Promise<boolean | 'declined'>

let delivery: CommentDelivery | null = null

export function setCommentDelivery(next: CommentDelivery | null): void {
  delivery = next
}

export class RelayError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

export const SESSION_CLOSED = 'The session that made this canvas is closed. Copy the comment instead.'

function place(comment: CanvasComment): string {
  const parts: string[] = []
  if (comment.anchor.text) parts.push(`the selected text "${comment.anchor.text}"`)
  if (comment.anchor.selector) parts.push(`the element ${comment.anchor.selector}`)
  if (parts.length === 0) {
    parts.push(`${Math.round(comment.anchor.x * 100)}% across and ${Math.round(comment.anchor.y * 100)}% down the page`)
  }
  return parts.join(', ')
}

export function buildCommentMessage(canvas: { id: string; title: string }, comment: CanvasComment, frameName?: string): string {
  const frame = comment.frame ? `, frame ${frameName ?? comment.frame}` : ''
  return (
    `Comment on canvas "${canvas.title}" (${canvas.id}, v${comment.version}${frame}) at ${place(comment)}: ` +
    `"${comment.body.replace(/\s+/g, ' ').trim()}". ` +
    `Reply with canvas_comment_reply(id, comment_id, body) using id "${canvas.id}" and comment_id "${comment.id}", and update the canvas if needed.`
  )
}

export async function relayComment(dataDir: string, id: string, commentId: string, deliver: CommentDelivery | null = delivery): Promise<void> {
  const meta = readMeta(dataDir, id)
  if (!meta) throw new RelayError('No such canvas', 404)
  const comment = readComments(dataDir, id).find((c) => c.id === commentId)
  if (!comment) throw new RelayError('No such comment', 404)
  const instanceId = meta.publisher?.instanceId
  if (!instanceId || !deliver) throw new RelayError(SESSION_CLOSED, 409)
  const frameName = comment.frame
    ? meta.versions.find((v) => v.n === comment.version)?.frames?.find((f) => f.slug === comment.frame)?.name
    : undefined
  const delivered = await deliver(instanceId, buildCommentMessage(meta, comment, frameName))
  if (delivered === 'declined') throw new RelayError('Not sent.', 409)
  if (!delivered) throw new RelayError(SESSION_CLOSED, 409)
  markSent(dataDir, id, commentId)
}
