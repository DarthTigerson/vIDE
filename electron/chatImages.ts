import { nativeImage } from 'electron'
import { createHash } from 'crypto'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { ChatImage } from './claudeChatTypes'
import type { RawImage } from './claudeChatItems'

// Pictures in a chat: the full one goes to disk and only a small copy to the
// renderer, so a long session full of screenshots stays light.

const THUMB_WIDTH = 480
const MAX_STORE_BYTES = 200 * 1024 * 1024
const EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }

export class ChatImageStore {
  constructor(private dir: string) {}

  save({ mediaType, data }: RawImage, name?: string): ChatImage | null {
    const ext = EXTENSIONS[mediaType]
    if (!ext) return null
    try {
      const buffer = Buffer.from(data, 'base64')
      const path = join(this.dir, `${createHash('sha1').update(buffer).digest('hex')}.${ext}`)
      mkdirSync(this.dir, { recursive: true })
      if (!existsSync(path)) writeFileSync(path, buffer)
      const image = nativeImage.createFromBuffer(buffer)
      const { width, height } = image.getSize()
      // nativeImage only decodes PNG and JPEG; the rest are shown as they are.
      if (image.isEmpty()) return { path, thumb: `data:${mediaType};base64,${data}`, width: 0, height: 0, ...(name ? { name } : {}) }
      const small = width > THUMB_WIDTH ? image.resize({ width: THUMB_WIDTH }) : image
      const thumb = ext === 'jpg'
        ? `data:image/jpeg;base64,${small.toJPEG(80).toString('base64')}`
        : small.toDataURL()
      return { path, thumb, width, height, ...(name ? { name } : {}) }
    } catch (err) {
      console.error('[chat] could not store an image:', err)
      return null
    }
  }

  // Drops the oldest pictures once the folder is over its limit.
  prune(): void {
    try {
      const files = readdirSync(this.dir)
        .map((name) => ({ path: join(this.dir, name), stat: statSync(join(this.dir, name)) }))
        .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
      let total = 0
      for (const { path, stat } of files) {
        total += stat.size
        if (total > MAX_STORE_BYTES) rmSync(path, { force: true })
      }
    } catch {
      // no pictures yet
    }
  }
}
