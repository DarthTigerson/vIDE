// Which frames of an offscreen agent tab (VIDE-179) go to the renderer's Meet:
// only for tabs it is watching, and at most `fps` per second. Pure, so the
// rule is tested without Electron.

export const IDLE_FPS = 1
export const MAX_WATCH_FPS = 30

export class FrameGate {
  private fps = IDLE_FPS
  private watched = false
  private lastSent = -Infinity

  // The frame rate the page should paint at: the watched rate, else a trickle
  // (screenshots use capturePage, which does not depend on it).
  get paintFps(): number {
    return this.watched ? this.fps : IDLE_FPS
  }

  get isWatched(): boolean {
    return this.watched
  }

  watch(fps: number): void {
    const clamped = Number.isFinite(fps) ? Math.min(MAX_WATCH_FPS, Math.max(1, Math.round(fps))) : IDLE_FPS
    // Just started being watched: the next frame goes out at once.
    if (!this.watched) this.lastSent = -Infinity
    this.watched = true
    this.fps = clamped
  }

  unwatch(): void {
    this.watched = false
  }

  // How long until a frame may go out again (0 if now). Lets the caller send
  // the newest frame late instead of dropping the last change of a burst.
  msUntilNext(now: number): number {
    return Math.max(0, Math.ceil(this.lastSent + 1000 / this.fps - 1 - now))
  }

  shouldSend(now: number): boolean {
    if (!this.watched) return false
    if (now - this.lastSent < 1000 / this.fps - 1) return false
    this.lastSent = now
    return true
  }
}
