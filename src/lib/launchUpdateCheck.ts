import type { UpdateInfo } from '@/types/api'
import { rememberRequiredVersion } from './updateSeverity'

// The launch waits this long for the answer, which normally takes 0.1-0.4 s.
// A later one still arrives as a notification.
export const LAUNCH_CHECK_MS = 1000
// A new window or a reload reuses an answer this recent instead of asking
// GitHub again (60 requests an hour are allowed).
const FRESH_MS = 10 * 60 * 1000

// Looks for a newer version while the startup splash is up (main.tsx), so a
// critical release blocks this launch rather than the next one.
export async function launchUpdateCheck(): Promise<UpdateInfo | null> {
  const ask = async () => {
    let status = await window.api.updateGetStatus()
    if (!status.lastCheckedAt || Date.now() - status.lastCheckedAt > FRESH_MS) status = await window.api.updateCheck()
    if (status.latest?.severity === 'critical') rememberRequiredVersion(status.latest.version)
    return status.latest
  }
  const giveUp = new Promise<null>((resolve) => setTimeout(() => resolve(null), LAUNCH_CHECK_MS))
  return Promise.race([ask().catch(() => null), giveUp])
}
