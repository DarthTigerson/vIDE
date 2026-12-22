import { afterEach, describe, expect, it } from 'vitest'
import {
  claudeBrowserConfig, CLAUDE_BROWSER_FLAGS, codexBrowserConfig, configureBrowserLaunch, setBrowserEnabled,
} from '../browserAgents'

const WINDOW = { VIDE_WINDOW_ID: '3', VIDE_BROWSER_SHIM_SOCK: '/tmp/sock' }

afterEach(() => setBrowserEnabled(false))

describe('claudeBrowserConfig', () => {
  it('is null while the switch is off', () => {
    configureBrowserLaunch({ scriptPath: '/s.js', execPath: '/e' })
    expect(claudeBrowserConfig(WINDOW, 'i1')).toBeNull()
  })

  it('names vide-browser and carries the window, socket and session in its env', () => {
    configureBrowserLaunch({ scriptPath: '/s.js', execPath: '/e' })
    setBrowserEnabled(true)
    const json = JSON.parse(claudeBrowserConfig(WINDOW, 'i1')!.VIDE_BROWSER_MCP_CONFIG)
    expect(json.mcpServers['vide-browser']).toEqual({
      type: 'stdio',
      command: '/e',
      args: ['/s.js'],
      env: { ELECTRON_RUN_AS_NODE: '1', VIDE_WINDOW_ID: '3', VIDE_BROWSER_SHIM_SOCK: '/tmp/sock', VIDE_INSTANCE_ID: 'i1' },
    })
    expect(CLAUDE_BROWSER_FLAGS).toContain('$VIDE_BROWSER_MCP_CONFIG')
  })

  it('leaves out the window and session when unknown', () => {
    configureBrowserLaunch({ scriptPath: '/s.js', execPath: '/e' })
    setBrowserEnabled(true)
    const json = JSON.parse(claudeBrowserConfig(undefined)!.VIDE_BROWSER_MCP_CONFIG)
    expect(json.mcpServers['vide-browser'].env).toEqual({ ELECTRON_RUN_AS_NODE: '1' })
  })
})

describe('codexBrowserConfig', () => {
  it('is null while the switch is off', () => {
    configureBrowserLaunch({ scriptPath: '/s.js', execPath: '/e' })
    expect(codexBrowserConfig(WINDOW, 'i1')).toBeNull()
  })

  it('passes the window, socket and session explicitly, as Codex keeps its env to itself', () => {
    configureBrowserLaunch({ scriptPath: '/s.js', execPath: '/e' })
    setBrowserEnabled(true)
    const config = codexBrowserConfig(WINDOW, 'i1')!
    expect(config.VIDE_CODEX_BROWSER_COMMAND).toBe('mcp_servers.vide-browser.command="/e"')
    expect(config.VIDE_CODEX_BROWSER_ARGS).toBe('mcp_servers.vide-browser.args=["/s.js"]')
    expect(config.VIDE_CODEX_BROWSER_ENV).toBe(
      'mcp_servers.vide-browser.env={ELECTRON_RUN_AS_NODE="1",VIDE_WINDOW_ID="3",VIDE_BROWSER_SHIM_SOCK="/tmp/sock",VIDE_INSTANCE_ID="i1"}'
    )
  })

  it('escapes quotes and backslashes in paths as TOML strings', () => {
    configureBrowserLaunch({ scriptPath: '/my "app"/s.js', execPath: 'C:\\e' })
    setBrowserEnabled(true)
    const config = codexBrowserConfig(undefined)!
    expect(config.VIDE_CODEX_BROWSER_COMMAND).toBe('mcp_servers.vide-browser.command="C:\\\\e"')
    expect(config.VIDE_CODEX_BROWSER_ARGS).toBe('mcp_servers.vide-browser.args=["/my \\"app\\"/s.js"]')
  })
})
