import { afterEach, beforeEach, expect, it, vi } from 'vitest'
vi.hoisted(() => {
  ;(globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
})

import { useClaudeStore } from '../claudeStore'

const claudeWrite = vi.fn()
const sessionSave = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  claudeWrite.mockReset()
  vi.stubGlobal('window', { api: { claudeWrite, sessionSave } })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const activate = (kind: string) =>
  useClaudeStore.setState({ instances: [{ id: 'a', kind, hue: '#fff' }], activeInstanceId: 'a' })

it.each([['compact', '/compact'], ['clearContext', '/clear']] as const)('%s reaches Codex as text, then Enter', (action, command) => {
  activate('codex')
  useClaudeStore.getState()[action]()
  expect(claudeWrite.mock.calls).toEqual([['a', command]])
  vi.runAllTimers()
  expect(claudeWrite.mock.calls).toEqual([['a', command], ['a', '\r']])
})

it('still sends Claude the whole command at once', () => {
  activate('claude')
  useClaudeStore.getState().compact()
  expect(claudeWrite.mock.calls).toEqual([['a', '/compact\r']])
})

it('starts Codex in Rocky mode as its own saved kind', () => {
  useClaudeStore.setState({ instances: [], activeInstanceId: '' })
  useClaudeStore.getState().newSession('/p', 'codex', true)
  useClaudeStore.getState().newSession('/p', 'codex')
  expect(useClaudeStore.getState().instances.map((i) => i.kind)).toEqual(['rocky-codex', 'codex'])
  expect(sessionSave.mock.calls.at(-1)![1].agentSessions[0].kind).toBe('rocky-codex')
})
