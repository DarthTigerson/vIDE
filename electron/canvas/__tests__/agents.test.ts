import { afterEach, describe, expect, it } from 'vitest'
import { chatViewPrompt, codexCanvasConfig, configureCanvasLaunch, setCanvasEnabled } from '../agents'

afterEach(() => setCanvasEnabled(false))

describe('chatViewPrompt', () => {
  it('sends artifact requests to vIDE Canvas while it is on, and says so to the user', () => {
    setCanvasEnabled(true)
    const prompt = chatViewPrompt()
    expect(prompt).toContain('no Artifact')
    expect(prompt).toContain('canvas_publish')
    expect(prompt).toContain('tell the user')
  })

  it('sends artifact requests to the terminal view while Canvas is off', () => {
    const prompt = chatViewPrompt()
    expect(prompt).toContain('Switch to Terminal')
    expect(prompt).not.toContain('canvas_publish')
  })
})

describe('codexCanvasConfig', () => {
  it('is null while Canvas is off', () => {
    configureCanvasLaunch({ dataDir: '/d', scriptPath: '/s.js', execPath: '/e' })
    expect(codexCanvasConfig(undefined)).toBeNull()
  })

  it("passes the window and shim socket to the server explicitly, as Codex keeps its env to itself", () => {
    configureCanvasLaunch({ dataDir: '/user data', scriptPath: '/s.js', execPath: '/e' })
    setCanvasEnabled(true)
    const config = codexCanvasConfig({ VIDE_WINDOW_ID: '3', VIDE_BROWSER_SHIM_SOCK: '/tmp/sock' })!
    expect(config.VIDE_CODEX_CANVAS_ENV).toBe(
      'mcp_servers.vide-canvas.env={VIDE_CANVAS_DATA_DIR="/user data",ELECTRON_RUN_AS_NODE="1",VIDE_WINDOW_ID="3",VIDE_BROWSER_SHIM_SOCK="/tmp/sock"}'
    )
    expect(codexCanvasConfig(undefined)!.VIDE_CODEX_CANVAS_ENV).not.toContain('VIDE_WINDOW_ID')
  })
})
